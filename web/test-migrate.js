// The live database was created by the previous version (shops / shop_id). This proves the new build upgrades it in place:
// the rename runs, every row keeps its tenant, the old owner can still log in, and a second boot changes nothing.
// test-legacy-schema.sql is the schema the previous release shipped (git show release:schema.sql).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.PORT = 3926;
process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
delete process.env.SETUP_CODE;
const db = require('./db');
const bcrypt = require('bcryptjs');
const B = 'http://localhost:3926';
const post = async (p, body, t) => {
  const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || '') }, body: JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const get = async (p, t) => {
  const r = await fetch(B + p, { headers: { authorization: 'Bearer ' + (t || '') } });
  return { s: r.status, j: await r.json().catch(() => null) };
};

(async () => {
  // ---- a database exactly as the live one looks today ----
  const legacy = fs.readFileSync(path.join(__dirname, 'test-legacy-schema.sql'), 'utf8').split(/;\s*\n/).filter((x) => x.trim());
  for (const s of legacy) await db.query(s);
  await db.query(`INSERT INTO shops(name, opening_cash) VALUES('محل قديم', 1500)`);
  await db.query(`INSERT INTO users(shop_id,name,username,pass_hash,role) VALUES(1,'مالك قديم','old_owner',$1,'owner')`, [await bcrypt.hash('OldPass123!', 10)]);
  await db.query(`INSERT INTO wallets(shop_id,name,provider,number,balance) VALUES(1,'فودافون','فودافون كاش','0100',2500)`);
  await db.query(`INSERT INTO transactions(shop_id,wallet_id,type,amount,commission,cash_delta,wallet_delta,user_id) VALUES(1,1,'withdraw',100,5,105,-100,1)`);
  await db.query(`INSERT INTO customers(shop_id,name,phone) VALUES(1,'عميل قديم','01000000000')`);
  await db.query(`INSERT INTO debts(shop_id,customer_id,kind,amount) VALUES(1,1,'debt',300)`);
  await db.query(`INSERT INTO audit_log(shop_id,user_id,action) VALUES(1,1,'legacy_action')`);
  const before = (await db.query('SELECT count(*)::int AS n FROM transactions'))[0].n;

  // ---- boot the new build on it ----
  const { start } = require('./server.js');
  const srv = await start();

  const cols = await db.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND column_name IN ('shop_id','tenant_id') ORDER BY table_name`);
  assert.equal(cols.filter((c) => c.column_name === 'shop_id').length, 0, 'no shop_id column left anywhere');
  // 15 tables came from the old schema plus device_tokens, which this build creates already scoped to a tenant
  assert.equal(cols.filter((c) => c.column_name === 'tenant_id').length, 16, 'every table moved to tenant_id, got ' + cols.filter((c) => c.column_name === 'tenant_id').length);
  const t = (await db.query('SELECT * FROM tenants'))[0];
  assert.equal(t.name, 'محل قديم'); assert.equal(Number(t.opening_cash), 1500);
  assert.equal(t.status, 'active'); assert.equal(t.subscription_end, null, 'an old shop keeps working with no end date');
  assert.equal((await db.query('SELECT tenant_id FROM users WHERE username=$1', ['old_owner']))[0].tenant_id, t.id);
  assert.equal((await db.query('SELECT tenant_id FROM wallets'))[0].tenant_id, t.id);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM transactions'))[0].n, before, 'no transaction lost');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM debts'))[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM audit_log WHERE action=$1', ['legacy_action']))[0].n, 1);

  // the old owner logs in with the old password and sees the old data
  let r = await post('/api/login', { username: 'old_owner', password: 'OldPass123!' });
  assert.equal(r.s, 200, 'old owner logs in'); const tok = r.j.token;
  r = await get('/api/me', tok);
  assert.equal(r.j.shop.name, 'محل قديم');
  r = await get('/api/wallets', tok);
  assert.equal(r.j.length, 1); assert.equal(Number(r.j[0].balance), 2500);
  r = await get('/api/transactions', tok);
  assert.equal(r.j.length, 1); assert.equal(Number(r.j[0].amount), 100);
  r = await get('/api/report?range=month', tok);
  assert.equal(r.s, 200, 'report still works');
  r = await get('/api/dashboard', tok);
  assert.equal(r.s, 200, 'dashboard still works');
  r = await get('/api/export/full.json', tok);
  assert.equal(r.s, 200, 'backup export still works');

  // a token issued by the OLD version (claim name "shop") still opens the app
  const jwt = require('jsonwebtoken');
  const oldToken = jwt.sign({ id: 1, shop: t.id, role: 'owner', name: 'مالك قديم', pv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  r = await get('/api/wallets', oldToken);
  assert.equal(r.s, 200, 'a token signed before the rename still works');

  // ---- a second boot is a no-op ----
  const srv2 = await start();
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tenants'))[0].n, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND column_name='shop_id'`))[0].n, 0);
  srv2.close();

  // ---- and the super admin can now create a second tenant next to the old one ----
  r = await post('/api/admin/bootstrap', { username: 'root', password: 'AdminPass123!' });
  assert.equal(r.s, 200); const adm = r.j.token;
  r = await post('/api/admin/tenants', { name: 'محل جديد', owner_name: 'مالك جديد', owner_username: 'new_owner', months: 3 }, adm);
  assert.equal(r.s, 200);
  const list = (await get('/api/admin/tenants', adm)).j;
  assert.equal(list.length, 2, 'old tenant and new tenant side by side');
  const oldRow = list.find((x) => x.name === 'محل قديم');
  assert.equal(oldRow.owner_username, 'old_owner'); assert.equal(oldRow.subscription_end, null);
  // the old tenant is untouched by the new one and still works
  assert.equal((await get('/api/wallets', tok)).j.length, 1, 'old tenant still isolated and working');
  srv.close();
  console.log('test-migrate: legacy database upgraded, nothing lost, second boot a no-op');
})().catch((e) => { console.error('FAIL', e.stack); process.exit(1); });
