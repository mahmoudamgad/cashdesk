const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const db = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET required');
const TZ = 'Africa/Cairo';
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

class HttpError extends Error { constructor(s, m, code) { super(m); this.status = s; this.code = code; } }
const bad = (m, code) => new HttpError(400, m, code);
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
const hits = new Map();
const limiter = (req, res, next) => {
  const k = req.ip; const now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (arr.length >= 20) return res.status(429).json({ error: 'محاولات كتير، جرب بعد شوية' });
  arr.push(now); hits.set(k, arr); next();
};
const sign = (u) => jwt.sign({ id: u.id, shop: u.shop_id, role: u.role, name: u.name }, SECRET, { expiresIn: '12h' });
const auth = h(async (req, res, next) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  try { req.user = jwt.verify(t, SECRET); } catch { throw new HttpError(401, 'سجل دخول من جديد'); }
  const u = await db.query('SELECT active, role FROM users WHERE id=$1', [req.user.id]);
  if (!u.length || !u[0].active) throw new HttpError(401, 'الحساب موقوف');
  req.user.role = u[0].role;
  next();
});
const owner = (req, res, next) => (req.user.role === 'owner' ? next() : next(new HttpError(403, 'الصلاحية للمالك فقط')));

app.post('/api/signup', limiter, h(async (req, res) => {
  const shop = str(req.body.shop, 'اسم المحل'), name = str(req.body.name, 'الاسم');
  const username = str(req.body.username, 'اسم المستخدم', 40).toLowerCase();
  const pw = String(req.body.password || '');
  if (pw.length < 6) throw bad('كلمة السر 6 حروف على الأقل');
  if (!/^[a-z0-9_.]+$/.test(username)) throw bad('اسم المستخدم حروف إنجليزي وأرقام فقط');
  const hash = await bcrypt.hash(pw, 10);
  const u = await db.tx(async (q) => {
    if ((await q('SELECT 1 FROM users WHERE username=$1', [username])).length) throw bad('اسم المستخدم مستخدم قبل كده');
    const s = (await q('INSERT INTO shops(name) VALUES($1) RETURNING id', [shop]))[0];
    return (await q(`INSERT INTO users(shop_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'owner') RETURNING *`, [s.id, name, username, hash]))[0];
  });
  res.json({ token: sign(u), user: { name: u.name, role: u.role } });
}));
app.post('/api/login', limiter, h(async (req, res) => {
  const r = await db.query('SELECT * FROM users WHERE username=$1', [String(req.body.username || '').toLowerCase().trim()]);
  const u = r[0];
  const ok = u && u.active && (await bcrypt.compare(String(req.body.password || ''), u.pass_hash));
  if (!ok) throw new HttpError(401, 'بيانات الدخول غلط');
  res.json({ token: sign(u), user: { name: u.name, role: u.role } });
}));
app.get('/api/me', auth, h(async (req, res) => {
  const s = (await db.query('SELECT name, opening_cash FROM shops WHERE id=$1', [req.user.shop]))[0];
  res.json({ user: { name: req.user.name, role: req.user.role }, shop: s });
}));
app.put('/api/shop', auth, owner, h(async (req, res) => {
  await db.query('UPDATE shops SET name=$1, opening_cash=$2 WHERE id=$3',
    [str(req.body.name, 'اسم المحل'), num(req.body.opening_cash ?? 0, 'رصيد الدرج', { allowZero: true }), req.user.shop]);
  res.json({ ok: true });
}));

// ---------- staff ----------
app.get('/api/users', auth, owner, h(async (req, res) => {
  res.json(await db.query('SELECT id,name,username,role,active FROM users WHERE shop_id=$1 ORDER BY id', [req.user.shop]));
}));
app.post('/api/users', auth, owner, h(async (req, res) => {
  const username = str(req.body.username, 'اسم المستخدم', 40).toLowerCase();
  if (!/^[a-z0-9_.]+$/.test(username)) throw bad('اسم المستخدم حروف إنجليزي وأرقام فقط');
  const pw = String(req.body.password || ''); if (pw.length < 6) throw bad('كلمة السر 6 حروف على الأقل');
  if ((await db.query('SELECT 1 FROM users WHERE username=$1', [username])).length) throw bad('اسم المستخدم مستخدم قبل كده');
  await db.query(`INSERT INTO users(shop_id,name,username,pass_hash,role) VALUES($1,$2,$3,$4,'staff')`,
    [req.user.shop, str(req.body.name, 'الاسم'), username, await bcrypt.hash(pw, 10)]);
  res.json({ ok: true });
}));
app.put('/api/users/:id', auth, owner, h(async (req, res) => {
  const id = +req.params.id;
  if (id === req.user.id) throw bad('مينفعش توقف نفسك');
  if (req.body.password) {
    if (String(req.body.password).length < 6) throw bad('كلمة السر 6 حروف على الأقل');
    await db.query('UPDATE users SET pass_hash=$1 WHERE id=$2 AND shop_id=$3', [await bcrypt.hash(String(req.body.password), 10), id, req.user.shop]);
  }
  if (typeof req.body.active === 'boolean') await db.query('UPDATE users SET active=$1 WHERE id=$2 AND shop_id=$3', [req.body.active, id, req.user.shop]);
  res.json({ ok: true });
}));

// ---------- wallets ----------
const walletUsage = `
  SELECT w.id, w.name, w.provider, w.number, w.balance, w.daily_limit, w.monthly_limit, w.active,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type='withdraw' AND ${DAY.replace(/created_at/g, 't.created_at')} = ${TODAY}),0) AS in_day,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type<>'withdraw' AND ${DAY.replace(/created_at/g, 't.created_at')} = ${TODAY}),0) AS out_day,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type='withdraw' AND ${MONTH.replace(/created_at/g, 't.created_at')}),0) AS in_month,
    COALESCE(SUM(t.amount) FILTER (WHERE t.type<>'withdraw' AND ${MONTH.replace(/created_at/g, 't.created_at')}),0) AS out_month
  FROM wallets w LEFT JOIN transactions t ON t.wallet_id=w.id AND NOT t.voided
  WHERE w.shop_id=$1 GROUP BY w.id ORDER BY w.active DESC, w.id`;
app.get('/api/wallets', auth, h(async (req, res) => res.json(await db.query(walletUsage, [req.user.shop]))));
app.post('/api/wallets', auth, owner, h(async (req, res) => {
  const b = req.body;
  const r = await db.query(
    'INSERT INTO wallets(shop_id,name,provider,number,balance,daily_limit,monthly_limit) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [req.user.shop, str(b.name, 'اسم المحفظة', 60), str(b.provider, 'الشركة', 40), str(b.number, 'الرقم', 30, false),
      num(b.balance ?? 0, 'الرصيد', { allowZero: true }), num(b.daily_limit ?? 60000, 'الحد اليومي'), num(b.monthly_limit ?? 200000, 'الحد الشهري')]);
  res.json(r[0]);
}));
app.put('/api/wallets/:id', auth, owner, h(async (req, res) => {
  const b = req.body;
  const r = await db.query(
    'UPDATE wallets SET name=$1, number=$2, daily_limit=$3, monthly_limit=$4, active=$5 WHERE id=$6 AND shop_id=$7 RETURNING id',
    [str(b.name, 'اسم المحفظة', 60), str(b.number, 'الرقم', 30, false), num(b.daily_limit, 'الحد اليومي'), num(b.monthly_limit, 'الحد الشهري'),
      b.active !== false, +req.params.id, req.user.shop]);
  if (!r.length) throw new HttpError(404, 'المحفظة مش موجودة');
  res.json({ ok: true });
}));
app.post('/api/wallets/:id/adjust', auth, owner, h(async (req, res) => {
  // owner corrects a wallet balance to the real figure (stock-take); logged as a note-less correction on the wallet only
  const bal = num(req.body.balance, 'الرصيد', { allowZero: true });
  const r = await db.query('UPDATE wallets SET balance=$1 WHERE id=$2 AND shop_id=$3 RETURNING id', [bal, +req.params.id, req.user.shop]);
  if (!r.length) throw new HttpError(404, 'المحفظة مش موجودة');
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
    const w = (await q('SELECT * FROM wallets WHERE id=$1 AND shop_id=$2 FOR UPDATE', [+b.wallet_id, req.user.shop]))[0];
    if (!w || !w.active) throw bad('المحفظة غير متاحة');
    const dir = b.type === 'withdraw' ? "t.type='withdraw'" : "t.type<>'withdraw'";
    const u = (await q(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE ${DAY} = ${TODAY}),0) AS d,
        COALESCE(SUM(amount) FILTER (WHERE ${MONTH}),0) AS m
      FROM transactions t WHERE t.wallet_id=$1 AND NOT t.voided AND ${dir}`, [w.id]))[0];
    if (!force) {
      if (u.d + amount > w.daily_limit) throw new HttpError(409, `العملية هتعدي الحد اليومي (${w.daily_limit - u.d} متبقي)`, 'limit');
      if (u.m + amount > w.monthly_limit) throw new HttpError(409, `العملية هتعدي الحد الشهري (${w.monthly_limit - u.m} متبقي)`, 'limit');
    }
    const walletDelta = b.type === 'withdraw' ? amount : -amount;
    const cashDelta = b.type === 'withdraw' ? -(amount - commission) : amount + commission;
    if (b.type === 'withdraw' && commission > amount) throw bad('العمولة أكبر من المبلغ');
    if (!force && w.balance + walletDelta < 0) throw new HttpError(409, `رصيد المحفظة مش كفاية (${w.balance})`, 'balance');
    await q('UPDATE wallets SET balance=balance+$1 WHERE id=$2', [walletDelta, w.id]);
    return (await q(`INSERT INTO transactions(shop_id,wallet_id,type,amount,commission,cash_delta,wallet_delta,customer_phone,note,user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [req.user.shop, w.id, b.type, amount, commission, cashDelta, walletDelta, phone, note, req.user.id]))[0];
  });
  res.json(out);
}));
app.get('/api/transactions', auth, h(async (req, res) => {
  const lim = Math.min(+req.query.limit || 50, 200);
  const params = [req.user.shop, lim]; let where = '';
  if (req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) { params.push(req.query.date); where = ` AND ${DAY.replace(/created_at/g, 't.created_at')} = $3`; }
  res.json(await db.query(`SELECT t.id, t.type, t.amount, t.commission, t.customer_phone, t.note, t.voided, t.created_at,
      w.name AS wallet, u.name AS by FROM transactions t JOIN wallets w ON w.id=t.wallet_id LEFT JOIN users u ON u.id=t.user_id
      WHERE t.shop_id=$1${where} ORDER BY t.id DESC LIMIT $2`, params));
}));
app.post('/api/transactions/:id/void', auth, owner, h(async (req, res) => {
  await db.tx(async (q) => {
    const t = (await q('SELECT * FROM transactions WHERE id=$1 AND shop_id=$2 FOR UPDATE', [+req.params.id, req.user.shop]))[0];
    if (!t) throw new HttpError(404, 'العملية مش موجودة');
    if (t.voided) throw bad('العملية ملغية قبل كده');
    await q('UPDATE transactions SET voided=true WHERE id=$1', [t.id]);
    await q('UPDATE wallets SET balance=balance-$1 WHERE id=$2', [t.wallet_delta, t.wallet_id]);
  });
  res.json({ ok: true });
}));

// ---------- customers & debts ----------
app.get('/api/customers', auth, h(async (req, res) => {
  res.json(await db.query(`SELECT c.id, c.name, c.phone,
    COALESCE(SUM(CASE d.kind WHEN 'debt' THEN d.amount ELSE -d.amount END),0) AS balance
    FROM customers c LEFT JOIN debts d ON d.customer_id=c.id WHERE c.shop_id=$1 GROUP BY c.id ORDER BY balance DESC, c.name`, [req.user.shop]));
}));
app.post('/api/customers', auth, h(async (req, res) => {
  const r = await db.query('INSERT INTO customers(shop_id,name,phone) VALUES($1,$2,$3) RETURNING id', [req.user.shop, str(req.body.name, 'اسم العميل', 80), str(req.body.phone, 'الموبايل', 20, false)]);
  res.json(r[0]);
}));
app.get('/api/customers/:id/debts', auth, h(async (req, res) => {
  const c = (await db.query('SELECT id,name,phone FROM customers WHERE id=$1 AND shop_id=$2', [+req.params.id, req.user.shop]))[0];
  if (!c) throw new HttpError(404, 'العميل مش موجود');
  c.entries = await db.query('SELECT id,kind,amount,note,created_at FROM debts WHERE customer_id=$1 ORDER BY id DESC LIMIT 200', [c.id]);
  res.json(c);
}));
app.post('/api/customers/:id/debts', auth, h(async (req, res) => {
  if (!['debt', 'payment'].includes(req.body.kind)) throw bad('نوع غلط');
  const amount = num(req.body.amount, 'المبلغ');
  await db.tx(async (q) => {
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND shop_id=$2', [+req.params.id, req.user.shop])).length) throw new HttpError(404, 'العميل مش موجود');
    if (req.body.kind === 'payment') {
      const b = (await q(`SELECT COALESCE(SUM(CASE kind WHEN 'debt' THEN amount ELSE -amount END),0) AS b FROM debts WHERE customer_id=$1`, [+req.params.id]))[0].b;
      if (amount > b) throw bad(`السداد أكبر من المديونية (${b})`);
    }
    await q('INSERT INTO debts(shop_id,customer_id,kind,amount,note,user_id) VALUES($1,$2,$3,$4,$5,$6)',
      [req.user.shop, +req.params.id, req.body.kind, amount, str(req.body.note, 'ملاحظة', 200, false), req.user.id]);
  });
  res.json({ ok: true });
}));

// ---------- expenses ----------
app.get('/api/expenses', auth, owner, h(async (req, res) => {
  res.json(await db.query('SELECT id,title,category,amount,created_at FROM expenses WHERE shop_id=$1 ORDER BY id DESC LIMIT 100', [req.user.shop]));
}));
app.post('/api/expenses', auth, h(async (req, res) => {
  await db.query('INSERT INTO expenses(shop_id,title,category,amount,user_id) VALUES($1,$2,$3,$4,$5)',
    [req.user.shop, str(req.body.title, 'البند', 100), str(req.body.category, 'التصنيف', 40, false), num(req.body.amount, 'المبلغ'), req.user.id]);
  res.json({ ok: true });
}));
app.delete('/api/expenses/:id', auth, owner, h(async (req, res) => {
  await db.query('DELETE FROM expenses WHERE id=$1 AND shop_id=$2', [+req.params.id, req.user.shop]); res.json({ ok: true });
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
    if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND shop_id=$2', [+b.customer_id, req.user.shop])).length) throw bad('اختار عميل');
    const p = (await q('INSERT INTO plans(shop_id,customer_id,item,total,down_payment,months) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [req.user.shop, +b.customer_id, str(b.item, 'الصنف', 120), total, down, months]))[0];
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
    WHERE p.shop_id=$1 GROUP BY p.id, c.name, c.phone ORDER BY (COALESCE(SUM(i.amount-i.paid),0)=0), overdue DESC, p.id DESC`, [req.user.shop]));
}));
app.get('/api/plans/:id', auth, h(async (req, res) => {
  const p = (await db.query(`SELECT p.*, c.name AS customer FROM plans p JOIN customers c ON c.id=p.customer_id WHERE p.id=$1 AND p.shop_id=$2`, [+req.params.id, req.user.shop]))[0];
  if (!p) throw new HttpError(404, 'الخطة مش موجودة');
  p.items = await db.query(`SELECT id, to_char(due_date,'YYYY-MM-DD') AS due_date, amount, paid FROM plan_items WHERE plan_id=$1 ORDER BY due_date, id`, [p.id]);
  res.json(p);
}));
app.post('/api/plans/:id/pay', auth, h(async (req, res) => {
  let left = Math.round(num(req.body.amount, 'المبلغ') * 100);
  await db.tx(async (q) => {
    if (!(await q('SELECT 1 FROM plans WHERE id=$1 AND shop_id=$2', [+req.params.id, req.user.shop])).length) throw new HttpError(404, 'الخطة مش موجودة');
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
  const s = req.user.shop;
  const [t] = await db.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0) AS volume, COALESCE(SUM(commission),0) AS commission
    FROM transactions WHERE shop_id=$1 AND NOT voided AND ${DAY} = ${TODAY}`, [s]);
  const [wb] = await db.query('SELECT COALESCE(SUM(balance) FILTER (WHERE active),0) AS total FROM wallets WHERE shop_id=$1', [s]);
  const [cash] = await db.query(`SELECT (SELECT opening_cash FROM shops WHERE id=$1)
    + COALESCE((SELECT SUM(cash_delta) FROM transactions WHERE shop_id=$1 AND NOT voided),0)
    - COALESCE((SELECT SUM(amount) FROM expenses WHERE shop_id=$1),0)
    + COALESCE((SELECT SUM(cash_delta) FROM machine_ops WHERE shop_id=$1 AND NOT voided),0)
    + COALESCE((SELECT SUM(cash_delta) FROM sales WHERE shop_id=$1 AND NOT voided),0)
    + COALESCE((SELECT SUM(cash_delta) FROM stock_in WHERE shop_id=$1),0)
    + COALESCE((SELECT COALESCE(SUM(paid),0) - COALESCE(SUM(cost) FILTER (WHERE status='delivered'),0) FROM repairs WHERE shop_id=$1),0) AS cash`, [s]);
  const [d] = await db.query(`SELECT COALESCE(SUM(CASE kind WHEN 'debt' THEN amount ELSE -amount END),0) AS owed FROM debts WHERE shop_id=$1`, [s]);
  const [p] = await db.query(`SELECT COALESCE(SUM(i.amount-i.paid) FILTER (WHERE i.due_date < ${TODAY}),0) AS overdue,
    COALESCE(SUM(i.amount-i.paid),0) AS remaining FROM plan_items i JOIN plans p ON p.id=i.plan_id WHERE p.shop_id=$1`, [s]);
  const [x] = await db.query(`SELECT
    (SELECT COALESCE(SUM(balance) FILTER (WHERE active),0) FROM machines WHERE shop_id=$1) AS machines_total,
    (SELECT COUNT(*)::int FROM shortages WHERE shop_id=$1 AND status<>'received') AS shortages_open,
    (SELECT COUNT(*)::int FROM repairs WHERE shop_id=$1 AND status<>'delivered') AS repairs_open,
    (SELECT COUNT(*)::int FROM repairs WHERE shop_id=$1 AND status='ready') AS repairs_ready,
    (SELECT COUNT(*)::int FROM products WHERE shop_id=$1 AND active AND stock<=min_stock AND min_stock>0) AS low_stock`, [s]);
  res.json({ extra: x, today: t, wallets_total: wb.total, cash: req.user.role === 'owner' ? cash.cash : null, debts_owed: d.owed, installments: p });
}));
app.get('/api/report', auth, owner, h(async (req, res) => {
  const s = req.user.shop;
  const range = req.query.range === 'month' ? 'month' : 'day';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : null;
  const dayCond = date ? `${DAY} = $2::date` : `${DAY} = ${TODAY}`;
  const cond = range === 'month' ? MONTH : dayCond;
  const params = date && range === 'day' ? [s, date] : [s];
  const byType = await db.query(`SELECT type, COUNT(*)::int AS n, COALESCE(SUM(amount),0) AS volume, COALESCE(SUM(commission),0) AS commission
    FROM transactions WHERE shop_id=$1 AND NOT voided AND ${cond} GROUP BY type ORDER BY type`, params);
  const [ex] = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE shop_id=$1 AND ${cond}`, params);
  const byWallet = await db.query(`SELECT w.name, COUNT(t.id)::int AS n, COALESCE(SUM(t.commission),0) AS commission
    FROM transactions t JOIN wallets w ON w.id=t.wallet_id WHERE t.shop_id=$1 AND NOT t.voided AND ${cond.replace(/created_at/g, 't.created_at')} GROUP BY w.name ORDER BY commission DESC`, params);
  const walletCommission = byType.reduce((a, r) => a + r.commission, 0);
  const [mc] = await db.query(`SELECT COALESCE(SUM(fee),0) AS v, COUNT(*)::int AS n FROM machine_ops WHERE shop_id=$1 AND NOT voided AND kind='service' AND ${cond}`, params);
  const [sp] = await db.query(`SELECT COALESCE(SUM((unit_price-unit_cost)*qty),0) AS v, COALESCE(SUM(total),0) AS revenue FROM sales WHERE shop_id=$1 AND NOT voided AND ${cond}`, params);
  const rc = cond.replace(/created_at/g, 'delivered_at');
  const [rp] = await db.query(`SELECT COALESCE(SUM(price-cost),0) AS v, COUNT(*)::int AS n FROM repairs WHERE shop_id=$1 AND status='delivered' AND ${rc}`, params);
  const R = (n) => Math.round(n * 100) / 100;
  const commission = R(walletCommission + mc.v);
  const profit = R(walletCommission + mc.v + sp.v + rp.v - ex.total);
  res.json({ range, by_type: byType, by_wallet: byWallet, commission, wallet_commission: R(walletCommission), machine_fees: mc.v, machine_ops: mc.n, sales_profit: R(sp.v), sales_revenue: sp.revenue, repairs_profit: R(rp.v), repairs_n: rp.n, expenses: ex.total, profit });
}));

require('./extra')(app, { db, auth, owner, h, bad, HttpError, num, str, DAY, TODAY });
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));
app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message, code: err.code });
  console.error(err);
  res.status(500).json({ error: 'حصل خطأ في السيرفر' });
});

async function start() {
  for (const stmt of fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8').split(/;\s*\n/).filter((x) => x.trim())) await db.query(stmt);
  const port = process.env.PORT || 3000;
  return app.listen(port, () => console.log('cashdesk on', port));
}
if (require.main === module) start(); else module.exports = { app, start };
