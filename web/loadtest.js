// Load/soak test. Starts the server in-process against DATABASE_URL, seeds data, runs concurrent virtual users, prints latency per endpoint.
// usage: DATABASE_URL=... VUS=20 SECS=40 SEED=20000 node loadtest.js   (truncate the DB afterwards)
process.env.PORT = 3957; process.env.SETUP_CODE = 'c';
const { start } = require('./server.js'); const db = require('./db');
const B = 'http://localhost:3957', VUS = +process.env.VUS || 20, SECS = +process.env.SECS || 40, SEED = +process.env.SEED || 20000;
const call = async (m, p, body, t) => { const t0 = performance.now(); const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || ''), 'idempotency-key': m === 'POST' ? Math.random().toString(36) : '' }, body: body && JSON.stringify(body) }); await r.text(); return { s: r.status, ms: performance.now() - t0 }; };
const stats = {}; const rec = (k, r) => { (stats[k] ||= { ms: [], err: 0, codes: {} }); stats[k].ms.push(r.ms); stats[k].codes[r.s] = (stats[k].codes[r.s] || 0) + 1; if (r.s >= 500) stats[k].err++; };
(async () => {
  const srv = await start();
  let r = await fetch(B + '/api/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop: 'load', name: 'l', username: 'load1', password: 'Load#Test123', setup_code: 'c' }) });
  const T = (await r.json()).token;
  const w = [];
  for (let i = 0; i < 4; i++) w.push((await (await fetch(B + '/api/wallets', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + T }, body: JSON.stringify({ name: 'w' + i, provider: 'vodafone', balance: 1e7, daily_limit: 1e9, monthly_limit: 1e9 }) })).json()).id);
  const shop = (await db.query('SELECT id FROM shops LIMIT 1'))[0].id;
  console.log('seeding', SEED, 'transactions + customers/debts');
  await db.query(`INSERT INTO transactions(shop_id,wallet_id,type,amount,commission,cash_delta,wallet_delta,created_at)
    SELECT $1, $2, 'withdraw', 100, 1, -99, 100, now() - (g || ' minutes')::interval FROM generate_series(1,$3) g`, [shop, w[0], SEED]);
  await db.query(`INSERT INTO customers(shop_id,name) SELECT $1, 'c' || g FROM generate_series(1,500) g`, [shop]);
  await db.query(`INSERT INTO debts(shop_id,customer_id,kind,amount) SELECT $1, c.id, 'debt', 50 FROM customers c, generate_series(1,10) WHERE c.shop_id=$1`, [shop]);
  const rss0 = process.memoryUsage().rss; const end = Date.now() + SECS * 1000; let n = 0;
  const vu = async (i) => {
    while (Date.now() < end) {
      const pick = Math.random();
      const x = pick < .25 ? ['dash', 'GET', '/api/dashboard'] : pick < .4 ? ['wallets', 'GET', '/api/wallets'] : pick < .55 ? ['tx list', 'GET', '/api/transactions'] : pick < .65 ? ['customers', 'GET', '/api/customers']
        : pick < .72 ? ['report month', 'GET', '/api/report?range=month'] : pick < .9 ? ['POST tx', 'POST', '/api/transactions', { type: 'withdraw', wallet_id: w[i % 4], amount: 10, commission: 1 }] : ['export', 'GET', '/api/export/transactions.csv'];
      rec(x[0], await call(x[1], x[2], x[3], T)); n++;
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 200)); // think time
    }
  };
  const t0 = Date.now(); await Promise.all(Array.from({ length: VUS }, (_, i) => vu(i)));
  const q = (a, p) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
  console.log(`\n${VUS} virtual users, ${SECS}s, ${n} requests (${(n / ((Date.now() - t0) / 1000)).toFixed(1)} req/s), seed ${SEED} tx`);
  for (const [k, s] of Object.entries(stats)) console.log(k.padEnd(14), 'n=' + String(s.ms.length).padEnd(5), 'p50=' + q(s.ms, .5).toFixed(0).padEnd(5), 'p95=' + q(s.ms, .95).toFixed(0).padEnd(5), 'max=' + Math.max(...s.ms).toFixed(0).padEnd(6), '5xx=' + s.err, JSON.stringify(s.codes));
  const bal = await db.query(`SELECT w.balance, (SELECT COALESCE(SUM(wallet_delta),0) FROM transactions WHERE wallet_id=w.id AND NOT voided) AS s FROM wallets w WHERE shop_id=$1 ORDER BY id`, [shop]);
  console.log('balance check (wallet.balance - 1e7 == sum of NEW deltas):', bal.map((b) => b.balance - 1e7).join(','), 'seed delta wallet0:', SEED * 100);
  console.log('rss MB start/end:', (rss0 / 1048576).toFixed(0), (process.memoryUsage().rss / 1048576).toFixed(0), '(includes the test client)');
  srv.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
