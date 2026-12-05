// Setup gate, restore round trip, status/health. Run with SETUP_CODE set.
const assert = require('assert');
process.env.PORT = 3937; process.env.SETUP_CODE = 'test-setup-code-123';
const { start } = require('./server.js');
const { mkOwner } = require('./testutil');
const B = 'http://localhost:3937';
const call = async (m, p, body, t, extra = {}) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || ''), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
  return { s: r.status, j };
};
const U = Date.now().toString(36);
(async () => {
  const srv = await start();
  let r = await call('GET', '/api/setup-status'); assert.deepEqual([r.j.open, r.j.needs_code], [true, true]);
  const body = { shop: 'محل', name: 'م', username: 'own' + U, password: 'Strong#Pass1' };
  r = await call('POST', '/api/signup', body); assert.equal(r.s, 403); // no code
  r = await call('POST', '/api/signup', { ...body, setup_code: 'wrong' }); assert.equal(r.s, 403);
  r = await call('POST', '/api/signup', { ...body, setup_code: 'test-setup-code-123' }); assert.equal(r.s, 200); const T = r.j.token;
  r = await call('GET', '/api/setup-status'); assert.equal(r.j.open, false);
  r = await call('POST', '/api/signup', { ...body, username: 'other' + U, setup_code: 'test-setup-code-123' }); assert.equal(r.s, 403); // closed even with the code
  // parallel signups on an empty server: only one wins is covered by the advisory lock + users check (single owner above)
  // healthz does not touch db, readyz does, status is owner only
  r = await call('GET', '/healthz'); assert.equal(r.s, 200); assert(r.j.version);
  r = await call('GET', '/readyz'); assert.equal(r.j.db, true);
  r = await call('GET', '/api/status'); assert.equal(r.s, 401);
  r = await call('GET', '/api/status', undefined, T); assert.equal(r.s, 200); assert.equal(r.j.db_ok, true); assert(r.j.version);
  assert(!JSON.stringify(r.j).includes('postgres'));
  // staff cannot see status/restore
  r = await call('POST', '/api/users', { name: 'ع', username: 'st' + U, password: 'Staff#Pass1' }, T); assert.equal(r.s, 200);
  const S = (await call('POST', '/api/login', { username: 'st' + U, password: 'Staff#Pass1' })).j.token;
  assert.equal((await call('GET', '/api/status', undefined, S)).s, 403);
  assert.equal((await call('POST', '/api/restore', {}, S)).s, 403);

  // build data in shop A
  const mk = async (p, b) => { const x = await call('POST', p, b, T); assert.equal(x.s, 200, p + JSON.stringify(x.j)); return x.j; };
  await call('PUT', '/api/shop', { name: 'محل النور', opening_cash: 1000.5 }, T);
  const w1 = (await mk('/api/wallets', { name: 'فودافون', provider: 'vodafone', number: '010', balance: 5000, daily_limit: 60000, monthly_limit: 200000 })).id;
  const w2 = (await mk('/api/wallets', { name: 'أورنج', provider: 'orange', balance: 800.25 })).id;
  await mk('/api/transactions', { type: 'withdraw', wallet_id: w1, amount: 700, commission: 7.5 });
  await mk('/api/transactions', { type: 'deposit', wallet_id: w1, amount: 300.1, commission: 3 });
  const t3 = await mk('/api/transactions', { type: 'withdraw', wallet_id: w2, amount: 50, commission: 1 });
  await call('POST', `/api/transactions/${t3.id}/void`, {}, T);
  const c = (await mk('/api/customers', { name: 'أحمد', phone: '01012345678' })).id;
  await mk(`/api/customers/${c}/debts`, { kind: 'debt', amount: 500 }); await mk(`/api/customers/${c}/debts`, { kind: 'payment', amount: 120.5 });
  await mk('/api/expenses', { title: 'كهربا', amount: 99.99 });
  await mk('/api/plans', { customer_id: c, item: 'موبايل', total: 3000, down_payment: 500, months: 3, first_due: '2026-12-01' });
  const m = (await mk('/api/machines', { name: 'فوري', provider: 'fawry', balance: 1000 })).id;
  await mk('/api/machine-ops', { machine_id: m, kind: 'service', amount: 100, fee: 5 });
  const pr = (await mk('/api/products', { name: 'شاحن', price: 150, cost: 100, stock: 10, min_stock: 2 })).id;
  await mk('/api/sales', { product_id: pr, qty: 2, customer_id: c, credit: true });
  await mk('/api/repairs', { device: 'آيفون', customer_name: 'س', price: 800, cost: 300, paid: 200 });
  await mk('/api/shortages', { item: 'سماعة', qty: 3 });
  const dash = (await call('GET', '/api/dashboard', undefined, T)).j;
  const wal = (await call('GET', '/api/wallets', undefined, T)).j;
  const rep = (await call('GET', '/api/report?range=month', undefined, T)).j;

  r = await call('GET', '/api/export/full.json', undefined, T); assert.equal(r.s, 200);
  const backup = r.j; assert.equal(backup.version, 2); assert(!JSON.stringify(backup).includes('pass_hash'));

  // restore into a NEW empty shop (second owner created directly)
  await mkOwner('فاضي', 'ب', 'emp' + U, 'Empty#Pass1');
  const E = (await call('POST', '/api/login', { username: 'emp' + U, password: 'Empty#Pass1' })).j.token;
  r = await call('POST', '/api/restore', { app: 'cashdesk', version: 1 }, E); assert.equal(r.s, 400);
  r = await call('POST', '/api/restore', { ...backup, wallets: [{ ...backup.wallets[0], balance: 'x' }, ...backup.wallets.slice(1)] }, E); assert.equal(r.s, 400);
  r = await call('POST', '/api/restore', { ...backup, transactions: [{ ...backup.transactions[0], wallet_id: 99999 }] }, E); assert.equal(r.s, 400); assert(String(r.j.error).includes('مرجع'));
  r = await call('POST', '/api/restore', { ...backup, wallets: [backup.wallets[0], backup.wallets[0]] }, E); assert.equal(r.s, 400); // duplicate id
  assert.equal((await call('GET', '/api/wallets', undefined, E)).j.length, 0); // failed restores left nothing behind
  r = await call('POST', '/api/restore', backup, E); assert.equal(r.s, 200, JSON.stringify(r.j));
  const dash2 = (await call('GET', '/api/dashboard', undefined, E)).j;
  const wal2 = (await call('GET', '/api/wallets', undefined, E)).j;
  const rep2 = (await call('GET', '/api/report?range=month', undefined, E)).j;
  assert.deepEqual(dash2, dash);
  // the report groups commission by the person who recorded each operation; the restoring owner has a different name
  const byStaff = (x) => (x.by_staff || []).map((r) => [r.n, r.commission]);
  assert.deepEqual({ ...rep2, by_staff: byStaff(rep2) }, { ...rep, by_staff: byStaff(rep) });
  assert.deepEqual(wal2.map((x) => [x.name, x.balance, x.in_day, x.out_day]), wal.map((x) => [x.name, x.balance, x.in_day, x.out_day]));
  const cu = (await call('GET', '/api/customers', undefined, E)).j; assert.equal(cu[0].balance, 679.5);
  const full2 = (await call('GET', '/api/export/full.json', undefined, E)).j;
  for (const k of ['wallets', 'transactions', 'debts', 'expenses', 'machine_ops', 'repairs', 'sales', 'plan_items', 'products', 'shortages']) assert.equal(full2[k].length, backup[k].length, k);
  // shop A untouched and shop E data isolated from A
  assert.deepEqual((await call('GET', '/api/dashboard', undefined, T)).j, dash);
  // restore into a shop that already has data needs explicit confirm; then replaces
  r = await call('POST', '/api/restore', backup, E); assert.equal(r.s, 409); assert.equal(r.j.code, 'confirm');
  r = await call('POST', '/api/restore?confirm=REPLACE', backup, E); assert.equal(r.s, 200);
  assert.deepEqual((await call('GET', '/api/dashboard', undefined, E)).j, dash);
  assert.equal((await call('GET', '/api/wallets', undefined, E)).j.length, 2); // replaced, not doubled
  // idempotency key is per endpoint: same key on two different endpoints is not replayed
  const k = { 'idempotency-key': 'same-key-1' };
  r = await call('POST', '/api/customers', { name: 'ك1' }, T, k); assert.equal(r.s, 200);
  r = await call('POST', '/api/expenses', { title: 'ص', amount: 5 }, T, k); assert.equal(r.s, 200); assert.equal(r.j.ok, true);
  // wallet adjust on a missing wallet is a 404, not a crash
  assert.equal((await call('POST', '/api/wallets/999999/adjust', { balance: 5 }, T)).s, 404);
  // large restore (5000 txs) completes
  const big = { ...backup, transactions: Array.from({ length: 5000 }, (_, i) => ({ ...backup.transactions[0], id: i + 1 })) };
  await mkOwner('كبير', 'ك', 'big' + U, 'Big#Pass12');
  const G = (await call('POST', '/api/login', { username: 'big' + U, password: 'Big#Pass12' })).j.token;
  const t0 = Date.now(); r = await call('POST', '/api/restore', big, G); assert.equal(r.s, 200, JSON.stringify(r.j)); console.log('restore 5000 tx ms', Date.now() - t0);
  console.log('TEST3 OK'); srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
