// Owner-only data export: full JSON backup and per-table CSV (Excel-friendly, formula-safe).
module.exports = function mount(app, { db, auth, owner, h, audit }) {
  const T = {
    transactions: ['SELECT t.id, t.created_at, t.type, w.name AS wallet, t.amount, t.commission, t.cash_delta, t.wallet_delta, t.customer_phone, t.note, t.voided, u.name AS by FROM transactions t JOIN wallets w ON w.id=t.wallet_id LEFT JOIN users u ON u.id=t.user_id WHERE t.tenant_id=$1 ORDER BY t.id'],
    machine_ops: ['SELECT o.id, o.created_at, m.name AS machine, o.kind, o.amount, o.fee, o.cash_delta, o.machine_delta, o.note, o.voided FROM machine_ops o JOIN machines m ON m.id=o.machine_id WHERE o.tenant_id=$1 ORDER BY o.id'],
    sales: ['SELECT s.id, s.created_at, p.name AS product, s.qty, s.unit_price, s.unit_cost, s.total, s.credit, s.voided FROM sales s JOIN products p ON p.id=s.product_id WHERE s.tenant_id=$1 ORDER BY s.id'],
    expenses: ['SELECT id, created_at, title, category, amount FROM expenses WHERE tenant_id=$1 ORDER BY id'],
    debts: ['SELECT d.id, d.created_at, c.name AS customer, d.kind, d.amount, d.note FROM debts d JOIN customers c ON c.id=d.customer_id WHERE d.tenant_id=$1 ORDER BY d.id'],
    repairs: ['SELECT id, created_at, device, customer_name, phone, issue, price, cost, paid, status, delivered_at FROM repairs WHERE tenant_id=$1 ORDER BY id'],
    wallets: ['SELECT w.id, w.name, w.provider, w.number, w.balance, w.daily_limit, w.monthly_limit, w.active, u.name AS staff FROM wallets w LEFT JOIN users u ON u.id=w.user_id WHERE w.tenant_id=$1 ORDER BY w.id'],
    products: ['SELECT id, name, price, cost, stock, min_stock, active FROM products WHERE tenant_id=$1 ORDER BY id'],
  };
  // Full backup = raw rows with original ids, so a restore can rebuild every link. Password hashes are never exported.
  const R = (t, cols) => [`SELECT ${cols} FROM ${t} WHERE tenant_id=$1 ORDER BY id`];
  const FULL = {
    shop: ['SELECT name, opening_cash FROM tenants WHERE id=$1'],
    users: ['SELECT id, name, username, role, active FROM users WHERE tenant_id=$1 ORDER BY id'],
    wallets: ['SELECT w.id, w.name, w.provider, w.number, w.balance, w.daily_limit, w.monthly_limit, w.active, u.name AS staff, w.created_at FROM wallets w LEFT JOIN users u ON u.id=w.user_id WHERE w.tenant_id=$1 ORDER BY w.id'],
    customers: R('customers', 'id,name,phone,created_at'),
    machines: R('machines', 'id,name,provider,balance,active,created_at'),
    products: R('products', 'id,name,price,cost,stock,min_stock,active,created_at'),
    transactions: R('transactions', 'id,wallet_id,type,amount,commission,cash_delta,wallet_delta,customer_phone,note,voided,created_at'),
    debts: R('debts', 'id,customer_id,kind,amount,note,created_at'),
    expenses: R('expenses', 'id,title,category,amount,created_at'),
    machine_ops: R('machine_ops', 'id,machine_id,kind,amount,fee,cash_delta,machine_delta,note,voided,created_at'),
    repairs: R('repairs', 'id,device,customer_name,phone,issue,price,cost,paid,status,created_at,delivered_at'),
    sales: R('sales', 'id,product_id,qty,unit_price,unit_cost,total,customer_id,credit,cash_delta,voided,created_at'),
    stock_in: R('stock_in', 'id,product_id,qty,unit_cost,cash_delta,created_at'),
    plans: R('plans', 'id,customer_id,item,total,down_payment,months,created_at'),
    plan_items: ['SELECT i.id, i.plan_id, i.due_date, i.amount, i.paid, i.paid_at FROM plan_items i JOIN plans p ON p.id=i.plan_id WHERE p.tenant_id=$1 ORDER BY i.id'],
    shortages: R('shortages', 'id,item,qty,supplier,note,status,created_at,updated_at'),
    audit_log: R('audit_log', 'id,user_id,action,detail,created_at'),
  };
  const cell = (v) => {
    if (v == null) return '';
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  app.get('/api/export/full.json', auth, owner, h(async (req, res) => {
    const out = { exported_at: new Date().toISOString(), app: 'cashdesk', version: 2 };
    for (const [k, [sql]] of Object.entries(FULL)) { const rows = await db.query(sql, [req.user.tenant]); out[k] = k === 'shop' ? rows[0] : rows; }
    audit(req, 'export_json', null);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="cashdesk-backup.json"' });
    res.send(JSON.stringify(out, null, 1));
  }));
  app.get('/api/export/:table.csv', auth, owner, h(async (req, res) => {
    const t = T[req.params.table];
    if (!t) return res.status(404).json({ error: 'غير موجود' });
    const rows = await db.query(t[0] + ' LIMIT 100000', [req.user.tenant]); // cap keeps memory bounded on the free 512MB instance
    const cols = rows.length ? Object.keys(rows[0]) : [];
    audit(req, 'export_csv', { table: req.params.table });
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${req.params.table}.csv"` });
    res.send('\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n'));
  }));
};
