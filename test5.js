const assert = require('assert'); process.env.PORT = 3967; process.env.SETUP_CODE = 'c';
const { start } = require('./server.js'); const B = 'http://localhost:3967';
const call = async (m, p, body, t) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || '') }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
(async () => { const srv = await start(); const u = 'p' + Date.now().toString(36);
  assert.equal((await call('POST', '/api/signup', { shop: 's', name: 'n', username: u, password: 'Kab7xYz92Qwe4!', setup_code: 'c' })).s, 200);
  for (const [name, pw] of [['exact', 'Kab7xYz92Qwe4!'], ['trailing space', 'Kab7xYz92Qwe4! '], ['newline', 'Kab7xYz92Qwe4!\n'], ['rlm', '\u200FKab7xYz92Qwe4!'], ['nbsp', 'Kab7xYz92Qwe4!\u00A0']]) assert.equal((await call('POST', '/api/login', { username: u, password: pw })).s, 200, name);
  assert.equal((await call('POST', '/api/login', { username: ' ' + u.toUpperCase() + '\n', password: 'Kab7xYz92Qwe4!' })).s, 200, 'username case/space');
  assert.equal((await call('POST', '/api/login', { username: u, password: 'kab7xYz92Qwe4!' })).s, 401); // case still matters for passwords
  console.log('TEST5 OK'); srv.close(); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
