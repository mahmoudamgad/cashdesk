// Super admin: one account that sits above every tenant. Its own table, its own login and its own token claim,
// so a tenant token can never act as an admin and tenant code never touches these rows.
// What he can do here: create a tenant with its owner account, set or extend the subscription, suspend/resume,
// and reset a tenant owner's password. Nothing else - no reading or editing of tenant data.
module.exports = function mount(app, { db, h, bad, str, num, HttpError, bcrypt, jwt, SECRET, log, hit, buckets, limiter, TZ, userCache }) {
  const crypto = require('crypto');
  const push = require('./push');
  const SETUP = process.env.SETUP_CODE || '';
  const DUMMY = bcrypt.hashSync('not-a-real-admin-password', 10);
  const pwOk = (pw) => { if (pw.length < 8) throw bad('كلمة السر 8 حروف على الأقل'); if (Buffer.byteLength(pw) > 72) throw bad('كلمة السر طويلة جدا'); };
  const genPw = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; return [...crypto.randomBytes(14)].map((b) => A[b % A.length]).join(''); };
  const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
  // pv is the password version: changing the password bumps it, so every older admin session stops working
  const signAdmin = (a) => jwt.sign({ adm: a.id, role: 'admin', pv: a.pw_ver || 0 }, SECRET, { expiresIn: '8h', algorithm: 'HS256' });
  const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;
  // the session cache holds each user for 15s; a suspend, renewal or reset must reach open sessions at once
  const dropTenant = (id) => { if (userCache) for (const [k, v] of userCache) if (v && v.tenant_id === id) userCache.delete(k); };
  const adminAuth = h(async (req, res, next) => {
    const t = (req.headers.authorization || '').replace('Bearer ', '');
    let p;
    try { p = jwt.verify(t, SECRET, { algorithms: ['HS256'] }); } catch { throw new HttpError(401, 'سجل دخول من جديد'); }
    if (!p.adm || p.role !== 'admin') throw new HttpError(403, 'مش مسموح');
    const a = (await db.query('SELECT id, username, active, pw_ver FROM admins WHERE id=$1', [p.adm]))[0];
    if (!a || !a.active || (a.pw_ver || 0) !== (p.pv || 0)) throw new HttpError(401, 'سجل دخول من جديد');
    req.admin = a;
    next();
  });
  // admin actions land in the same audit trail, tagged with the tenant they touched and the admin username
  const alog = (req, action, tenantId, detail) => db.query('INSERT INTO audit_log(tenant_id,user_id,action,detail) VALUES($1,NULL,$2,$3)',
    [tenantId || null, 'admin:' + action, JSON.stringify({ admin: req.admin && req.admin.username, ...(detail || {}) }).slice(0, 500)])
    .catch((e) => log('error', 'audit', { msg: e.message }));
  const monthsOk = (v, def) => { const n = Math.round(Number(v == null ? def : v)); if (!Number.isFinite(n) || n < 0 || n > 36) throw bad('المدة غير صحيحة'); return n; };
  const uname = (v) => { const u = str(v, 'اسم المستخدم', 40).toLowerCase(); if (!/^[a-z0-9_.]+$/.test(u)) throw bad('اسم المستخدم حروف إنجليزي وأرقام فقط'); return u; };

  app.get('/api/admin/status', h(async (req, res) => res.json({
    bootstrapped: !!(await db.query('SELECT 1 FROM admins LIMIT 1')).length,
    needs_code: !!SETUP,
  })));

  // first run only: create the super admin, gated by SETUP_CODE (required in production)
  app.post('/api/admin/bootstrap', limiter, h(async (req, res) => {
    if ((await db.query('SELECT 1 FROM admins LIMIT 1')).length) throw new HttpError(403, 'حساب الأدمن موجود بالفعل');
    if (process.env.NODE_ENV === 'production' && !SETUP) throw new HttpError(403, 'السيرفر لسه متظبطش (SETUP_CODE)');
    if (SETUP && !safeEq(String(req.body.setup_code || '').slice(0, 200), SETUP)) throw new HttpError(403, 'كود التفعيل غلط');
    const u = uname(req.body.username), pw = String(req.body.password || '');
    pwOk(pw);
    const a = (await db.query('INSERT INTO admins(username,pass_hash) VALUES($1,$2) RETURNING id, username', [u, await bcrypt.hash(pw, 10)]))[0];
    log('info', 'admin_bootstrap', { id: a.id });
    res.json({ token: signAdmin(a), admin: { username: a.username } });
  }));

  app.post('/api/admin/login', limiter, h(async (req, res) => {
    const u = String(req.body.username || '').replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, '').toLowerCase().slice(0, 40);
    const a = (await db.query('SELECT * FROM admins WHERE username=$1', [u]))[0];
    const raw = String(req.body.password || '').slice(0, 200), clean = raw.replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, '');
    let ok = await bcrypt.compare(raw, a ? a.pass_hash : DUMMY);
    if (!ok && clean !== raw && clean) ok = await bcrypt.compare(clean, a ? a.pass_hash : DUMMY);
    if (!ok || !a || !a.active) { hit('adminfail:' + u + ':' + req.ip, 1e9, 15 * 60e3); throw new HttpError(401, 'بيانات الدخول غلط'); }
    buckets.delete('adminfail:' + u + ':' + req.ip);
    res.json({ token: signAdmin(a), admin: { username: a.username } });
  }));

  // the signed-in admin changes their own password. Every other session (other devices) is logged out by the pw_ver bump.
  app.post('/api/admin/password', adminAuth, limiter, h(async (req, res) => {
    const a = (await db.query('SELECT * FROM admins WHERE id=$1', [req.admin.id]))[0];
    if (!a || !(await bcrypt.compare(String(req.body.old_password || '').slice(0, 200), a.pass_hash))) throw new HttpError(403, 'الباسورد الحالي غلط');
    const pw = String(req.body.password || ''); pwOk(pw);
    const r = (await db.query('UPDATE admins SET pass_hash=$1, pw_ver=pw_ver+1 WHERE id=$2 RETURNING *', [await bcrypt.hash(pw, 10), a.id]))[0];
    alog(req, 'admin_password', null);
    res.json({ token: signAdmin(r), admin: { username: r.username } });
  }));

  // locked out: the server's own SETUP_CODE, which only the app owner holds, sets a new password
  app.post('/api/admin/recover', limiter, h(async (req, res) => {
    if (!SETUP) throw new HttpError(403, 'الاسترجاع مش متاح على السيرفر ده');
    if (!hit('adminrecover:' + req.ip, 6, 15 * 60e3)) throw new HttpError(429, 'محاولات كتير. استنى ربع ساعة وجرب تاني');
    if (!safeEq(String(req.body.setup_code || '').slice(0, 200), SETUP)) throw new HttpError(403, 'كود التفعيل غلط');
    const u = uname(req.body.username);
    const a = (await db.query('SELECT id, username FROM admins WHERE username=$1', [u]))[0];
    if (!a) throw new HttpError(404, 'مفيش أدمن بالاسم ده');
    const pw = String(req.body.password || ''); pwOk(pw);
    await db.query('UPDATE admins SET pass_hash=$1, pw_ver=pw_ver+1 WHERE id=$2', [await bcrypt.hash(pw, 10), a.id]);
    log('warn', 'admin_recover', { username: a.username });
    res.json({ ok: true, username: a.username });
  }));

  app.get('/api/admin/tenants', adminAuth, h(async (req, res) => {
    res.json(await db.query(`SELECT t.id, t.name, t.status, t.subscription_end, t.created_at,
        (t.subscription_end - ${TODAY}) AS days_left,
        (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='owner' ORDER BY u.id LIMIT 1) AS owner_name,
        (SELECT u.username FROM users u WHERE u.tenant_id=t.id AND u.role='owner' ORDER BY u.id LIMIT 1) AS owner_username,
        (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id=t.id) AS users_n,
        (SELECT COUNT(*)::int FROM wallets w WHERE w.tenant_id=t.id) AS wallets_n,
        (SELECT COUNT(*)::int FROM transactions x WHERE x.tenant_id=t.id AND x.created_at >= date_trunc('month', now() AT TIME ZONE '${TZ}')) AS tx_month
      FROM tenants t ORDER BY t.id DESC`));
  }));

  // create a tenant + its owner account. The password is generated here and shown once; only the hash is stored.
  app.post('/api/admin/tenants', adminAuth, h(async (req, res) => {
    const b = req.body || {};
    const name = str(b.name, 'اسم المحل', 120);
    const ownerName = str(b.owner_name, 'اسم صاحب المحل', 80);
    const username = uname(b.owner_username);
    const months = monthsOk(b.months, 1);
    const given = b.password ? String(b.password) : '';
    if (given) pwOk(given);
    const password = given || genPw();
    if ((await db.query('SELECT 1 FROM users WHERE username=$1', [username])).length) throw bad('اسم المستخدم مستخدم قبل كده');
    const hash = await bcrypt.hash(password, 10);
    const out = await db.tx(async (q) => {
      const t = (await q(`INSERT INTO tenants(name, subscription_end) VALUES($1,
          CASE WHEN $2::int > 0 THEN (${TODAY} + ($2::int * interval '1 month'))::date ELSE NULL END) RETURNING id, subscription_end`, [name, months]))[0];
      const u = (await q(`INSERT INTO users(tenant_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'owner') RETURNING id, username`, [t.id, ownerName, username, hash]))[0];
      return { id: t.id, subscription_end: t.subscription_end, username: u.username };
    });
    alog(req, 'tenant_create', out.id, { months });
    res.json({ id: out.id, username: out.username, password, months, subscription_end: out.subscription_end });
  }));

  // extend from the later of today and the current end, so a late renewal never eats paid days
  app.post('/api/admin/tenants/:id/extend', adminAuth, h(async (req, res) => {
    const months = monthsOk(req.body && req.body.months, 1);
    if (!months) throw bad('المدة غير صحيحة');
    const r = (await db.query(`UPDATE tenants SET subscription_end =
        (GREATEST(COALESCE(subscription_end, ${TODAY}), ${TODAY}) + ($2::int * interval '1 month'))::date
        WHERE id=$1 RETURNING id, subscription_end`, [+req.params.id, months]))[0];
    if (!r) throw new HttpError(404, 'المحل مش موجود');
    dropTenant(r.id);
    alog(req, 'tenant_extend', r.id, { months });
    res.json({ id: r.id, subscription_end: r.subscription_end, months });
  }));

  app.post('/api/admin/tenants/:id/status', adminAuth, h(async (req, res) => {
    const suspended = !!(req.body && req.body.suspended);
    const r = (await db.query('UPDATE tenants SET status=$2 WHERE id=$1 RETURNING id, status', [+req.params.id, suspended ? 'suspended' : 'active']))[0];
    if (!r) throw new HttpError(404, 'المحل مش موجود');
    dropTenant(r.id);
    alog(req, 'tenant_status', r.id, { status: r.status });
    res.json({ id: r.id, status: r.status });
  }));

  // hand the shop owner a fresh password (shown once); bumping pw_ver logs their old sessions out
  app.post('/api/admin/tenants/:id/owner-password', adminAuth, h(async (req, res) => {
    const o = (await db.query(`SELECT id, username FROM users WHERE tenant_id=$1 AND role='owner' ORDER BY id LIMIT 1`, [+req.params.id]))[0];
    if (!o) throw new HttpError(404, 'مالك المحل مش موجود');
    const password = genPw();
    await db.query('UPDATE users SET pass_hash=$1, pw_ver=pw_ver+1 WHERE id=$2', [await bcrypt.hash(password, 10), o.id]);
    dropTenant(+req.params.id);
    alog(req, 'owner_password', +req.params.id, { username: o.username });
    res.json({ username: o.username, password });
  }));

  // Notifications: how many phones a send would reach, so the composer can show it before anything goes out.
  app.get('/api/admin/push/audience', adminAuth, h(async (req, res) => {
    const id = +req.query.tenant_id || 0;
    const r = (await db.query(`SELECT COUNT(*)::int AS devices, COUNT(DISTINCT tenant_id)::int AS shops FROM device_tokens
      WHERE ($1::int = 0 OR tenant_id = $1::int)`, [id]))[0];
    push.init(log);
    res.json({ devices: r.devices, shops: r.shops, push: push.status() });
  }));

  // Every registered phone, with what the table actually knows. Anything the app never sent is reported as
  // null and the screen shows it as not recorded, rather than inventing a value.
  app.get('/api/admin/push/devices', adminAuth, h(async (req, res) => {
    const tenantId = +req.query.tenant_id || 0;
    const limit = Math.min(50, Math.max(5, +req.query.limit || 20));
    const page = Math.max(1, +req.query.page || 1);
    const where = '($1::int = 0 OR d.tenant_id = $1::int)';
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM device_tokens d WHERE ${where}`, [tenantId]))[0].n;
    const rows = await db.query(`SELECT d.id, d.tenant_id, t.name AS shop, d.user_id, u.username, u.name AS user_name,
        d.platform, d.app_version, d.device, d.ip, d.last_ip, d.created_at, d.last_seen_at, d.active, d.last_error
      FROM device_tokens d JOIN tenants t ON t.id = d.tenant_id JOIN users u ON u.id = d.user_id
      WHERE ${where} ORDER BY d.last_seen_at DESC, d.id DESC LIMIT $2 OFFSET $3`,
      [tenantId, limit, (page - 1) * limit]);
    push.init(log);
    res.json({ devices: rows, total, page, pages: Math.max(1, Math.ceil(total / limit)), limit, push: push.status() });
  }));

  // Send one notification to every phone of every shop (tenant_id 0 / omitted) or of one shop, or to a single
  // device by token. Nothing is sent when FCM is not configured: the answer says which variable is missing.
  app.post('/api/admin/push/send', adminAuth, h(async (req, res) => {
    const b = req.body || {};
    const title = str(b.title, 'العنوان', 80);
    const text = str(b.body, 'النص', 500);
    push.init(log);
    if (!push.on()) throw new HttpError(403, 'الإشعارات مش متظبطة على السيرفر: ' + push.status().reason, 'push_off');
    if (!hit('push:' + req.admin.id, 30, 3600e3)) throw new HttpError(429, 'محاولات كتير. استنى شوية وجرب تاني');
    const tenantId = +b.tenant_id || 0;
    const deviceId = +b.device_id || 0;
    const rows = deviceId
      ? await db.query('SELECT id, token FROM device_tokens WHERE id=$1', [deviceId])
      : b.token
        ? await db.query('SELECT id, token FROM device_tokens WHERE token=$1', [String(b.token)])
        : await db.query('SELECT id, token FROM device_tokens WHERE ($1::int = 0 OR tenant_id = $1::int)', [tenantId]);
    if (!rows.length) throw new HttpError(404, deviceId ? 'الجهاز مش موجود' : 'مفيش أجهزة مسجلة للهدف ده');
    const out = await push.sendTo(db, rows.map((r) => r.token), { title, body: text, data: { type: 'admin' } }, log);
    // one line per device for the screen, keyed by row id: the token itself never leaves the server
    const byToken = new Map(out.results.map((r) => [r.token, r]));
    const results = rows.map((r) => { const x = byToken.get(r.token) || {}; return { id: r.id, ok: !!x.ok, code: x.code || null }; });
    delete out.results;
    alog(req, 'push_send', tenantId || null, { devices: rows.length, sent: out.sent, failed: out.failed });
    res.json({ ...out, results, devices: rows.length, title, body: text });
  }));

  app.get('/api/admin/me', adminAuth, h(async (req, res) => res.json({ admin: req.admin })));
};
