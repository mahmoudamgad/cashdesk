// Owner-only restore from a full JSON backup (version 2). Validated, one transaction, ids remapped.
// Goes into the owner's own shop. If the shop already has data, ?confirm=REPLACE is required and the old data is deleted first.
// Staff accounts and the audit log are NOT restored (hashes are never exported): recreate staff by hand.
const NUM = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12;
const INT = (v) => Number.isInteger(v) && Math.abs(v) < 2147483647;
const TXT = (max) => (v) => v == null || (typeof v === 'string' && v.length <= max);
const TXT1 = (max) => (v) => typeof v === 'string' && v.length > 0 && v.length <= max;
const BOOL = (v) => typeof v === 'boolean';
const TS = (v) => v == null || (typeof v === 'string' && v.length < 40 && !Number.isNaN(Date.parse(v)));
const TS1 = (v) => typeof v === 'string' && v.length < 40 && !Number.isNaN(Date.parse(v));
const DATE = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v));
const IN = (...xs) => (v) => xs.includes(v);
// table -> { cols: {name: validator}, fk: {col: table}, nullFk: [cols that may be null] }
const SPEC = {
  wallets: { cols: { name: TXT1(60), provider: TXT1(40), number: TXT(30), balance: NUM, daily_limit: NUM, monthly_limit: NUM, active: BOOL, created_at: TS1 } },
  customers: { cols: { name: TXT1(80), phone: TXT(20), created_at: TS1 } },
  machines: { cols: { name: TXT1(60), provider: TXT1(40), balance: NUM, active: BOOL, created_at: TS1 } },
  products: { cols: { name: TXT1(120), price: NUM, cost: NUM, stock: INT, min_stock: INT, active: BOOL, created_at: TS1 } },
  transactions: { cols: { type: IN('withdraw', 'deposit', 'transfer'), amount: NUM, commission: NUM, cash_delta: NUM, wallet_delta: NUM, customer_phone: TXT(20), note: TXT(200), voided: BOOL, created_at: TS1 }, fk: { wallet_id: 'wallets' }, user: true },
  debts: { cols: { kind: IN('debt', 'payment'), amount: NUM, note: TXT(200), created_at: TS1 }, fk: { customer_id: 'customers' }, user: true },
  expenses: { cols: { title: TXT1(100), category: TXT(40), amount: NUM, created_at: TS1 }, user: true },
  machine_ops: { cols: { kind: IN('topup', 'service'), amount: NUM, fee: NUM, cash_delta: NUM, machine_delta: NUM, note: TXT(200), voided: BOOL, created_at: TS1 }, fk: { machine_id: 'machines' }, user: true },
  repairs: { cols: { device: TXT1(120), customer_name: TXT(80), phone: TXT(20), issue: TXT(300), price: NUM, cost: NUM, paid: NUM, status: IN('received', 'repairing', 'ready', 'delivered'), created_at: TS1, delivered_at: TS }, user: true },
  sales: { cols: { qty: INT, unit_price: NUM, unit_cost: NUM, total: NUM, credit: BOOL, cash_delta: NUM, voided: BOOL, created_at: TS1 }, fk: { product_id: 'products', customer_id: 'customers' }, nullFk: ['customer_id'], user: true },
  stock_in: { cols: { qty: INT, unit_cost: NUM, cash_delta: NUM, created_at: TS1 }, fk: { product_id: 'products' }, user: true },
  plans: { cols: { item: TXT1(120), total: NUM, down_payment: NUM, months: INT, created_at: TS1 }, fk: { customer_id: 'customers' } },
  plan_items: { cols: { due_date: DATE, amount: NUM, paid: NUM, paid_at: TS }, fk: { plan_id: 'plans' }, noShop: true },
  shortages: { cols: { item: TXT1(120), qty: INT, supplier: TXT(80), note: TXT(300), status: IN('needed', 'ordered', 'received'), created_at: TS1, updated_at: TS1 }, user: true },
};
const ORDER = Object.keys(SPEC);
const WIPE = ['plan_items', 'plans', 'sales', 'stock_in', 'products', 'machine_ops', 'machines', 'repairs', 'shortages', 'debts', 'customers', 'expenses', 'transactions', 'wallets'];
const MAXROWS = 50000;

function validate(b) {
  const errs = [];
  const err = (m) => { if (errs.length < 8) errs.push(m); };
  if (!b || typeof b !== 'object' || b.app !== 'cashdesk') return ['الملف مش نسخة احتياطية من دفتر الكاش'];
  if (b.version !== 2) return ['إصدار النسخة غير مدعوم (لازم نسخة تم تنزيلها من التحديث الحالي)'];
  if (!b.shop || !TXT1(120)(b.shop.name) || !NUM(b.shop.opening_cash)) err('بيانات المحل غلط');
  const ids = {};
  for (const t of ORDER) {
    const rows = b[t] === undefined ? [] : b[t];
    if (!Array.isArray(rows)) { err(`${t}: مش قائمة`); continue; }
    if (rows.length > MAXROWS) { err(`${t}: عدد الصفوف كبير`); continue; }
    ids[t] = new Set();
    rows.forEach((r, i) => {
      if (!r || typeof r !== 'object' || !INT(r.id) || r.id <= 0) return err(`${t}[${i}]: id غلط`);
      if (ids[t].has(r.id)) return err(`${t}[${i}]: id مكرر`);
      ids[t].add(r.id);
      for (const [c, f] of Object.entries(SPEC[t].cols)) if (!f(r[c])) err(`${t}[${i}].${c}: قيمة غلط`);
      for (const [c, ft] of Object.entries(SPEC[t].fk || {})) {
        if (r[c] == null && (SPEC[t].nullFk || []).includes(c)) continue;
        if (!ids[ft] || !ids[ft].has(r[c])) err(`${t}[${i}].${c}: مرجع مفقود`);
      }
    });
  }
  return errs;
}

module.exports = function mount(app, { db, auth, owner, h, audit, bad, HttpError, hit, tooMany }) {
  app.post('/api/restore', auth, owner, h(async (req, res) => {
    const b = req.body;
    const errs = validate(b);
    if (errs.length) throw bad('النسخة فيها مشاكل: ' + errs.join(' | '));
    if (!hit('restore:' + req.user.id, 12, 3600e3)) return tooMany(res);
    const confirm = req.query.confirm === 'REPLACE';
    const counts = {};
    await db.tx(async (q) => {
      await q('SELECT pg_advisory_xact_lock(727003)');
      const shop = req.user.tenant;
      let has = false;
      for (const t of ['wallets', 'transactions', 'customers', 'machines', 'products', 'expenses', 'repairs', 'shortages']) {
        if ((await q(`SELECT 1 FROM ${t} WHERE tenant_id=$1 LIMIT 1`, [shop])).length) { has = true; break; }
      }
      if (has && !confirm) throw new HttpError(409, 'المحل فيه بيانات. الاستعادة هتمسحها وتحط النسخة مكانها. أكد الاستعادة لو متأكد', 'confirm');
      if (has) {
        for (const t of WIPE) {
          if (t === 'plan_items') await q('DELETE FROM plan_items WHERE plan_id IN (SELECT id FROM plans WHERE tenant_id=$1)', [shop]);
          else await q(`DELETE FROM ${t} WHERE tenant_id=$1`, [shop]);
        }
      }
      await q('UPDATE tenants SET name=$1, opening_cash=$2 WHERE id=$3', [b.shop.name, b.shop.opening_cash, shop]);
      const map = {};
      for (const t of ORDER) {
        const spec = SPEC[t]; map[t] = new Map(); counts[t] = 0;
        const rows = b[t] || [];
        const names = [...Object.keys(spec.cols), ...Object.keys(spec.fk || {})];
        if (!spec.noShop) names.push('tenant_id');
        if (spec.user) names.push('user_id');
        for (let i = 0; i < rows.length; i += 400) {
          const chunk = rows.slice(i, i + 400), vals = [], tuples = [];
          for (const r of chunk) {
            const v = Object.keys(spec.cols).map((c) => r[c] ?? null);
            for (const c of Object.keys(spec.fk || {})) v.push(r[c] == null ? null : map[spec.fk[c]].get(r[c]));
            if (!spec.noShop) v.push(shop);
            if (spec.user) v.push(req.user.id);
            tuples.push('(' + v.map((x) => { vals.push(x); return '$' + vals.length; }).join(',') + ')');
          }
          const ins = await q(`INSERT INTO ${t}(${names.join(',')}) VALUES ${tuples.join(',')} RETURNING id`, vals);
          // RETURNING keeps VALUES order for a plain multi-row INSERT, so ids pair up with the backup rows
          chunk.forEach((r, j) => map[t].set(r.id, ins[j].id)); counts[t] += chunk.length;
        }
      }
    });
    audit(req, 'restore', { replaced: confirm, rows: Object.values(counts).reduce((a, n) => a + n, 0) });
    res.json({ ok: true, counts });
  }));
};
module.exports.validate = validate;
