// Super admin, tenant subscriptions, expiry enforcement and cross-tenant isolation.
const assert = require('assert');
process.env.PORT = 3922;
process.env.USER_CACHE_MS = '1'; // the session cache is 15s in production; a test cannot wait for it
const { start } = require('./server.js');
const db = require('./db');
const B = 'http://localhost:3922';
const api = async (m, p, body, t) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || '') }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => null) };
};
(async () => {
  const srv = await start();
  try {
    // ---- bootstrap ----
    let r = await api('GET', '/api/admin/status');
    assert.equal(r.s, 200); assert.equal(r.j.bootstrapped, false);
    r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'short' });
    assert.equal(r.s, 400, 'weak admin password rejected');
    r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'AdminPass123!' });
    assert.equal(r.s, 200, 'bootstrap works'); const adm = r.j.token;
    r = await api('POST', '/api/admin/bootstrap', { username: 'root2', password: 'AdminPass123!' });
    assert.equal(r.s, 403, 'bootstrap only once');
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'wrong' });
    assert.equal(r.s, 401);
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'AdminPass123!' });
    assert.equal(r.s, 200); assert(r.j.token);

    // public signup is closed once the super admin exists
    r = await api('POST', '/api/signup', { shop: 'محل غريب', name: 'x', username: 'sneaky', password: 'Passw0rd!!' });
    assert.equal(r.s, 403, 'signup closed');

    // a tenant token cannot reach admin endpoints, and an admin token cannot reach tenant endpoints
    r = await api('GET', '/api/admin/tenants', null, adm); assert.equal(r.s, 200);
    r = await api('GET', '/api/wallets', null, adm); assert.equal(r.s, 401, 'admin token is not a tenant session');

    // ---- create two tenants ----
    r = await api('POST', '/api/admin/tenants', { name: 'محل أ', owner_name: 'مالك أ', owner_username: 'ownera', months: 3 }, adm);
    assert.equal(r.s, 200, 'tenant A created: ' + JSON.stringify(r.j));
    const a = r.j;
    assert(a.password && a.password.length >= 8, 'password generated');
    r = await api('POST', '/api/admin/tenants', { name: 'محل ب', owner_name: 'مالك ب', owner_username: 'ownerb', months: 1 }, adm);
    assert.equal(r.s, 200); const b = r.j;
    r = await api('POST', '/api/admin/tenants', { name: 'مكرر', owner_name: 'x', owner_username: 'ownera', months: 1 }, adm);
    assert.equal(r.s, 400, 'duplicate username refused');

    // the list shows both with owners and counts
    const list = (await api('GET', '/api/admin/tenants', null, adm)).j;
    assert.equal(list.length, 2);
    const ra = list.find((t) => t.id === a.id);
    assert.equal(ra.owner_username, 'ownera'); assert.equal(ra.status, 'active');
    assert(ra.days_left >= 88 && ra.days_left <= 92, 'about three months left, got ' + ra.days_left);

    // owners log in with the generated password
    r = await api('POST', '/api/login', { username: 'ownera', password: a.password });
    assert.equal(r.s, 200, 'owner A logs in'); const tokA = r.j.token;
    r = await api('POST', '/api/login', { username: 'ownerb', password: b.password });
    assert.equal(r.s, 200); const tokB = r.j.token;

    // ---- isolation between tenants ----
    r = await api('POST', '/api/wallets', { name: 'محفظة أ', provider: 'فودافون كاش', balance: 1000 }, tokA);
    assert.equal(r.s, 200); const wa = r.j.id;
    r = await api('POST', '/api/wallets', { name: 'محفظة ب', provider: 'فودافون كاش', balance: 2000 }, tokB);
    assert.equal(r.s, 200); const wb = r.j.id;
    assert.equal((await api('GET', '/api/wallets', null, tokA)).j.length, 1);
    assert.equal((await api('GET', '/api/wallets', null, tokB)).j.length, 1);
    r = await api('PUT', `/api/wallets/${wb}`, { name: 'hack', daily_limit: 1, monthly_limit: 1, active: false }, tokA);
    assert.equal(r.s, 404, 'cannot edit another tenant wallet');
    r = await api('POST', '/api/transactions', { wallet_id: wb, type: 'withdraw', amount: 10 }, tokA);
    assert.equal(r.s, 400, 'cannot use another tenant wallet');
    r = await api('POST', '/api/transactions', { wallet_id: wa, type: 'withdraw', amount: 100, commission: 5 }, tokA);
    assert.equal(r.s, 200); const txA = r.j.id;
    assert.equal((await api('GET', '/api/transactions', null, tokB)).j.length, 0, 'tenant B sees no operations');
    r = await api('POST', `/api/transactions/${txA}/void`, null, tokB);
    assert.equal(r.s, 404, 'cannot void another tenant operation');
    r = await api('POST', '/api/users', { name: 'موظف', username: 'staffa', password: 'StaffPass1!' }, tokB);
    assert.equal(r.s, 200);
    const staffB = (await api('GET', '/api/users', null, tokB)).j.find((u) => u.username === 'staffa');
    assert(staffB);
    r = await api('PUT', `/api/users/${staffB.id}`, { active: false }, tokA);
    assert.equal(r.s, 404, 'cannot touch another tenant staff');
    const expA = await fetch(B + '/api/export/full.json', { headers: { authorization: 'Bearer ' + tokA } }).then((x) => x.json());
    assert.equal(expA.wallets.length, 1, 'export only has own wallets');
    assert.equal(expA.users.length, 1, 'export only has own users');

    // ---- suspend / resume ----
    r = await api('POST', `/api/admin/tenants/${b.id}/status`, { suspended: true }, adm);
    assert.equal(r.s, 200); assert.equal(r.j.status, 'suspended');
    r = await api('POST', '/api/login', { username: 'ownerb', password: b.password });
    assert.equal(r.s, 403); assert.equal(r.j.code, 'suspended');
    r = await api('GET', '/api/wallets', null, tokB);
    assert.equal(r.s, 403, 'open session also blocked');
    r = await api('POST', `/api/admin/tenants/${b.id}/status`, { suspended: false }, adm);
    assert.equal(r.s, 200);
    r = await api('GET', '/api/wallets', null, tokB);
    assert.equal(r.s, 200, 'resumed tenant works again');

    // ---- expiry ----
    await db.query(`UPDATE tenants SET subscription_end = (now() AT TIME ZONE 'Africa/Cairo')::date - 1 WHERE id=$1`, [a.id]);
    r = await api('GET', '/api/wallets', null, tokA);
    assert.equal(r.s, 403); assert.equal(r.j.code, 'expired', 'open session blocked after expiry');
    r = await api('POST', '/api/login', { username: 'ownera', password: a.password });
    assert.equal(r.s, 403); assert.equal(r.j.code, 'expired');

    // renewing puts it back, and the extension starts from the old end, not from today
    r = await api('POST', `/api/admin/tenants/${a.id}/extend`, { months: 1 }, adm);
    assert.equal(r.s, 200);
    const after = (await api('GET', '/api/admin/tenants', null, adm)).j.find((t) => t.id === a.id);
    assert(after.days_left >= 25 && after.days_left <= 32, 'one month from the old end, got ' + after.days_left);
    r = await api('GET', '/api/wallets', null, tokA);
    assert.equal(r.s, 200, 'renewed tenant works again');

    // extension from a future end adds to it rather than replacing it
    const before = (await api('GET', '/api/admin/tenants', null, adm)).j.find((t) => t.id === a.id).days_left;
    r = await api('POST', `/api/admin/tenants/${a.id}/extend`, { months: 12 }, adm);
    assert.equal(r.s, 200);
    const after2 = (await api('GET', '/api/admin/tenants', null, adm)).j.find((t) => t.id === a.id).days_left;
    assert(after2 - before >= 364 && after2 - before <= 367, 'a year added on top, got ' + (after2 - before));

    // ---- owner password reset ----
    r = await api('POST', `/api/admin/tenants/${a.id}/owner-password`, null, adm);
    assert.equal(r.s, 200); const np = r.j.password;
    r = await api('GET', '/api/wallets', null, tokA);
    assert.equal(r.s, 401, 'old session logged out by the reset');
    r = await api('POST', '/api/login', { username: 'ownera', password: a.password });
    assert.equal(r.s, 401, 'old password refused');
    r = await api('POST', '/api/login', { username: 'ownera', password: np });
    assert.equal(r.s, 200, 'new password works');

    // ---- the owner sees the subscription in /api/me ----
    const me = (await api('GET', '/api/me', null, r.j.token)).j;
    assert(me.shop.subscription_end, 'subscription end exposed to the owner');
    assert(me.shop.days_left > 300);

    // ---- a fresh tenant with no end date never expires ----
    r = await api('POST', '/api/admin/tenants', { name: 'محل ج', owner_name: 'مالك ج', owner_username: 'ownerc', months: 0 }, adm);
    assert.equal(r.s, 200);
    r = await api('POST', '/api/login', { username: 'ownerc', password: r.j.password });
    assert.equal(r.s, 200);
    assert.equal((await api('GET', '/api/me', null, r.j.token)).j.shop.subscription_end, null);

    // ---- the admin changes their own password ----
    r = await api('POST', '/api/admin/password', { old_password: 'nope', password: 'AnotherPass123!' }, adm);
    assert.equal(r.s, 403, 'wrong current password refused');
    r = await api('POST', '/api/admin/password', { old_password: 'AdminPass123!', password: 'short' }, adm);
    assert.equal(r.s, 400, 'weak new password refused');
    r = await api('POST', '/api/admin/password', { old_password: 'AdminPass123!', password: 'AnotherPass123!' }, adm);
    assert.equal(r.s, 200, 'password changed'); const adm2 = r.j.token;
    r = await api('GET', '/api/admin/tenants', null, adm);
    assert.equal(r.s, 401, 'the session that changed it is retired too');
    r = await api('GET', '/api/admin/tenants', null, adm2);
    assert.equal(r.s, 200, 'the new session works');
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'AdminPass123!' });
    assert.equal(r.s, 401, 'old password refused');
    r = await api('POST', '/api/admin/login', { username: 'root', password: 'AnotherPass123!' });
    assert.equal(r.s, 200, 'new password works');
    // recovery is unavailable when the server has no SETUP_CODE
    r = await api('POST', '/api/admin/recover', { username: 'root', setup_code: 'x', password: 'ThirdPass123!' });
    assert.equal(r.s, 403, 'recovery needs SETUP_CODE on the server');

    // ---- legacy rename is idempotent: run the whole boot again on the same database ----
    const srv2 = await start();
    srv2.close();

    console.log('test-admin: all assertions passed');
  } finally {
    srv.close();
  }
})().catch((e) => { console.error('FAIL', e.stack); process.exit(1); });
