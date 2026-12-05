const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const db = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET required');
const TZ = 'Africa/Cairo';
const VERSION = require('./package.json').version;
const COMMIT = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || 'dev';
const STARTED = Date.now();
// structured logs: one JSON line each. Never bodies, tokens, passwords or query strings.
const recentErrors = []; let errorCount = 0;
const log = (level, event, f = {}) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...f });
  (level === 'error' ? console.error : console.log)(line);
  if (level === 'error') { errorCount++; recentErrors.push({ t: new Date().toISOString(), event, code: f.code || null, msg: String(f.msg || '').slice(0, 160) }); if (recentErrors.length > 20) recentErrors.shift(); }
};
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  });
  if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
  next();
});
// request log: method, path, status, ms. Never bodies, query strings, tokens or passwords.
app.use((req, res, next) => {
  if (req.path === '/healthz') return next();
  const t = Date.now();
  res.on('finish', () => {
    if (!req.path.startsWith('/api')) return;
    // which build called us: UA plus the app's own version headers. Never bodies, tokens or passwords.
    const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
    log(res.statusCode >= 500 ? 'error' : 'info', 'req', {
      m: req.method, p: req.path.replace(/\d+/g, ':id'), s: res.statusCode, ms: Date.now() - t,
      app: clip(req.get('x-app-version'), 24) || undefined,
      cli: clip(req.get('x-client'), 16) || undefined,
      ua: clip(req.get('user-agent'), 140) || undefined,
    });
  });
  next();
});
const bigJson = express.json({ limit: '8mb' }), smallJson = express.json({ limit: '100kb' });
app.use((req, res, next) => (req.path === '/api/restore' ? bigJson : smallJson)(req, res, next));
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res, p) => { if (p.endsWith('sw.js')) res.set('Cache-Control', 'no-cache'); } }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// Public Android download: one file on disk, two entry points (this page and the shop panel button).
// To ship a new build, replace web/apk/cashdesk.apk; the URL and the page stay the same.
const APK_FILE = path.join(__dirname, 'apk', 'cashdesk.apk');
const APK_NAME = 'cashdesk.apk';
const APK_TYPE = 'application/vnd.android.package-archive';
app.get(['/app', '/app/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'app.html')));
app.get('/app/' + APK_NAME, (req, res) => {
  res.sendFile(APK_FILE, { headers: { 'Content-Type': APK_TYPE, 'Content-Disposition': `attachment; filename="${APK_NAME}"`, 'Cache-Control': 'public, max-age=600' } },
    (err) => { if (err && !res.headersSent) res.status(404).type('text/plain').send('APK not uploaded'); });
});

class HttpError extends Error { constructor(s, m, code) { super(m); this.status = s; this.code = code; } }
const bad = (m, code) => new HttpError(400, m, code);
// every :id in a path must be a positive 32-bit integer, otherwise 404 (stops NaN/overflow reaching SQL)
app.param('id', (req, res, next, v) => (/^\d{1,9}$/.test(v) && +v > 0 ? next() : next(new HttpError(404, 'غير موجود'))));
const cents = (x) => Math.round(Number(x) * 100);
const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// ---------- helpers ----------
const num = (v, name, { min = 0, allowZero = false } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n > 1e9 || (allowZero ? n < min : n <= min)) throw bad(`قيمة غير صحيحة: ${name}`);
  return Math.round(n * 100) / 100;
};
const str = (v, name, max = 120, req = true) => {
  const s = (v == null ? '' : String(v)).trim();
  if (req && !s) throw bad(`مطلوب: ${name}`);
  if (s.length > max) throw bad(`${name} طويل جدا`);
  return s || null;
};
const DAY = `(created_at AT TIME ZONE '${TZ}')::date`;
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;
const MONTH = `date_trunc('month', created_at AT TIME ZONE '${TZ}') = date_trunc('month', now() AT TIME ZONE '${TZ}')`;

// ---------- auth ----------
const buckets = new Map();
const hit = (key, max, windowMs) => {
  const now = Date.now(); const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(now); buckets.set(key, arr); return true;
};
setInterval(() => { const now = Date.now(); for (const [k, a] of buckets) if (!a.length || now - a[a.length - 1] > 3600e3) buckets.delete(k); }, 600e3).unref();
const tooMany = (res) => res.status(429).json({ error: 'محاولات كتير، جرب بعد شوية' });
const limiter = (req, res, next) => (hit('login:' + req.ip, 30, 15 * 60e3) ? next() : tooMany(res));
const signupLimiter = (req, res, next) => (hit("signup:" + req.ip, 10, 3600e3) ? next() : tooMany(res));
app.use('/api', (req, res, next) => (hit('api:' + req.ip, +process.env.RATE_API_PER_MIN || 900, 60e3) ? next() : tooMany(res)));
const sign = (u) => jwt.sign({ id: u.id, tenant: u.tenant_id, role: u.role, name: u.name, pv: u.pw_ver || 0 }, SECRET, { expiresIn: '12h', algorithm: 'HS256' });
const DUMMY = bcrypt.hashSync('not-a-real-password', 10);
const pwOk = (pw) => { if (pw.length < 8) throw bad('كلمة السر 8 حروف على الأقل'); if (Buffer.byteLength(pw) > 72) throw bad('كلمة السر طويلة جدا (أقصى 72 بايت، حوالي 36 حرف عربي)'); };
const userCache = new Map();
const U_CACHE_MS = Number(process.env.USER_CACHE_MS || 15000);
setInterval(() => userCache.clear(), 600e3).unref();
const auth = h(async (req, res, next) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  try { req.user = jwt.verify(t, SECRET, { algorithms: ['HS256'] }); } catch { throw new HttpError(401, 'سجل دخول من جديد'); }
  req.user.tenant = req.user.tenant || req.user.shop; // tokens issued before the rename carry the old claim name
  // user row cached 15s (saves a database round trip per request). Every change to a user clears it, so a deactivation or
  // password change takes effect on the next request (single instance; with several instances the worst case is 15s).
  let u = userCache.get(req.user.id);
  if (!u || Date.now() - u.at > U_CACHE_MS) {
    const rows = await db.query(`SELECT u.active, u.role, u.pw_ver, u.tenant_id, t.status,
        (t.subscription_end IS NULL OR t.subscription_end >= (now() AT TIME ZONE '${TZ}')::date) AS sub_ok
      FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.id=$1`, [req.user.id]);
    u = rows.length ? { ...rows[0], at: Date.now() } : null;
    if (u) userCache.set(req.user.id, u); else userCache.delete(req.user.id);
  }
  if (!u || !u.active || (u.pw_ver || 0) !== (req.user.pv || 0)) throw new HttpError(401, 'سجل دخول من جديد');
  // a suspended or expired tenant is shut out on every request, not only at login, so an open session stops working
  if (u.status !== 'active') throw new HttpError(403, 'المحل موقوف. كلم صاحب التطبيق', 'suspended');
  if (!u.sub_ok) throw new HttpError(403, 'اشتراك المحل انتهى. كلم صاحب التطبيق للتجديد', 'expired');
  req.user.role = u.role;
  // Idempotency: a repeated POST with the same Idempotency-Key replays the first answer instead of running twice.
  const key = req.method === 'POST' ? String(req.headers['idempotency-key'] || '').slice(0, 80) : '';
  if (key) {
    const k = req.user.id + ':' + req.path.replace(/\d+/g, ':id') + ':' + key;
    const ins = await db.query('INSERT INTO idem_keys(k) VALUES($1) ON CONFLICT DO NOTHING RETURNING k', [k]);
    if (!ins.length) {
      const row = (await db.query('SELECT status, body FROM idem_keys WHERE k=$1', [k]))[0];
      if (row && row.body) return res.status(row.status).json(JSON.parse(row.body));
      // a key left without an answer for 60s+ belongs to a request that died (crash/restart): free it so the retry can run
      const stale = await db.query(`DELETE FROM idem_keys WHERE k=$1 AND body IS NULL AND created_at < now() - interval '60 seconds' RETURNING k`, [k]);
      if (!stale.length) throw new HttpError(409, 'العملية لسه بتتنفذ، استنى ثانية');
      await db.query('INSERT INTO idem_keys(k) VALUES($1) ON CONFLICT DO NOTHING', [k]);
    }
    const orig = res.json.bind(res);
    res.json = (b) => {
      const p = res.statusCode < 400 ? db.query('UPDATE idem_keys SET status=$2, body=$3 WHERE k=$1', [k, res.statusCode, JSON.stringify(b)]) : db.query('DELETE FROM idem_keys WHERE k=$1', [k]);
      p.catch((e) => log('error', 'idem', { msg: e.message }));
      return orig(b);
    };
  }
  next();
});
const audit = (req, action, detail) => db.query('INSERT INTO audit_log(tenant_id,user_id,action,detail) VALUES($1,$2,$3,$4)', [req.user.tenant, req.user.id, action, detail ? JSON.stringify(detail).slice(0, 500) : null]).catch((e) => log('error', 'audit', { msg: e.message }));
const owner = (req, res, next) => (req.user.role === 'owner' ? next() : next(new HttpError(403, 'الصلاحية للمالك فقط')));

// Signup is a one-time setup: allowed only while the app has no super admin and no tenant yet, and (when SETUP_CODE is set)
// only with that code. After that every tenant is created from the admin panel, so nobody can claim the server.
const SETUP_CODE = process.env.SETUP_CODE || '';
const setupOpen = async () => !(await db.query('SELECT 1 FROM admins LIMIT 1')).length && !(await db.query('SELECT 1 FROM users LIMIT 1')).length;
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && require('crypto').timingSafeEqual(A, B); };
app.get('/api/setup-status', h(async (req, res) => {
  const open = await setupOpen();
  res.json({ open: open && (!!SETUP_CODE || process.env.NODE_ENV !== 'production'), needs_code: !!SETUP_CODE, configured: !!SETUP_CODE || process.env.NODE_ENV !== 'production' });
}));
app.post('/api/signup', signupLimiter, h(async (req, res) => {
  if (!(await setupOpen())) throw new HttpError(403, 'التسجيل مقفول. المحلات بتتضاف من صاحب التطبيق');
  if (process.env.NODE_ENV === 'production' && !SETUP_CODE) throw new HttpError(403, 'السيرفر لسه متظبطش (SETUP_CODE)');
  if (SETUP_CODE && !safeEq(String(req.body.setup_code || '').slice(0, 200), SETUP_CODE)) { hit('setupfail:' + req.ip, 1e9, 3600e3); throw new HttpError(403, 'كود التفعيل غلط'); }
  const shop = str(req.body.shop, 'اسم المحل'), name = str(req.body.name, 'الاسم');
  const username = str(req.body.username, 'اسم المستخدم', 40).toLowerCase();
  const pw = String(req.body.password || ''); pwOk(pw);
  if (!/^[a-z0-9_.]+$/.test(username)) throw bad('اسم المستخدم حروف إنجليزي وأرقام فقط');
  const hash = await bcrypt.hash(pw, 10);
  const u = await db.tx(async (q) => {
    await q('SELECT pg_advisory_xact_lock(727002)');
    if ((await q('SELECT 1 FROM admins LIMIT 1')).length || (await q('SELECT 1 FROM users LIMIT 1')).length) throw new HttpError(403, 'التسجيل مقفول');
    const s = (await q('INSERT INTO tenants(name) VALUES($1) RETURNING id', [shop]))[0];
    return (await q(`INSERT INTO users(tenant_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'owner') RETURNING *`, [s.id, name, username, hash]))[0];
  });
  res.json({ token: sign(u), user: { name: u.name, role: u.role } });
}));
// the app reports why its push registrar stopped (no session, no FCM token, no permission).
// Unauthenticated on purpose: it must work exactly when registration failed. Never carries a token.
app.post('/api/push/debug', (req, res) => {
  const b = req.body || {};
  log('warn', 'push_debug', {
    reason: String(b.reason || '').slice(0, 40),
    app: String(b.app_version || req.get('x-app-version') || '').slice(0, 24),
    device: String(b.device || '').slice(0, 60),
    ua: String(req.get('user-agent') || '').slice(0, 140),
  });
  res.json({ ok: true });
});

app.post('/api/login', limiter, h(async (req, res) => {
  const uname = String(req.body.username || '').replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, '').toLowerCase().slice(0, 40);
  const recent = (k) => (buckets.get(k) || []).filter((t) => Date.now() - t < 15 * 60e3).length;
  // 8 failures from one IP on one name, or 40 from anywhere: so a stranger can't lock the real owner out by guessing
  if (recent('fail:' + uname + ':' + req.ip) >= 8 || recent('fail:' + uname) >= 40) return tooMany(res);
  const u = (await db.query('SELECT * FROM users WHERE username=$1', [uname]))[0];
  // Copy/paste from a link or chat often adds a trailing space/newline or invisible direction marks. Try the password as typed,
  // then once more with those stripped (generated passwords never contain them).
  const raw = String(req.body.password || '').slice(0, 200), clean = raw.replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, '');
  let ok = await bcrypt.compare(raw, u ? u.pass_hash : DUMMY);
  if (!ok && clean !== raw && clean) ok = await bcrypt.compare(clean, u ? u.pass_hash : DUMMY);
  ok = ok && u && u.active;
  if (!ok) { hit('fail:' + uname, 1e9, 15 * 60e3); hit('fail:' + uname + ':' + req.ip, 1e9, 15 * 60e3); throw new HttpError(401, 'بيانات الدخول غلط'); }
  // the tenant must be active and inside its subscription; the same check runs on every request in auth()
  const t = (await db.query(`SELECT status, (subscription_end IS NULL OR subscription_end >= (now() AT TIME ZONE '${TZ}')::date) AS sub_ok FROM tenants WHERE id=$1`, [u.tenant_id]))[0];
  if (t && t.status !== 'active') throw new HttpError(403, 'المحل موقوف. كلم صاحب التطبيق', 'suspended');
  if (t && !t.sub_ok) throw new HttpError(403, 'اشتراك المحل انتهى. كلم صاحب التطبيق للتجديد', 'expired');
  buckets.delete('fail:' + uname + ':' + req.ip);
  res.json({ token: sign(u), user: { name: u.name, role: u.role } });
}));
app.get('/api/me', auth, h(async (req, res) => {
  const s = (await db.query(`SELECT name, opening_cash, status, subscription_end,
      (subscription_end - (now() AT TIME ZONE '${TZ}')::date) AS days_left FROM tenants WHERE id=$1`, [req.user.tenant]))[0];
  res.json({ user: { name: req.user.name, role: req.user.role }, shop: s });
}));
app.put('/api/shop', auth, owner, h(async (req, res) => {
  await db.query('UPDATE tenants SET name=$1, opening_cash=$2 WHERE id=$3',
    [str(req.body.name, 'اسم المحل'), num(req.body.opening_cash ?? 0, 'رصيد الدرج', { allowZero: true }), req.user.tenant]);
  audit(req, 'shop_update', { opening_cash: req.body.opening_cash });
  res.json({ ok: true });
}));

// ---------- staff ----------
app.get('/api/users', auth, owner, h(async (req, res) => {
  res.json(await db.query(`SELECT u.id, u.name, u.username, u.role, u.active,
    (SELECT COUNT(*)::int FROM wallets w WHERE w.user_id=u.id) AS wallets
    FROM users u WHERE u.tenant_id=$1 ORDER BY u.id`, [req.user.tenant]));
}));
app.post('/api/users', auth, owner, h(async (req, res) => {
  const username = str(req.body.username, 'اسم المستخدم', 40).toLowerCase();
  if (!/^[a-z0-9_.]+$/.test(username)) throw bad('اسم المستخدم حروف إنجليزي وأرقام فقط');
  const pw = String(req.body.password || ''); pwOk(pw);
  if ((await db.query('SELECT 1 FROM users WHERE username=$1', [username])).length) throw bad('اسم المستخدم مستخدم قبل كده');
  await db.query(`INSERT INTO users(tenant_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'staff')`,
    [req.user.tenant, str(req.body.name, 'الاسم'), username, await bcrypt.hash(pw, 10)]);
  audit(req, 'staff_add', { username });
  res.json({ ok: true });
}));
app.put('/api/users/:id', auth, owner, h(async (req, res) => {
  const id = +req.params.id;
  if (id === req.user.id) throw bad('مينفعش توقف نفسك');
  userCache.delete(id);
  const t = (await db.query('SELECT id, role FROM users WHERE id=$1 AND tenant_id=$2', [id, req.user.tenant]))[0];
  if (!t) throw new HttpError(404, 'الموظف مش موجود');
  if (t.role === 'owner') throw new HttpError(403, 'مينفعش تعدل المالك');
  if (req.body.password) {
    const pw = String(req.body.password); pwOk(pw);
    await db.query('UPDATE users SET pass_hash=$1, pw_ver=pw_ver+1 WHERE id=$2 AND tenant_id=$3', [await bcrypt.hash(pw, 10), id, req.user.tenant]);
    audit(req, 'staff_password', { id });
  }
  if (typeof req.body.active === 'boolean') { await db.query('UPDATE users SET active=$1 WHERE id=$2 AND tenant_id=$3', [req.body.active, id, req.user.tenant]); audit(req, 'staff_active', { id, active: req.body.active }); }
  userCache.delete(id);
  res.json({ ok: true });
}));
app.post('/api/me/password', auth, h(async (req, res) => {
  if (!hit('pw:' + req.user.id, 10, 15 * 60e3)) return tooMany(res);
  const u = (await db.query('SELECT * FROM users WHERE id=$1', [req.user.id]))[0];
  if (!(await bcrypt.compare(String(req.body.old || '').slice(0, 200), u.pass_hash))) throw new HttpError(403, 'كلمة السر الحالية غلط');
  const pw = String(req.body.password || ''); pwOk(pw);
  const r = (await db.query('UPDATE users SET pass_hash=$1, pw_ver=pw_ver+1 WHERE id=$2 RETURNING *', [await bcrypt.hash(pw, 10), u.id]))[0];
  userCache.delete(u.id);
  audit(req, 'password_change', null);
  res.json({ token: sign(r) });
}));

// ---------- wallets ----------
// a wallet belongs to one person of the same shop (one staff can hold several wallets); no assignee = the shop's own wallet, owner only
const assignTo = async (shop, v) => {
  if (v === undefined) return undefined; // not sent: leave the assignment as it is
  if (v === null || v === '' || v === 0 || v === '0') return null;
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw bad('الموظف غلط');
  const u = (await db.query('SELECT id FROM users WHERE id=$1 AND tenant_id=$2', [id, shop]))[0];
  if (!u) throw bad('الموظف مش موجود في المحل ده');
  return id;
};
const walletUsage = (mine) => `
  SELECT w.id, w.name, w.provider, w.number, w.balance, w.daily_limit, w.monthly_limit, w.active, w.user_id, u.name AS assignee,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type='withdraw' AND ${DAY.replace(/created_at/g, 't.created_at')} = ${TODAY}),0) AS in_day,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type<>'withdraw' AND ${DAY.replace(/created_at/g, 't.created_at')} = ${TODAY}),0) AS out_day,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type='withdraw' AND ${MONTH.replace(/created_at/g, 't.created_at')}),0) AS in_month,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type<>'withdraw' AND ${MONTH.replace(/created_at/g, 't.created_at')}),0) AS out_month
  FROM wallets w LEFT JOIN transactions t ON t.wallet_id=w.id AND NOT t.voided
  LEFT JOIN users u ON u.id=w.user_id
  WHERE w.tenant_id=$1${mine ? ' AND (w.user_id IS NULL OR w.user_id=$2)' : ''} GROUP BY w.id, u.name ORDER BY w.active DESC, w.id`;
app.get('/api/wallets', auth, h(async (req, res) => {
  const mine = req.user.role !== 'owner'; // staff see only the wallets assigned to them; the owner sees every wallet
  res.json(await db.query(walletUsage(mine), mine ? [req.user.tenant, req.user.id] : [req.user.tenant]));
}));
app.post('/api/wallets', auth, owner, h(async (req, res) => {
  const b = req.body;
  const uid = await assignTo(req.user.tenant, b.user_id);
  const r = await db.query(
    'INSERT INTO wallets(tenant_id,name,provider,number,balance,daily_limit,monthly_limit,user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [req.user.tenant, str(b.name, 'اسم المحفظة', 60), str(b.provider, 'الشركة', 40), str(b.number, 'الرقم', 30, false),
      num(b.balance ?? 0, 'الرصيد', { allowZero: true }), num(b.daily_limit ?? 60000, 'الحد اليومي'), num(b.monthly_limit ?? 200000, 'الحد الشهري'),
      uid === undefined ? null : uid]);
  audit(req, 'wallet_add', { id: r[0].id, user_id: uid === undefined ? null : uid });
  res.json(r[0]);
}));
app.put('/api/wallets/:id', auth, owner, h(async (req, res) => {
  const b = req.body;
  const uid = await assignTo(req.user.tenant, b.user_id);
  const base = [str(b.name, 'اسم المحفظة', 60), str(b.number, 'الرقم', 30, false), num(b.daily_limit, 'الحد اليومي'), num(b.monthly_limit, 'الحد الشهري'), b.active !== false];
  const sql = uid === undefined
    ? 'UPDATE wallets SET name=$1, number=$2, daily_limit=$3, monthly_limit=$4, active=$5 WHERE id=$6 AND tenant_id=$7 RETURNING id'
    : 'UPDATE wallets SET name=$1, number=$2, daily_limit=$3, monthly_limit=$4, active=$5, user_id=$8 WHERE id=$6 AND tenant_id=$7 RETURNING id';
  const params = uid === undefined ? [...base, +req.params.id, req.user.tenant] : [...base, +req.params.id, req.user.tenant, uid];
  const r = await db.query(sql, params);
  if (!r.length) throw new HttpError(404, 'المحفظة مش موجودة');
  audit(req, 'wallet_edit', { id: +req.params.id, daily: b.daily_limit, monthly: b.monthly_limit, active: b.active !== false, user_id: uid === undefined ? undefined : uid });
  res.json({ ok: true });
}));
app.post('/api/wallets/:id/adjust', auth, owner, h(async (req, res) => {
  // owner corrects a wallet balance to the real figure (stock-take); logged as a note-less correction on the wallet only
  const bal = num(req.body.balance, 'الرصيد', { allowZero: true });
  const old = (await db.query('SELECT balance FROM wallets WHERE id=$1 AND tenant_id=$2', [+req.params.id, req.user.tenant]))[0];
  if (!old) throw new HttpError(404, 'المحفظة مش موجودة');
  const r = await db.query('UPDATE wallets SET balance=$1 WHERE id=$2 AND tenant_id=$3 RETURNING id', [bal, +req.params.id, req.user.tenant]);
  if (!r.length) throw new HttpError(404, 'المحفظة مش موجودة');
  audit(req, 'wallet_adjust', { id: +req.params.id, from: old.balance, to: bal });
  res.json({ ok: true });
}));

// ---------- transactions ----------
app.post('/api/transactions', auth, h(async (req, res) => {
  const b = req.body;
  if (!['withdraw', 'deposit', 'transfer'].includes(b.type)) throw bad('نوع العملية غلط');
  const amount = num(b.amount, 'المبلغ'), commission = num(b.commission ?? 0, 'العمولة', { allowZero: true });
  const phone = str(b.customer_phone, 'رقم العميل', 20, false), note = str(b.note, 'ملاحظة', 200, false);
  const force = b.force === true && req.user.role === 'owner';
  const out = await db.tx(async (q) => {
    const w = (await q('SELECT * FROM wallets WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+b.wallet_id, req.user.tenant]))[0];
    if (!w || !w.active) throw bad('المحفظة غير متاحة');
    // an unassigned wallet is the tenant's shared wallet, so every user of the tenant may use it
    if (req.user.role !== 'owner' && w.user_id != null && w.user_id !== req.user.id) throw new HttpError(403, 'المحفظة دي مش متاحة لحسابك', 'wallet');
    const dir = b.type === 'withdraw' ? "t.type='withdraw'" : "t.type<>'withdraw'";
    const u = (await q(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE ${DAY} = ${TODAY}),0) AS d,
        COALESCE(SUM(amount) FILTER (WHERE ${MONTH}),0) AS m
      FROM transactions t WHERE t.wallet_id=$1 AND NOT t.voided AND ${dir}`, [w.id]))[0];
    if (force && (cents(u.d) + cents(amount) > cents(w.daily_limit) || cents(u.m) + cents(amount) > cents(w.monthly_limit) || cents(w.balance) + cents(b.type === 'withdraw' ? amount : -amount) < 0)) audit(req, 'tx_force', { wallet: w.id, type: b.type, amount });
    if (!force) {
      if (cents(u.d) + cents(amount) > cents(w.daily_limit)) throw new HttpError(409, `العملية هتعدي الحد اليومي (${(cents(w.daily_limit) - cents(u.d)) / 100} متبقي)`, 'limit');
      if (cents(u.m) + cents(amount) > cents(w.monthly_limit)) throw new HttpError(409, `العملية هتعدي الحد الشهري (${(cents(w.monthly_limit) - cents(u.m)) / 100} متبقي)`, 'limit');
    }
    const walletDelta = b.type === 'withdraw' ? amount : -amount;
    const cashDelta = b.type === 'withdraw' ? -(amount - commission) : amount + commission;
    if (b.type === 'withdraw' && commission > amount) throw bad('العمولة أكبر من المبلغ');
    if (!force && cents(w.balance) + cents(walletDelta) < 0) throw new HttpError(409, `رصيد المحفظة مش كفاية (${w.balance})`, 'balance');
    await q('UPDATE wallets SET balance=balance+$1 WHERE id=$2', [walletDelta, w.id]);
    return (await q(`INSERT INTO transactions(tenant_id,wallet_id,type,amount,commission,cash_delta,wallet_delta,customer_phone,note,user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [req.user.tenant, w.id, b.type, amount, commission, cashDelta, walletDelta, phone, note, req.user.id]))[0];
  });
  res.json(out);
}));
app.get('/api/transactions', auth, h(async (req, res) => {
  const lim = Math.max(1, Math.min(Math.floor(+req.query.limit) || 50, 200));
  const params = [req.user.tenant, lim]; let where = '';
  if (req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) { params.push(req.query.date); where = ` AND ${DAY.replace(/created_at/g, 't.created_at')} = $3`; }
  res.json(await db.query(`SELECT t.id, t.type, t.amount, t.commission, t.customer_phone, t.note, t.voided, t.created_at,
      w.name AS wallet, u.name AS by FROM transactions t JOIN wallets w ON w.id=t.wallet_id LEFT JOIN users u ON u.id=t.user_id
      WHERE t.tenant_id=$1${where} ORDER BY t.id DESC LIMIT $2`, params));
}));
app.post('/api/transactions/:id/void', auth, owner, h(async (req, res) => {
  await db.tx(async (q) => {
    const t = (await q('SELECT * FROM transactions WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, req.user.tenant]))[0];
    if (!t) throw new HttpError(404, 'العملية مش موجودة');
    if (t.voided) throw bad('العملية ملغية قبل كده');
    const w = (await q('SELECT balance FROM wallets WHERE id=$1 FOR UPDATE', [t.wallet_id]))[0];
    if (cents(w.balance) - cents(t.wallet_delta) < 0) throw new HttpError(409, `مينفعش تلغي: رصيد المحفظة (${w.balance}) مش هيكفي. اعمل جرد للرصيد الأول لو فعلا فيه فرق`, 'balance');
    await q('UPDATE transactions SET voided=true WHERE id=$1', [t.id]);
    await q('UPDATE wallets SET balance=balance-$1 WHERE id=$2', [t.wallet_delta, t.wallet_id]);
  });
  audit(req, 'tx_void', { id: +req.params.id });
  res.json({ ok: true });
}));

// ---------- customers & debts ----------
app.get('/api/customers', auth, h(async (req, res) => {
  res.json(await db.query(`SELECT c.id, c.name, c.phone,
    COALESCE(SUM(CASE d.kind WHEN 'debt' THEN d.amount ELSE -d.amount END),0) AS balance
    FROM customers c LEFT JOIN debts d ON d.customer_id=c.id WHERE c.tenant_id=$1 GROUP BY c.id ORDER BY balance DESC, c.name`, [req.user.tenant]));
}));
app.post('/api/customers', auth, h(async (req, res) => {
  const r = await db.query('INSERT INTO customers(tenant_id,name,phone) VALUES($1,$2,$3) RETURNING id', [req.user.tenant, str(req.body.name, 'اسم العميل', 80), str(req.body.phone, 'الموبايل', 20, false)]);
  res.json(r[0]);
}));
app.get('/api/customers/:id/debts', auth, h(async (req, res) => {
  const c = (await db.query('SELECT id,name,phone FROM customers WHERE id=$1 AND tenant_id=$2', [+req.params.id, req.user.tenant]))[0];
  if (!c) throw new HttpError(404, 'العميل مش موجود');
  c.entries = await db.query('SELECT id,kind,amount,note,created_at FROM debts WHERE customer_id=$1 ORDER BY id DESC LIMIT 200', [c.id]);
  res.json(c);
}));
app.post('/api/customers/:id/debts', auth, h(async (req, res) => {
  if (!['debt', 'payment'].includes(req.body.kind)) throw bad('نوع غلط');
  const amount = num(req.body.amount, 'المبلغ');
  await db.tx(async (q) => {
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, req.user.tenant])).length) throw new HttpError(404, 'العميل مش موجود');
    if (req.body.kind === 'payment') {
      const b = (await q(`SELECT COALESCE(SUM(CASE kind WHEN 'debt' THEN amount ELSE -amount END),0) AS b FROM debts WHERE customer_id=$1`, [+req.params.id]))[0].b;
      if (cents(amount) > cents(b)) throw bad(`السداد أكبر من المديونية (${b})`);
    }
    await q('INSERT INTO debts(tenant_id,customer_id,kind,amount,note,user_id) VALUES($1,$2,$3,$4,$5,$6)',
      [req.user.tenant, +req.params.id, req.body.kind, amount, str(req.body.note, 'ملاحظة', 200, false), req.user.id]);
  });
  res.json({ ok: true });
}));

// ---------- expenses ----------
app.get('/api/expenses', auth, owner, h(async (req, res) => {
  res.json(await db.query('SELECT id,title,category,amount,created_at FROM expenses WHERE tenant_id=$1 ORDER BY id DESC LIMIT 100', [req.user.tenant]));
}));
app.post('/api/expenses', auth, h(async (req, res) => {
  await db.query('INSERT INTO expenses(tenant_id,title,category,amount,user_id) VALUES($1,$2,$3,$4,$5)',
    [req.user.tenant, str(req.body.title, 'البند', 100), str(req.body.category, 'التصنيف', 40, false), num(req.body.amount, 'المبلغ'), req.user.id]);
  res.json({ ok: true });
}));
app.delete('/api/expenses/:id', auth, owner, h(async (req, res) => {
  const d = await db.query('DELETE FROM expenses WHERE id=$1 AND tenant_id=$2 RETURNING title, amount', [+req.params.id, req.user.tenant]);
  if (!d.length) throw new HttpError(404, 'مش موجود');
  audit(req, 'expense_delete', d[0]);
  res.json({ ok: true });
}));

// ---------- installments ----------
const addMonths = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};
app.post('/api/plans', auth, h(async (req, res) => {
  const b = req.body;
  const total = num(b.total, 'الإجمالي'), down = num(b.down_payment ?? 0, 'المقدم', { allowZero: true });
  const months = Math.round(num(b.months, 'عدد الشهور'));
  if (months > 60) throw bad('أقصى مدة 60 شهر');
  if (down >= total) throw bad('المقدم لازم يكون أقل من الإجمالي');
  const start = /^\d{4}-\d{2}-\d{2}$/.test(b.first_due) ? b.first_due : null;
  if (!start) throw bad('تاريخ أول قسط مطلوب');
  const remaining = Math.round((total - down) * 100);
  const base = Math.floor(remaining / months);
  const id = await db.tx(async (q) => {
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2', [+b.customer_id, req.user.tenant])).length) throw bad('اختار عميل');
    const p = (await q('INSERT INTO plans(tenant_id,customer_id,item,total,down_payment,months) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [req.user.tenant, +b.customer_id, str(b.item, 'الصنف', 120), total, down, months]))[0];
    for (let i = 0; i < months; i++) {
      const amt = (i === months - 1 ? remaining - base * (months - 1) : base) / 100; // last installment absorbs rounding
      await q('INSERT INTO plan_items(plan_id,due_date,amount) VALUES($1,$2,$3)', [p.id, addMonths(start, i), amt]);
    }
    return p.id;
  });
  res.json({ id });
}));
app.get('/api/plans', auth, h(async (req, res) => {
  res.json(await db.query(`SELECT p.id, p.item, p.total, p.down_payment, p.months, c.name AS customer, c.phone,
      COALESCE(SUM(i.amount-i.paid),0) AS remaining,
      COALESCE(SUM(i.amount-i.paid) FILTER (WHERE i.due_date < ${TODAY} AND i.paid < i.amount),0) AS overdue,
      MIN(i.due_date) FILTER (WHERE i.paid < i.amount) AS next_due
    FROM plans p JOIN customers c ON c.id=p.customer_id JOIN plan_items i ON i.plan_id=p.id
    WHERE p.tenant_id=$1 GROUP BY p.id, c.name, c.phone ORDER BY (COALESCE(SUM(i.amount-i.paid),0)=0), overdue DESC, p.id DESC`, [req.user.tenant]));
}));
app.get('/api/plans/:id', auth, h(async (req, res) => {
  const p = (await db.query(`SELECT p.*, c.name AS customer FROM plans p JOIN customers c ON c.id=p.customer_id WHERE p.id=$1 AND p.tenant_id=$2`, [+req.params.id, req.user.tenant]))[0];
  if (!p) throw new HttpError(404, 'الخطة مش موجودة');
  p.items = await db.query(`SELECT id, to_char(due_date,'YYYY-MM-DD') AS due_date, amount, paid FROM plan_items WHERE plan_id=$1 ORDER BY due_date, id`, [p.id]);
  res.json(p);
}));
app.post('/api/plans/:id/pay', auth, h(async (req, res) => {
  let left = Math.round(num(req.body.amount, 'المبلغ') * 100);
  await db.tx(async (q) => {
    if (!(await q('SELECT 1 FROM plans WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, req.user.tenant])).length) throw new HttpError(404, 'الخطة مش موجودة');
    const items = await q('SELECT id, amount, paid FROM plan_items WHERE plan_id=$1 AND paid < amount ORDER BY due_date, id FOR UPDATE', [+req.params.id]);
    const due = items.reduce((s, i) => s + Math.round((i.amount - i.paid) * 100), 0);
    if (left > due) throw bad(`المبلغ أكبر من المتبقي (${due / 100})`);
    for (const it of items) {
      if (left <= 0) break;
      const take = Math.min(left, Math.round((it.amount - it.paid) * 100));
      await q('UPDATE plan_items SET paid=paid+$1, paid_at=now() WHERE id=$2', [take / 100, it.id]);
      left -= take;
    }
  });
  res.json({ ok: true });
}));

// ---------- reports ----------
app.get('/api/dashboard', auth, h(async (req, res) => {
  // one statement = one round trip to the database (each extra query costs ~70-150 ms to Neon)
  const [r] = await db.query(`SELECT
    (SELECT COUNT(*)::int FROM transactions WHERE tenant_id=$1 AND NOT voided AND ($2::int IS NULL OR user_id=$2) AND ${DAY} = ${TODAY}) AS t_n,
    (SELECT COALESCE(SUM(amount),0) FROM transactions WHERE tenant_id=$1 AND NOT voided AND ($2::int IS NULL OR user_id=$2) AND ${DAY} = ${TODAY}) AS t_volume,
    (SELECT COALESCE(SUM(commission),0) FROM transactions WHERE tenant_id=$1 AND NOT voided AND ($2::int IS NULL OR user_id=$2) AND ${DAY} = ${TODAY}) AS t_commission,
    (SELECT COALESCE(SUM(balance) FILTER (WHERE active),0) FROM wallets WHERE tenant_id=$1 AND ($2::int IS NULL OR user_id IS NULL OR user_id=$2)) AS wallets_total,
    (SELECT COUNT(*)::int FROM wallets WHERE tenant_id=$1 AND active AND ($2::int IS NULL OR user_id IS NULL OR user_id=$2)) AS wallets_n,
    (SELECT opening_cash FROM tenants WHERE id=$1)
      + COALESCE((SELECT SUM(cash_delta) FROM transactions WHERE tenant_id=$1 AND NOT voided),0)
      - COALESCE((SELECT SUM(amount) FROM expenses WHERE tenant_id=$1),0)
      + COALESCE((SELECT SUM(cash_delta) FROM machine_ops WHERE tenant_id=$1 AND NOT voided),0)
      + COALESCE((SELECT SUM(cash_delta) FROM sales WHERE tenant_id=$1 AND NOT voided),0)
      + COALESCE((SELECT SUM(cash_delta) FROM stock_in WHERE tenant_id=$1),0)
      + COALESCE((SELECT COALESCE(SUM(paid),0) - COALESCE(SUM(cost) FILTER (WHERE status='delivered'),0) FROM repairs WHERE tenant_id=$1),0) AS cash,
    (SELECT COALESCE(SUM(CASE kind WHEN 'debt' THEN amount ELSE -amount END),0) FROM debts WHERE tenant_id=$1) AS owed,
    (SELECT COALESCE(SUM(i.amount-i.paid) FILTER (WHERE i.due_date < ${TODAY}),0) FROM plan_items i JOIN plans p ON p.id=i.plan_id WHERE p.tenant_id=$1) AS overdue,
    (SELECT COALESCE(SUM(i.amount-i.paid),0) FROM plan_items i JOIN plans p ON p.id=i.plan_id WHERE p.tenant_id=$1) AS remaining,
    (SELECT COALESCE(SUM(balance) FILTER (WHERE active),0) FROM machines WHERE tenant_id=$1) AS machines_total,
    (SELECT COUNT(*)::int FROM shortages WHERE tenant_id=$1 AND status<>'received') AS shortages_open,
    (SELECT COUNT(*)::int FROM repairs WHERE tenant_id=$1 AND status<>'delivered') AS repairs_open,
    (SELECT COUNT(*)::int FROM repairs WHERE tenant_id=$1 AND status='ready') AS repairs_ready,
    (SELECT COUNT(*)::int FROM products WHERE tenant_id=$1 AND active AND stock<=min_stock AND min_stock>0) AS low_stock`,
    // $2 scopes the wallet and today figures to the caller's own wallets when a staff member asks
    [req.user.tenant, req.user.role === 'owner' ? null : req.user.id]);
  res.json({ extra: { machines_total: r.machines_total, shortages_open: r.shortages_open, repairs_open: r.repairs_open, repairs_ready: r.repairs_ready, low_stock: r.low_stock },
    today: { n: r.t_n, volume: r.t_volume, commission: r.t_commission }, wallets_total: r.wallets_total, wallets_n: r.wallets_n, cash: req.user.role === 'owner' ? r.cash : null,
    debts_owed: r.owed, installments: { overdue: r.overdue, remaining: r.remaining } });
}));
app.get('/api/report', auth, owner, h(async (req, res) => {
  const s = req.user.tenant;
  const range = req.query.range === 'month' ? 'month' : 'day';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : null;
  const dayCond = date ? `${DAY} = $2::date` : `${DAY} = ${TODAY}`;
  const cond = range === 'month' ? MONTH : dayCond;
  const params = date && range === 'day' ? [s, date] : [s];
  const rc = cond.replace(/created_at/g, 'delivered_at');
  // independent reads run in parallel on the pool (one round trip of latency instead of six)
  const [byType, [ex], byWallet, byStaff, [mc], [sp], [rp]] = await Promise.all([
    db.query(`SELECT type, COUNT(*)::int AS n, COALESCE(SUM(amount),0) AS volume, COALESCE(SUM(commission),0) AS commission
      FROM transactions WHERE tenant_id=$1 AND NOT voided AND ${cond} GROUP BY type ORDER BY type`, params),
    db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE tenant_id=$1 AND ${cond}`, params),
    db.query(`SELECT w.name, COUNT(t.id)::int AS n, COALESCE(SUM(t.commission),0) AS commission
      FROM transactions t JOIN wallets w ON w.id=t.wallet_id WHERE t.tenant_id=$1 AND NOT t.voided AND ${cond.replace(/created_at/g, 't.created_at')} GROUP BY w.name ORDER BY commission DESC`, params),
    db.query(`SELECT COALESCE(u.name,'—') AS name, COUNT(t.id)::int AS n, COALESCE(SUM(t.commission),0) AS commission
      FROM transactions t LEFT JOIN users u ON u.id=t.user_id WHERE t.tenant_id=$1 AND NOT t.voided AND ${cond.replace(/created_at/g, 't.created_at')} GROUP BY u.name ORDER BY commission DESC`, params),
    db.query(`SELECT COALESCE(SUM(fee),0) AS v, COUNT(*)::int AS n FROM machine_ops WHERE tenant_id=$1 AND NOT voided AND kind='service' AND ${cond}`, params),
    db.query(`SELECT COALESCE(SUM((unit_price-unit_cost)*qty),0) AS v, COALESCE(SUM(total),0) AS revenue FROM sales WHERE tenant_id=$1 AND NOT voided AND ${cond}`, params),
    db.query(`SELECT COALESCE(SUM(price-cost),0) AS v, COUNT(*)::int AS n FROM repairs WHERE tenant_id=$1 AND status='delivered' AND ${rc}`, params),
  ]);
  const walletCommission = byType.reduce((a, r) => a + r.commission, 0);
  const R = (n) => Math.round(n * 100) / 100;
  const commission = R(walletCommission + mc.v);
  const profit = R(walletCommission + mc.v + sp.v + rp.v - ex.total);
  res.json({ range, by_type: byType, by_wallet: byWallet, by_staff: byStaff, commission, wallet_commission: R(walletCommission), machine_fees: mc.v, machine_ops: mc.n, sales_profit: R(sp.v), sales_revenue: sp.revenue, repairs_profit: R(rp.v), repairs_n: rp.n, expenses: ex.total, profit });
}));

require('./extra')(app, { db, auth, owner, h, bad, HttpError, num, str, DAY, TODAY, cents, audit });
require('./exports')(app, { db, auth, owner, h, audit });
require('./admin')(app, { db, h, bad, str, num, HttpError, bcrypt, jwt, SECRET, log, hit, buckets, limiter, TZ, userCache });
require('./restore')(app, { db, auth, owner, h, audit, bad, HttpError, hit, tooMany, bcrypt });
require('./push')(app, { db, auth, h, bad, str });
app.get('/api/audit', auth, owner, h(async (req, res) => {
  res.json(await db.query(`SELECT a.id, a.action, a.detail, a.created_at, u.name AS by FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.tenant_id=$1 ORDER BY a.id DESC LIMIT 100`, [req.user.tenant]));
}));
// /healthz = liveness only (no DB call), so Render's frequent checks never wake Neon or burn its free compute hours.
// /readyz = checks the database (use it by hand or from an uptime monitor).
app.get('/healthz', (req, res) => res.json({ ok: true, version: VERSION }));
app.get('/readyz', async (req, res) => {
  try { await db.query('SELECT 1'); res.json({ ok: true, db: true }); } catch (e) { log('error', 'ready', { msg: e.message }); res.status(503).json({ ok: false, db: false }); }
});
app.get('/api/status', auth, owner, h(async (req, res) => {
  const t = Date.now(); let dbOk = true, size = null;
  try { await db.query('SELECT 1'); } catch { dbOk = false; }
  const ms = Date.now() - t;
  try { size = (await db.query('SELECT pg_database_size(current_database())::float8 AS s'))[0].s; } catch {}
  res.json({ version: VERSION, commit: COMMIT, node: process.version, push: require('./push').status(), uptime_s: Math.round((Date.now() - STARTED) / 1000), db_ok: dbOk, db_ms: ms, db_size_mb: size == null ? null : Math.round(size / 1048576 * 10) / 10, db_free_limit_mb: 512, errors_since_start: errorCount, recent_errors: recentErrors.slice(-10).reverse() });
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));
app.use((err, req, res, next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.type === 'entity.parse.failed' ? 'بيانات غلط' : err.message, code: err.code });
  if (err.code === '23505') return res.status(409).json({ error: 'البيانات دي موجودة قبل كده' });
  if (['22003', '22P02', '23514', '22007', '22008', '2201W', '22023'].includes(err.code)) return res.status(400).json({ error: 'قيمة غير صحيحة' });
  log('error', 'server_error', { code: err.code || '', msg: err.message, at: String(err.stack || '').split('\n')[1] || '' });
  res.status(500).json({ error: 'حصل خطأ في السيرفر' });
});

async function renameLegacy() {
  // one-time wording change for databases created before the multi-tenant version: shops -> tenants, shop_id -> tenant_id.
  // It checks the catalog first, so running it on every boot is a no-op after the first time, and a fresh database skips it.
  const hasTable = async (n) => (await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1`, [n])).length > 0;
  if ((await hasTable('shops')) && !(await hasTable('tenants'))) await db.query('ALTER TABLE shops RENAME TO tenants');
  const tables = (await db.query(`SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='shop_id'`)).map((r) => r.table_name);
  for (const t of tables) if (/^[a-z_][a-z0-9_]*$/.test(t)) await db.query(`ALTER TABLE "${t}" RENAME COLUMN shop_id TO tenant_id`);
  if (tables.length) log('info', 'rename_legacy', { tables: tables.length });
}
async function migrate() {
  const stmts = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8').split(/;\s*\n/).filter((x) => x.trim());
  await db.tx(async (q) => {
    if (process.env.DATABASE_URL) await q('SELECT pg_advisory_xact_lock(727001)'); // two instances starting together never race
    for (const s of stmts) await q(s);
  });
  await db.query(`DELETE FROM idem_keys WHERE created_at < now() - interval '2 days'`);
}
async function start() {
  // A database that is not reachable yet (Neon waking up, network not ready) is retried instead of crashing at boot.
  for (let i = 1; ; i++) {
    try { await renameLegacy(); await migrate(); break; } catch (e) {
      if (i >= 10) throw e;
      log('error', 'boot_db_retry', { msg: e.message, attempt: i });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  require('./push').init(log);
  const port = process.env.PORT || 3000;
  const srv = app.listen(port, () => log('info', 'listening', { port, version: VERSION, commit: COMMIT }));
  srv.keepAliveTimeout = 65000;
  return srv;
}
if (require.main === module) {
  process.on('unhandledRejection', (e) => log('error', 'unhandledRejection', { msg: e && e.message }));
  start().then((srv) => process.on('SIGTERM', () => { log('info', 'shutdown'); srv.close(() => db.close().then(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); }))
    .catch((e) => { log('error', 'startup_failed', { msg: e.message }); process.exit(1); });
} else module.exports = { app, start };
