// Second-review regressions: limit/date params, lockout rules, password bytes, force audit, repair price vs deposit.
const assert = require('assert');
process.env.PORT = 3947; process.env.SETUP_CODE = 'c';
const { start } = require('./server.js');
const B = 'http://localhost:3947';
const call = async (m, p, body, t, extra = {}) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || ''), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }); const x = await r.text(); let j; try { j = JSON.parse(x); } catch { j = x; } return { s: r.status, j }; };
const U = Date.now().toString(36);
(async () => {
  const srv = await start();
  let r = await call('POST', '/api/signup', { shop: 's', name: 'n', username: 'o' + U, password: 'ا'.repeat(40), setup_code: 'c' }); assert.equal(r.s, 400); // 80 bytes
  r = await call('POST', '/api/signup', { shop: 's', name: 'n', username: 'o' + U, password: 'Own#Pass123', setup_code: 'c' }); assert.equal(r.s, 200); const T = r.j.token;
  for (const q of ['limit=-5', 'limit=abc', 'limit=0']) assert.equal((await call('GET', '/api/transactions?' + q, undefined, T)).s, 200, q);
  for (const q of ['date=2026-13-45', 'date=2026-02-31']) assert.equal((await call('GET', '/api/transactions?' + q, undefined, T)).s, 400, q); // 400, never 500
  assert.equal((await call('GET', '/api/report?date=2026-13-45', undefined, T)).s, 400);
  // lockout: 8 bad logins from one IP lock that IP+name; the same name from elsewhere is not locked by it (single IP here, so just check 429 after 8)
  for (let i = 0; i < 8; i++) assert.equal((await call('POST', '/api/login', { username: 'o' + U, password: 'wrong-pass-' + i })).s, 401);
  assert.equal((await call('POST', '/api/login', { username: 'o' + U, password: 'Own#Pass123' })).s, 429);
  // force use is audited
  const w = (await call('POST', '/api/wallets', { name: 'w', provider: 'v', balance: 10, daily_limit: 100, monthly_limit: 1000 }, T)).j.id;
  assert.equal((await call('POST', '/api/transactions', { type: 'withdraw', wallet_id: w, amount: 500, commission: 0 }, T)).s, 409);
  assert.equal((await call('POST', '/api/transactions', { type: 'withdraw', wallet_id: w, amount: 500, commission: 0, force: true }, T)).s, 200);
  await new Promise((r) => setTimeout(r, 800)); // audit is written fire-and-forget
  assert((await call('GET', '/api/audit', undefined, T)).j.some((a) => a.action === 'tx_force'));
  // repair: price can't drop below deposit already taken
  const rp = (await call('POST', '/api/repairs', { device: 'd', price: 500, deposit: 300 }, T)).j.id;
  assert.equal((await call('PUT', '/api/repairs/' + rp, { price: 100 }, T)).s, 400);
  assert.equal((await call('PUT', '/api/repairs/' + rp, { price: 400 }, T)).s, 200);
  // unknown paths never crash and bad ids are 404
  assert.equal((await call('GET', '/api/transactions/abc/void', undefined, T)).s, 404);
  console.log('TEST4 OK'); srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
