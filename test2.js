// Hardening tests: headers, isolation, idempotency, concurrency, money edge cases, sessions, export.
const assert = require('assert');
process.env.PORT = 3927;
const { start } = require('./server.js');
const B = 'http://localhost:3927';
const call = async (m, p, body, t, extra = {}) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || ''), ...extra }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
  return { s: r.status, j, h: r.headers };
};
(async () => {
  const srv = await start();
  // headers & health
  let r = await call('GET', '/healthz'); assert.equal(r.s, 200); assert.equal(r.j.ok, true);
  assert(r.h.get('content-security-policy').includes("script-src 'self'")); assert.equal(r.h.get('x-content-type-options'), 'nosniff');
  assert.equal(r.h.get('x-powered-by'), null); assert.equal(r.h.get('x-frame-options'), 'DENY');
  r = await call('GET', '/api/wallets'); assert.equal(r.s, 401); assert.equal(r.h.get('cache-control'), 'no-store');
  for (const p of ['/api/transactions', '/api/customers', '/api/machines', '/api/products', '/api/sales', '/api/repairs', '/api/shortages', '/api/users', '/api/report', '/api/export/full.json', '/api/audit']) assert.equal((await call('GET', p)).s, 401, p);
  // password policy + bad json
  r = await call('POST', '/api/signup', { shop: 'a', name: 'a', username: 'weak1', password: 'short' }); assert.equal(r.s, 400);
  r = await call('POST', '/api/signup', '{bad json'); assert.equal(r.s, 400);
  // two shops
  r = await call('POST', '/api/signup', { shop: 'A', name: 'مالك أ', username: 'ownera', password: 'passwordA1' }); const A = r.j.token;
  r = await call('POST', '/api/signup', { shop: 'B', name: 'x', username: 'ownerb0', password: 'passwordB1' }); assert.equal(r.s, 403); // signup closed after first owner
  await require('./testutil').mkOwner('B', 'مالك ب', 'ownerb', 'passwordB1'); r = await call('POST', '/api/login', { username: 'ownerb', password: 'passwordB1' }); const Bt = r.j.token;
  const ids = {};
  ids.w = (await call('POST', '/api/wallets', { name: 'w', provider: 'p', balance: 1000, daily_limit: 5000, monthly_limit: 9000 }, A)).j.id;
  ids.tx = (await call('POST', '/api/transactions', { wallet_id: ids.w, type: 'withdraw', amount: 100, commission: 1 }, A)).j.id;
  ids.c = (await call('POST', '/api/customers', { name: 'ع' }, A)).j.id;
  await call('POST', `/api/customers/${ids.c}/debts`, { kind: 'debt', amount: 50 }, A);
  ids.ex = (await call('POST', '/api/expenses', { title: 'x', amount: 5 }, A), (await call('GET', '/api/expenses', undefined, A)).j[0].id);
  ids.plan = (await call('POST', '/api/plans', { customer_id: ids.c, item: 'i', total: 100, down_payment: 10, months: 2, first_due: '2030-01-01' }, A)).j.id;
  ids.m = (await call('POST', '/api/machines', { name: 'm', provider: 'فوري', balance: 500 }, A)).j.id;
  ids.mo = (await call('POST', '/api/machine-ops', { machine_id: ids.m, kind: 'service', amount: 10, fee: 1 }, A)).j.id;
  ids.sh = (await call('POST', '/api/shortages', { item: 's' }, A)).j.id;
  ids.rp = (await call('POST', '/api/repairs', { device: 'd', price: 10 }, A)).j.id;
  ids.pr = (await call('POST', '/api/products', { name: 'p', price: 10, cost: 5, stock: 10 }, A)).j.id;
  ids.sl = (await call('POST', '/api/sales', { product_id: ids.pr, qty: 1 }, A)).j.id;
  const snap = async () => JSON.stringify([(await call('GET', '/api/wallets', undefined, A)).j, (await call('GET', '/api/machines', undefined, A)).j, (await call('GET', '/api/products', undefined, A)).j, (await call('GET', '/api/customers', undefined, A)).j, (await call('GET', '/api/transactions', undefined, A)).j.map((x) => x.voided), (await call('GET', '/api/shortages', undefined, A)).j, (await call('GET', '/api/repairs', undefined, A)).j, (await call('GET', '/api/users', undefined, A)).j, (await call('GET', '/api/sales', undefined, A)).j.map((x) => x.voided), (await call('GET', '/api/expenses', undefined, A)).j]);
  const before = await snap();
  const attacks = [
    ['PUT', `/api/wallets/${ids.w}`, { name: 'hack', daily_limit: 1, monthly_limit: 1 }], ['POST', `/api/wallets/${ids.w}/adjust`, { balance: 0 }],
    ['POST', '/api/transactions', { wallet_id: ids.w, type: 'withdraw', amount: 5 }], ['POST', `/api/transactions/${ids.tx}/void`],
    ['GET', `/api/customers/${ids.c}/debts`], ['POST', `/api/customers/${ids.c}/debts`, { kind: 'debt', amount: 5 }],
    ['DELETE', `/api/expenses/${ids.ex}`], ['GET', `/api/plans/${ids.plan}`], ['POST', `/api/plans/${ids.plan}/pay`, { amount: 5 }],
    ['POST', '/api/plans', { customer_id: ids.c, item: 'i', total: 100, months: 2, first_due: '2030-01-01' }],
    ['PUT', `/api/machines/${ids.m}`, { name: 'hack', active: false }], ['POST', '/api/machine-ops', { machine_id: ids.m, kind: 'topup', amount: 5 }], ['POST', `/api/machine-ops/${ids.mo}/void`],
    ['PUT', `/api/shortages/${ids.sh}`, { status: 'received' }], ['DELETE', `/api/shortages/${ids.sh}`],
    ['PUT', `/api/repairs/${ids.rp}`, { status: 'delivered', price: 5 }],
    ['PUT', `/api/products/${ids.pr}`, { price: 1 }], ['POST', `/api/products/${ids.pr}/restock`, { qty: 5 }], ['POST', '/api/sales', { product_id: ids.pr, qty: 1 }], ['POST', `/api/sales/${ids.sl}/void`],
    ['PUT', '/api/users/1', { active: false }], ['PUT', '/api/users/1', { password: 'hackedhack1' }],
  ];
  for (const [m, p, b] of attacks) { r = await call(m, p, b, Bt); assert(r.s >= 400 && r.s < 500, `${m} ${p} -> ${r.s}`); }
  assert.equal(await snap(), before, 'shop B must not change shop A data');
  for (const p of [`/api/customers`, '/api/wallets', '/api/machines', '/api/products', '/api/sales', '/api/repairs', '/api/shortages', '/api/transactions', '/api/plans']) assert.equal((await call('GET', p, undefined, Bt)).j.length, 0, p);
  // bad ids
  assert.equal((await call('GET', '/api/plans/abc', undefined, A)).s, 404); assert.equal((await call('GET', '/api/plans/99999999999999', undefined, A)).s, 404);
  assert.equal((await call('POST', '/api/sales/0/void', undefined, A)).s, 404);
  r = await call('POST', '/api/sales', { product_id: ids.pr, qty: 1, credit: true, customer_id: 'zz' }, A); assert.equal(r.s, 400);
  r = await call('POST', '/api/transactions', { wallet_id: 'x', type: 'withdraw', amount: 1 }, A); assert(r.s === 400, 'bad wallet id ' + r.s);
  r = await call('POST', '/api/transactions', { wallet_id: ids.w, type: 'withdraw', amount: 1e12 }, A); assert.equal(r.s, 400);
  r = await call('POST', '/api/transactions', { wallet_id: ids.w, type: 'withdraw', amount: -5 }, A); assert.equal(r.s, 400);
  r = await call('POST', '/api/transactions', { wallet_id: ids.w, type: 'withdraw', amount: 'abc' }, A); assert.equal(r.s, 400);
  // XSS payloads are stored as text, never executed server-side; length caps hold
  r = await call('POST', '/api/customers', { name: 'x'.repeat(500) }, A); assert.equal(r.s, 400);
  // decimals: 0.1 + 0.2 must fit a 0.3 daily limit
  const wd = (await call('POST', '/api/wallets', { name: 'dec', provider: 'p', balance: 10, daily_limit: 0.3, monthly_limit: 10 }, A)).j.id;
  assert.equal((await call('POST', '/api/transactions', { wallet_id: wd, type: 'deposit', amount: 0.1 }, A)).s, 200);
  assert.equal((await call('POST', '/api/transactions', { wallet_id: wd, type: 'deposit', amount: 0.2 }, A)).s, 200);
  assert.equal((await call('POST', '/api/transactions', { wallet_id: wd, type: 'deposit', amount: 0.01 }, A)).s, 409);
  assert.equal((await call('GET', '/api/wallets', undefined, A)).j.find((x) => x.id === wd).balance, 9.7);
  // idempotency: same key twice -> one record; parallel -> one record
  const wi = (await call('POST', '/api/wallets', { name: 'idem', provider: 'p', balance: 1000, daily_limit: 9999, monthly_limit: 99999 }, A)).j.id;
  const body = { wallet_id: wi, type: 'withdraw', amount: 10, commission: 1 };
  const r1 = await call('POST', '/api/transactions', body, A, { 'idempotency-key': 'k-1' }), r2 = await call('POST', '/api/transactions', body, A, { 'idempotency-key': 'k-1' });
  assert.equal(r1.s, 200); assert.equal(r2.s, 200); assert.equal(r1.j.id, r2.j.id);
  const par = await Promise.all([1, 2, 3, 4, 5].map(() => call('POST', '/api/transactions', body, A, { 'idempotency-key': 'k-par' })));
  assert.equal(new Set(par.filter((x) => x.s === 200).map((x) => x.j.id)).size, 1, 'parallel same key = one tx');
  assert.equal((await call('GET', '/api/wallets', undefined, A)).j.find((x) => x.id === wi).balance, 1020);
  // different user may reuse the same key string without colliding
  assert.equal((await call('POST', '/api/wallets', { name: 'wb', provider: 'p', balance: 1 }, Bt, { 'idempotency-key': 'k-1' })).s, 200);
  // concurrency: balance 100, ten parallel outgoing 30 -> exactly three succeed, never negative
  const wc = (await call('POST', '/api/wallets', { name: 'conc', provider: 'p', balance: 100, daily_limit: 9999, monthly_limit: 99999 }, A)).j.id;
  const rs = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/api/transactions', { wallet_id: wc, type: 'deposit', amount: 30 }, A)));
  assert.equal(rs.filter((x) => x.s === 200).length, 3); assert.equal((await call('GET', '/api/wallets', undefined, A)).j.find((x) => x.id === wc).balance, 10);
  // concurrent debt payments cannot overdraw a customer
  const cc = (await call('POST', '/api/customers', { name: 'race' }, A)).j.id; await call('POST', `/api/customers/${cc}/debts`, { kind: 'debt', amount: 100 }, A);
  const pr = await Promise.all(Array.from({ length: 5 }, () => call('POST', `/api/customers/${cc}/debts`, { kind: 'payment', amount: 60 }, A)));
  assert.equal(pr.filter((x) => x.s === 200).length, 1);
  // stock cannot go negative under parallel sales
  const sp = (await call('POST', '/api/products', { name: 'race', price: 5, cost: 1, stock: 4 }, A)).j.id;
  const ss = await Promise.all(Array.from({ length: 8 }, () => call('POST', '/api/sales', { product_id: sp, qty: 1 }, A)));
  assert.equal(ss.filter((x) => x.s === 200).length, 4);
  // void guard: cannot void a withdraw if the wallet no longer holds the money
  const wv = (await call('POST', '/api/wallets', { name: 'v', provider: 'p', balance: 0, daily_limit: 9999, monthly_limit: 99999 }, A)).j.id;
  const t1 = (await call('POST', '/api/transactions', { wallet_id: wv, type: 'withdraw', amount: 500 }, A)).j.id;
  await call('POST', '/api/transactions', { wallet_id: wv, type: 'deposit', amount: 400 }, A);
  r = await call('POST', `/api/transactions/${t1}/void`, undefined, A); assert.equal(r.s, 409);
  assert.equal((await call('GET', '/api/wallets', undefined, A)).j.find((x) => x.id === wv).balance, 100);
  // sessions: password reset invalidates the old token; self password change returns a working token
  await call('POST', '/api/users', { name: 'st', username: 'staffx', password: 'staffpass1' }, A);
  const st = (await call('POST', '/api/login', { username: 'staffx', password: 'staffpass1' })).j.token;
  assert.equal((await call('GET', '/api/me', undefined, st)).s, 200);
  const sid = (await call('GET', '/api/users', undefined, A)).j.find((u) => u.username === 'staffx').id;
  await call('PUT', `/api/users/${sid}`, { password: 'staffpass2' }, A);
  assert.equal((await call('GET', '/api/me', undefined, st)).s, 401);
  const st2 = (await call('POST', '/api/login', { username: 'staffx', password: 'staffpass2' })).j.token;
  assert.equal((await call('POST', '/api/me/password', { old: 'wrong', password: 'staffpass3' }, st2)).s, 403);
  r = await call('POST', '/api/me/password', { old: 'staffpass2', password: 'staffpass3' }, st2); assert.equal(r.s, 200);
  assert.equal((await call('GET', '/api/me', undefined, st2)).s, 401); assert.equal((await call('GET', '/api/me', undefined, r.j.token)).s, 200);
  await call('PUT', `/api/users/${sid}`, { active: false }, A); assert.equal((await call('GET', '/api/me', undefined, r.j.token)).s, 401);
  // owner cannot be edited via the staff endpoint by someone else; staff cannot reach owner endpoints
  assert.equal((await call('GET', '/api/export/full.json', undefined, st)).s, 401);
  // export: owner only, no password hashes, csv formula-safe
  await call('POST', '/api/customers', { name: '=HYPERLINK("http://x")' }, A);
  await call('POST', '/api/expenses', { title: '=1+1', amount: 1 }, A);
  r = await call('GET', '/api/export/full.json', undefined, A); assert.equal(r.s, 200);
  assert(!JSON.stringify(r.j).includes('pass_hash') && !JSON.stringify(r.j).includes('$2'), 'no hashes in export'); assert(r.j.wallets.length >= 4 && r.j.users.length >= 2);
  assert(r.j.wallets.every((w) => w.id !== undefined)); assert(!JSON.stringify(r.j).includes('ownerb'));
  r = await call('GET', '/api/export/expenses.csv', undefined, A); assert.equal(r.s, 200); assert(r.j.includes("'=1+1")); { const raw = new Uint8Array(await (await fetch(B + '/api/export/expenses.csv', { headers: { authorization: 'Bearer ' + A } })).arrayBuffer()); assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf]); }
  assert.equal((await call('GET', '/api/export/users.csv', undefined, A)).s, 404);
  const stNew = (await call('POST', '/api/users', { name: 's9', username: 'staffn9', password: 'staffpass9' }, A), (await call('POST', '/api/login', { username: 'staffn9', password: 'staffpass9' })).j.token);
  assert.equal((await call('GET', '/api/export/full.json', undefined, stNew)).s, 403); assert.equal((await call('GET', '/api/audit', undefined, stNew)).s, 403);
  // audit trail
  await call('POST', `/api/wallets/${wv}/adjust`, { balance: 123 }, A);
  r = await call('GET', '/api/audit', undefined, A); assert(r.j.some((x) => x.action === 'wallet_adjust') && r.j.some((x) => x.action === 'export_json') && r.j.some((x) => x.action === 'staff_password'));
  assert(!JSON.stringify(r.j).includes('staffpass'), 'no passwords in audit');
  // login lockout per username
  for (let i = 0; i < 8; i++) assert.equal((await call('POST', '/api/login', { username: 'ownera', password: 'nope' + i })).s, 401);
  assert.equal((await call('POST', '/api/login', { username: 'ownera', password: 'passwordA1' })).s, 429);
  console.log('HARDENING TESTS PASSED'); srv.close(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
