// With SETUP_CODE set (as in production): bootstrap needs the code, and the code can recover a lost admin password.
const assert = require('assert');
process.env.PORT = 3927;
process.env.SETUP_CODE = 'TEST-SETUP-CODE-123';
const { start } = require('./server.js');
const B = 'http://localhost:3927';
const api = async (m, p, body, t) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || '') }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => null) };
};
(async () => {
  const srv = await start();
  try {
    let r = await api('GET', '/api/admin/status');
    assert.equal(r.j.needs_code, true, 'the panel knows a setup code is required');

    // bootstrap without the code is refused
    r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'AdminPass123!' });
    assert.equal(r.s, 403, 'bootstrap needs the setup code');
    r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'AdminPass123!', setup_code: 'wrong' });
    assert.equal(r.s, 403, 'a wrong setup code is refused');
    r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'AdminPass123!', setup_code: 'TEST-SETUP-CODE-123' });
    assert.equal(r.s, 200, 'the right code creates the admin: ' + JSON.stringify(r.j));
    const adm = r.j.token;

    // locked out: recover with the setup code
    r = await api('POST', '/api/admin/recover', { username: 'root', setup_code: 'wrong', password: 'RecoveredPass1!' });
    assert.equal(r.s, 403, 'wrong setup code cannot recover');
    r = await api('POST', '/api/admin/recover', { username: 'nobody', setup_code: 'TEST-SETUP-CODE-123', password: 'RecoveredPass1!' });
    assert.equal(r.s, 404, 'unknown admin refused');
    r = await api('POST', '/api/admin/recover', { username: 'root', setup_code: 'TEST-SETUP-CODE-123', password: 'short' });
    assert.equal(r.s, 400, 'weak password refused');
    r = await api('POST', '/api/admin/recover', { username: 'root', setup_code: 'TEST-SETUP-CODE-123', password: 'RecoveredPass1!' });
    assert.equal(r.s, 200, 'recovery sets the password: ' + JSON.stringify(r.j));
    r = await api('GET', '/api/admin/tenants', null, adm);
    assert.equal(r.s, 401, 'recovery logs out every older session');
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'AdminPass123!' });
    assert.equal(r.s, 401, 'the old password stops working');
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'RecoveredPass1!' });
    assert.equal(r.s, 200, 'the recovered password works');

    // a tenant token still cannot touch admin routes
    const t = (await api('POST', '/api/admin/tenants', { name: 'محل', owner_name: 'مالك', owner_username: 'ownx', months: 1 }, r.j.token)).j;
    const own = (await api('POST', '/api/login', { username: 'ownx', password: t.password })).j.token;
    const g = await api('GET', '/api/admin/tenants', null, own);
    assert.equal(g.s, 403, 'a tenant token is not an admin token');
    console.log('test-admin2: setup code required, recovery works, old sessions retired');
  } finally {
    srv.close();
  }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
