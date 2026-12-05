// Push: a phone registers its FCM token, a second register of the same token updates that one row instead of adding
// another, another shop cannot remove it, the owner can, and with no FIREBASE_SERVICE_ACCOUNT_JSON the admin test send
// refuses with code "push_off" instead of pretending it sent something.
const assert = require('assert');
process.env.PORT = 3928;
process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';
delete process.env.SETUP_CODE;
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
const { start } = require('./server.js');
const db = require('./db');
const push = require('./push');
const { mkOwner } = require('./testutil');
const B = 'http://localhost:3928';
const api = async (m, p, body, t) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (t || '') }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};

(async () => {
  const srv = await start();
  let r = await api('POST', '/api/signup', { shop: 'محل الإشعارات', name: 'محمود', username: 'pushowner', password: 'secret123' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const tok = r.j.token;
  const token = 'f'.repeat(152); // an FCM registration token is around 152 characters

  // a device registers; the server says whether push is actually configured
  r = await api('POST', '/api/push/token', { token, app_version: '1.3.0', device: 'Pixel' }, tok);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.push, 'off');
  // the same phone again after a token refresh: one row, updated
  r = await api('POST', '/api/push/token', { token, app_version: '1.3.1' }, tok);
  assert.equal(r.s, 200);
  let rows = await db.query('SELECT user_id, app_version FROM device_tokens WHERE token=$1', [token]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].app_version, '1.3.1');
  // junk is refused, and so is a call with no session
  r = await api('POST', '/api/push/token', { token: 'short' }, tok); assert.equal(r.s, 400);
  r = await api('POST', '/api/push/token', { token }); assert.equal(r.s, 401);

  // another shop may not remove this shop's token
  await mkOwner('محل تاني', 'حد تاني', 'pushother', 'secret123');
  r = await api('POST', '/api/login', { username: 'pushother', password: 'secret123' });
  const other = r.j.token;
  r = await api('POST', '/api/push/token/remove', { token }, other);
  assert.equal(r.s, 200); assert.equal(r.j.removed, 0);

  // a second shop's phone registers too, so the audience count has something to count
  const otherTok = 'g'.repeat(152);
  r = await api('POST', '/api/push/token', { token: otherTok }, other);
  assert.equal(r.s, 200);
  const me = await api('GET', '/api/me', undefined, tok);
  assert.equal(me.s, 200);
  const shopA = (await db.query('SELECT tenant_id FROM users WHERE username=$1', ['pushowner']))[0].tenant_id;
  const shopB = (await db.query('SELECT tenant_id FROM users WHERE username=$1', ['pushother']))[0].tenant_id;

  // the composer: how many phones a send would reach, for every shop and for one shop
  r = await api('POST', '/api/admin/bootstrap', { username: 'root', password: 'adminpass1' });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const adm = r.j.token;
  r = await api('GET', '/api/admin/push/audience?tenant_id=0', undefined, adm);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.devices, 2); assert.equal(r.j.shops, 2); assert.equal(r.j.push.on, false);
  r = await api('GET', '/api/admin/push/audience?tenant_id=' + shopA, undefined, adm);
  assert.equal(r.j.devices, 1); assert.equal(r.j.shops, 1);
  // a shop token cannot read the audience or send anything
  r = await api('GET', '/api/admin/push/audience?tenant_id=0', undefined, tok);
  assert.equal(r.s, 403);

  // the devices screen: every registered phone with what the table actually knows, filterable and paged
  r = await api('GET', '/api/admin/push/devices?tenant_id=0', undefined, adm);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(r.j.total, 2); assert.equal(r.j.devices.length, 2); assert.equal(r.j.pages, 1);
  const dev = r.j.devices.find((d) => d.tenant_id === shopA);
  assert.equal(dev.username, 'pushowner');
  assert.equal(dev.shop, 'محل الإشعارات');
  assert.equal(dev.platform, 'android');
  assert.equal(dev.app_version, '1.3.1');
  assert.equal(dev.active, true);
  assert.ok(dev.ip, 'the registering IP is recorded');
  assert.ok(dev.created_at, 'first seen is recorded');
  assert.ok(dev.last_seen_at, 'last seen is recorded');
  // a shop filter narrows it, and the list pages
  r = await api('GET', '/api/admin/push/devices?tenant_id=' + shopB, undefined, adm);
  assert.equal(r.j.total, 1); assert.equal(r.j.devices[0].username, 'pushother');
  r = await api('GET', '/api/admin/push/devices?tenant_id=0&limit=5&page=2', undefined, adm);
  assert.equal(r.j.devices.length, 0); assert.equal(r.j.pages, 1);
  // a shop token cannot read the device list at all
  r = await api('GET', '/api/admin/push/devices', undefined, tok);
  assert.equal(r.s, 403);

  // sending is admin-only, refuses empty words, and with no key it refuses and names the missing variable
  r = await api('POST', '/api/admin/push/send', { title: 'عنوان', body: 'نص' }, tok);
  assert.equal(r.s, 403); assert.notEqual(r.j.code, 'push_off');
  r = await api('POST', '/api/admin/push/send', { title: '', body: 'نص' }, adm);
  assert.equal(r.s, 400);
  r = await api('POST', '/api/admin/push/send', { title: 'عنوان', body: 'نص', tenant_id: 0 }, adm);
  assert.equal(r.s, 403); assert.equal(r.j.code, 'push_off');
  assert(/FIREBASE_SERVICE_ACCOUNT_JSON/.test(r.j.error), r.j.error);

  // one device from the devices screen: admin-only, and a row that is gone answers 404 instead of pretending
  r = await api('POST', '/api/admin/push/send', { title: 'عنوان', body: 'نص', device_id: dev.id }, tok);
  assert.equal(r.s, 403);
  // with the key missing the send stops before it looks the row up, so a wrong id also answers push_off here
  r = await api('POST', '/api/admin/push/send', { title: 'عنوان', body: 'نص', device_id: 999999 }, adm);
  assert.equal(r.s, 403); assert.equal(r.j.code, 'push_off');
  r = await api('POST', '/api/admin/push/send', { title: 'عنوان', body: 'نص', device_id: dev.id }, adm);
  assert.equal(r.s, 403); assert.equal(r.j.code, 'push_off');

  // the exact FCM message the sender would post (data values must be strings)
  assert.deepEqual(push.build({ token, title: 'عنوان', body: 'نص', data: { type: 'test', n: 1 } }), {
    token, notification: { title: 'عنوان', body: 'نص' }, data: { type: 'test', n: '1' },
    android: { priority: 'high', notification: { channelId: 'cashdesk' } },
  });

  // logout on the phone: the owner removes the token
  r = await api('POST', '/api/push/token/remove', { token }, tok);
  assert.equal(r.s, 200); assert.equal(r.j.removed, 1);
  rows = await db.query('SELECT 1 FROM device_tokens WHERE token=$1', [token]);
  assert.equal(rows.length, 0);

  console.log('push ok');
  srv.close(); await db.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
