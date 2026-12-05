// Machines (Fawry/Aman/Masary), shortages & orders, repairs, products & sales.
module.exports = function mount(app, { db, auth, owner, h, bad, HttpError, num, str, DAY, TODAY, cents, audit }) {
  const S = (req) => req.user.tenant;
  const int = (v, name, min = 1) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > 1e6) throw bad(`قيمة غير صحيحة: ${name}`); return n; };

  // ---------- machines ----------
  app.get('/api/machines', auth, h(async (req, res) => {
    res.json(await db.query(`SELECT m.*, COALESCE(SUM(o.fee) FILTER (WHERE NOT o.voided AND ${DAY.replace(/created_at/g, 'o.created_at')} = ${TODAY}),0) AS fee_today,
      COUNT(o.id) FILTER (WHERE NOT o.voided AND o.kind='service' AND ${DAY.replace(/created_at/g, 'o.created_at')} = ${TODAY})::int AS ops_today
      FROM machines m LEFT JOIN machine_ops o ON o.machine_id=m.id WHERE m.tenant_id=$1 GROUP BY m.id ORDER BY m.id`, [S(req)]));
  }));
  app.post('/api/machines', auth, owner, h(async (req, res) => {
    const r = await db.query('INSERT INTO machines(tenant_id,name,provider,balance) VALUES($1,$2,$3,$4) RETURNING id',
      [S(req), str(req.body.name, 'الاسم', 60), str(req.body.provider, 'الشركة', 40), num(req.body.balance ?? 0, 'الرصيد', { allowZero: true })]);
    res.json(r[0]);
  }));
  app.put('/api/machines/:id', auth, owner, h(async (req, res) => {
    const b = req.body;
    const r = await db.query('UPDATE machines SET name=COALESCE($1,name), active=COALESCE($2,active) WHERE id=$3 AND tenant_id=$4 RETURNING id',
      [b.name ? str(b.name, 'الاسم', 60) : null, typeof b.active === 'boolean' ? b.active : null, +req.params.id, S(req)]);
    if (!r.length) throw new HttpError(404, 'الماكينة مش موجودة');
    res.json({ ok: true });
  }));
  app.post('/api/machine-ops', auth, h(async (req, res) => {
    const b = req.body;
    if (!['topup', 'service'].includes(b.kind)) throw bad('نوع غلط');
    const amount = num(b.amount, 'المبلغ'), fee = b.kind === 'service' ? num(b.fee ?? 0, 'العمولة', { allowZero: true }) : 0;
    const note = str(b.note, 'ملاحظة', 200, false);
    const out = await db.tx(async (q) => {
      const m = (await q('SELECT * FROM machines WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+b.machine_id, S(req)]))[0];
      if (!m || !m.active) throw bad('الماكينة غير متاحة');
      const md = b.kind === 'topup' ? amount : -amount;
      const cash = b.kind === 'topup' ? -amount : amount + fee;
      if (cents(m.balance) + cents(md) < 0) throw new HttpError(409, `رصيد الماكينة مش كفاية (${m.balance})`, 'balance');
      await q('UPDATE machines SET balance=balance+$1 WHERE id=$2', [md, m.id]);
      return (await q(`INSERT INTO machine_ops(tenant_id,machine_id,kind,amount,fee,cash_delta,machine_delta,note,user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [S(req), m.id, b.kind, amount, fee, cash, md, note, req.user.id]))[0];
    });
    res.json(out);
  }));
  app.get('/api/machine-ops', auth, h(async (req, res) => {
    res.json(await db.query(`SELECT o.id,o.kind,o.amount,o.fee,o.note,o.voided,o.created_at,m.name AS machine,u.name AS by FROM machine_ops o JOIN machines m ON m.id=o.machine_id
      LEFT JOIN users u ON u.id=o.user_id WHERE o.tenant_id=$1 ORDER BY o.id DESC LIMIT 40`, [S(req)]));
  }));
  app.post('/api/machine-ops/:id/void', auth, owner, h(async (req, res) => {
    await db.tx(async (q) => {
      const o = (await q('SELECT * FROM machine_ops WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, S(req)]))[0];
      if (!o) throw new HttpError(404, 'العملية مش موجودة');
      if (o.voided) throw bad('العملية ملغية قبل كده');
      const m = (await q('SELECT balance FROM machines WHERE id=$1 FOR UPDATE', [o.machine_id]))[0];
      if (cents(m.balance) - cents(o.machine_delta) < 0) throw new HttpError(409, `مينفعش تلغي: رصيد الماكينة (${m.balance}) مش هيكفي`, 'balance');
      await q('UPDATE machine_ops SET voided=true WHERE id=$1', [o.id]);
      await q('UPDATE machines SET balance=balance-$1 WHERE id=$2', [o.machine_delta, o.machine_id]);
    });
    audit(req, 'machine_op_void', { id: +req.params.id });
    res.json({ ok: true });
  }));

  // ---------- shortages & orders ----------
  app.get('/api/shortages', auth, h(async (req, res) => {
    res.json(await db.query(`SELECT id,item,qty,supplier,note,status,created_at FROM shortages WHERE tenant_id=$1 AND (status<>'received' OR updated_at > now() - interval '14 days')
      ORDER BY (status='received'), id DESC LIMIT 200`, [S(req)]));
  }));
  app.post('/api/shortages', auth, h(async (req, res) => {
    const r = await db.query('INSERT INTO shortages(tenant_id,item,qty,supplier,note,user_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [S(req), str(req.body.item, 'الصنف', 100), int(req.body.qty ?? 1, 'الكمية'), str(req.body.supplier, 'المورد', 80, false), str(req.body.note, 'ملاحظة', 200, false), req.user.id]);
    res.json(r[0]);
  }));
  app.put('/api/shortages/:id', auth, h(async (req, res) => {
    const b = req.body;
    if (b.status && !['needed', 'ordered', 'received'].includes(b.status)) throw bad('حالة غلط');
    const r = await db.query(`UPDATE shortages SET status=COALESCE($1,status), supplier=COALESCE($2,supplier), updated_at=now() WHERE id=$3 AND tenant_id=$4 RETURNING id`,
      [b.status || null, b.supplier ? str(b.supplier, 'المورد', 80) : null, +req.params.id, S(req)]);
    if (!r.length) throw new HttpError(404, 'مش موجود');
    res.json({ ok: true });
  }));
  app.delete('/api/shortages/:id', auth, h(async (req, res) => {
    const d = await db.query('DELETE FROM shortages WHERE id=$1 AND tenant_id=$2 RETURNING id', [+req.params.id, S(req)]);
    if (!d.length) throw new HttpError(404, 'مش موجود');
    res.json({ ok: true });
  }));

  // ---------- repairs ----------
  app.get('/api/repairs', auth, h(async (req, res) => {
    res.json(await db.query(`SELECT id,device,customer_name,phone,issue,price,cost,paid,status,created_at,delivered_at FROM repairs WHERE tenant_id=$1
      AND (status<>'delivered' OR delivered_at > now() - interval '30 days') ORDER BY (status='delivered'), id DESC LIMIT 200`, [S(req)]));
  }));
  app.post('/api/repairs', auth, h(async (req, res) => {
    const b = req.body, price = num(b.price ?? 0, 'السعر', { allowZero: true }), deposit = num(b.deposit ?? 0, 'العربون', { allowZero: true });
    if (deposit > price && price > 0) throw bad('العربون أكبر من السعر');
    const r = await db.query('INSERT INTO repairs(tenant_id,device,customer_name,phone,issue,price,paid,user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [S(req), str(b.device, 'الجهاز', 100), str(b.customer_name, 'اسم العميل', 80, false), str(b.phone, 'الموبايل', 20, false), str(b.issue, 'العطل', 200, false), price, deposit, req.user.id]);
    res.json(r[0]);
  }));
  app.put('/api/repairs/:id', auth, h(async (req, res) => {
    const b = req.body;
    await db.tx(async (q) => {
      const r = (await q('SELECT * FROM repairs WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, S(req)]))[0];
      if (!r) throw new HttpError(404, 'مش موجود');
      if (r.status === 'delivered') throw bad('الجهاز اتسلم قبل كده');
      const price = b.price != null ? num(b.price, 'السعر', { allowZero: true }) : r.price;
      const cost = b.cost != null ? num(b.cost, 'التكلفة', { allowZero: true }) : r.cost;
      if (cents(price) < cents(r.paid)) throw bad('السعر أقل من المبلغ المدفوع مقدما');
      const status = b.status || r.status;
      if (!['received', 'repairing', 'ready', 'delivered'].includes(status)) throw bad('حالة غلط');
      let paid = r.paid;
      if (status === 'delivered') { if (!(price > 0)) throw bad('حدد سعر الصيانة قبل التسليم'); paid = Math.max(paid, price); }
      await q(`UPDATE repairs SET status=$1, price=$2, cost=$3, paid=$4, delivered_at=CASE WHEN $1='delivered' THEN now() ELSE delivered_at END WHERE id=$5`, [status, price, cost, paid, r.id]);
    });
    res.json({ ok: true });
  }));

  // ---------- products & sales ----------
  app.get('/api/products', auth, h(async (req, res) => {
    res.json(await db.query('SELECT id,name,price,cost,stock,min_stock,active FROM products WHERE tenant_id=$1 AND active ORDER BY name', [S(req)]));
  }));
  app.post('/api/products', auth, owner, h(async (req, res) => {
    const b = req.body;
    const r = await db.query('INSERT INTO products(tenant_id,name,price,cost,stock,min_stock) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [S(req), str(b.name, 'الاسم', 100), num(b.price, 'السعر'), num(b.cost ?? 0, 'التكلفة', { allowZero: true }), int(b.stock ?? 0, 'المخزون', 0), int(b.min_stock ?? 0, 'حد الطلب', 0)]);
    res.json(r[0]);
  }));
  app.put('/api/products/:id', auth, owner, h(async (req, res) => {
    const b = req.body;
    const r = await db.query(`UPDATE products SET name=COALESCE($1,name), price=COALESCE($2,price), cost=COALESCE($3,cost), min_stock=COALESCE($4,min_stock), active=COALESCE($5,active) WHERE id=$6 AND tenant_id=$7 RETURNING id`,
      [b.name ? str(b.name, 'الاسم', 100) : null, b.price != null ? num(b.price, 'السعر') : null, b.cost != null ? num(b.cost, 'التكلفة', { allowZero: true }) : null,
        b.min_stock != null ? int(b.min_stock, 'حد الطلب', 0) : null, typeof b.active === 'boolean' ? b.active : null, +req.params.id, S(req)]);
    if (!r.length) throw new HttpError(404, 'المنتج مش موجود');
    audit(req, 'product_edit', { id: +req.params.id, price: b.price, cost: b.cost });
    res.json({ ok: true });
  }));
  app.post('/api/products/:id/restock', auth, h(async (req, res) => {
    const qty = int(req.body.qty, 'الكمية'), cost = num(req.body.unit_cost ?? 0, 'سعر الشراء', { allowZero: true }), paid = req.body.paid_cash === true;
    await db.tx(async (q) => {
      const p = (await q('SELECT * FROM products WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, S(req)]))[0];
      if (!p) throw new HttpError(404, 'المنتج مش موجود');
      const unit = cost > 0 ? cost : p.cost;
      await q('UPDATE products SET stock=stock+$1, cost=$2 WHERE id=$3', [qty, unit, p.id]);
      await q('INSERT INTO stock_in(tenant_id,product_id,qty,unit_cost,cash_delta,user_id) VALUES($1,$2,$3,$4,$5,$6)', [S(req), p.id, qty, unit, paid ? -(qty * unit) : 0, req.user.id]);
    });
    res.json({ ok: true });
  }));
  app.post('/api/sales', auth, h(async (req, res) => {
    const b = req.body, qty = int(b.qty ?? 1, 'الكمية'), credit = b.credit === true;
    const out = await db.tx(async (q) => {
      const p = (await q('SELECT * FROM products WHERE id=$1 AND tenant_id=$2 AND active FOR UPDATE', [+b.product_id, S(req)]))[0];
      if (!p) throw bad('المنتج غير متاح');
      if (p.stock < qty) throw new HttpError(409, `المخزون مش كفاية (${p.stock})`, 'stock');
      const unit = b.unit_price != null && b.unit_price !== '' ? num(b.unit_price, 'السعر') : p.price;
      if (unit !== p.price && req.user.role !== 'owner') throw new HttpError(403, 'تعديل السعر للمالك فقط');
      const total = Math.round(unit * qty * 100) / 100;
      let cid = null;
      if (credit) {
        cid = Number.isInteger(+b.customer_id) ? +b.customer_id : 0;
        if (!(await q('SELECT 1 FROM customers WHERE id=$1 AND tenant_id=$2', [cid, S(req)])).length) throw bad('اختار العميل للبيع الآجل');
        await q(`INSERT INTO debts(tenant_id,customer_id,kind,amount,note,user_id) VALUES($1,$2,'debt',$3,$4,$5)`, [S(req), cid, total, `بيع: ${p.name} × ${qty}`, req.user.id]);
      }
      await q('UPDATE products SET stock=stock-$1 WHERE id=$2', [qty, p.id]);
      return (await q(`INSERT INTO sales(tenant_id,product_id,qty,unit_price,unit_cost,total,customer_id,credit,cash_delta,user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,total`,
        [S(req), p.id, qty, unit, p.cost, total, cid, credit, credit ? 0 : total, req.user.id]))[0];
    });
    res.json(out);
  }));
  app.get('/api/sales', auth, h(async (req, res) => {
    res.json(await db.query(`SELECT s.id,s.qty,s.unit_price,s.total,s.credit,s.voided,s.created_at,p.name AS product,c.name AS customer FROM sales s JOIN products p ON p.id=s.product_id
      LEFT JOIN customers c ON c.id=s.customer_id WHERE s.tenant_id=$1 ORDER BY s.id DESC LIMIT 40`, [S(req)]));
  }));
  app.post('/api/sales/:id/void', auth, owner, h(async (req, res) => {
    await db.tx(async (q) => {
      const s = (await q('SELECT * FROM sales WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [+req.params.id, S(req)]))[0];
      if (!s) throw new HttpError(404, 'البيع مش موجود');
      if (s.voided) throw bad('ملغي قبل كده');
      await q('UPDATE sales SET voided=true WHERE id=$1', [s.id]);
      await q('UPDATE products SET stock=stock+$1 WHERE id=$2', [s.qty, s.product_id]);
      if (s.credit) await q(`INSERT INTO debts(tenant_id,customer_id,kind,amount,note,user_id) VALUES($1,$2,'payment',$3,'إلغاء بيع',$4)`, [S(req), s.customer_id, s.total, req.user.id]);
    });
    audit(req, 'sale_void', { id: +req.params.id });
    res.json({ ok: true });
  }));
};
