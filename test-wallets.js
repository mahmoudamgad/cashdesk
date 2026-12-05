// Per-staff wallets: assignment, visibility, transaction guard, scoped dashboard, per-staff report, cross-shop safety.
const assert = require('assert');
process.env.PORT = 3921;
const { start } = require('./server.js');
const { mkOwner } = require('./testutil');
const B = 'http://localhost:3921';
const api = async (m, p, body, t) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => null) };
};
(async () => {
  const srv = await start();
  try {
    // ---- shop A: owner + two staff ----
    let r = await api('POST', '/api/signup', { shop: 'محل أ', name: 'مالك أ', username: 'ownera', password: 'secret123' });
    assert.equal(r.s, 200, 'signup A'); const ownerA = r.j.token;
    r = await api('POST', '/api/users', { name: 'موظف أول', username: 'staffa1', password: 'staff123' }, ownerA); assert.equal(r.s, 200);
    r = await api('POST', '/api/users', { name: 'موظف تاني', username: 'staffa2', password: 'staff123' }, ownerA); assert.equal(r.s, 200);
    let users = (await api('GET', '/api/users', null, ownerA)).j;
    const s1 = users.find((u) => u.username === 'staffa1').id, s2 = users.find((u) => u.username === 'staffa2').id;
    assert(s1 && s2);
    r = await api('POST', '/api/login', { username: 'staffa1', password: 'staff123' }); const tok1 = r.j.token;
    r = await api('POST', '/api/login', { username: 'staffa2', password: 'staff123' }); const tok2 = r.j.token;

    // ---- wallets: one for each staff + one for the shop ----
    r = await api('POST', '/api/wallets', { name: 'محفظة أول', provider: 'فودافون كاش', balance: 5000, user_id: s1 }, ownerA); assert.equal(r.s, 200);
    const w1 = r.j.id;
    r = await api('POST', '/api/wallets', { name: 'محفظة تاني', provider: 'اتصالات كاش', balance: 7000, user_id: s2 }, ownerA); assert.equal(r.s, 200);
    const w2 = r.j.id;
    r = await api('POST', '/api/wallets', { name: 'محفظة المحل', provider: 'انستا باي', balance: 1000, user_id: null }, ownerA); assert.equal(r.s, 200);
    const w3 = r.j.id;

    // owner sees all three with the assignee name
    let ws = (await api('GET', '/api/wallets', null, ownerA)).j;
    assert.equal(ws.length, 3, 'owner sees 3 wallets');
    assert.equal(ws.find((w) => w.id === w1).assignee, 'موظف أول');
    assert.equal(ws.find((w) => w.id === w3).assignee, null);

    // staff see the wallets assigned to them plus the tenant's shared wallets (user_id empty)
    ws = (await api('GET', '/api/wallets', null, tok1)).j;
    assert.equal(ws.length, 2, 'staff1 sees their own wallet and the shared one');
    assert.deepEqual(ws.map((w) => w.id).sort((a, b) => a - b), [w1, w3].sort((a, b) => a - b));
    ws = (await api('GET', '/api/wallets', null, tok2)).j;
    assert.deepEqual(ws.map((w) => w.id).sort((a, b) => a - b), [w2, w3].sort((a, b) => a - b));

    // staff cannot create wallets and cannot touch another staff member's wallet, but the shared wallet is open to them
    r = await api('POST', '/api/wallets', { name: 'x', provider: 'فوري' }, tok1); assert.equal(r.s, 403);
    r = await api('POST', '/api/transactions', { wallet_id: w2, type: 'withdraw', amount: 100 }, tok1);
    assert.equal(r.s, 403); assert.equal(r.j.code, 'wallet');
    // a shared wallet is usable by every user of the tenant, not only the owner
    r = await api('POST', '/api/transactions', { wallet_id: w3, type: 'withdraw', amount: 100 }, tok1);
    assert.equal(r.s, 200, 'a shared wallet is usable by every user of the tenant: ' + JSON.stringify(r.j));

    // staff works on their own wallet
    r = await api('POST', '/api/transactions', { wallet_id: w1, type: 'withdraw', amount: 1000, commission: 10 }, tok1);
    assert.equal(r.s, 200, 'staff1 records on own wallet');

    // dashboard is scoped for staff, shop-wide for the owner
    let d = (await api('GET', '/api/dashboard', null, tok1)).j;
    const mine = (await api('GET', '/api/wallets', null, tok1)).j;
    // the staff member's own wallet plus the tenant's shared wallet, and their balances add up
    assert.equal(d.wallets_n, 2); assert.equal(mine.length, 2);
    assert.equal(d.wallets_total, mine.reduce((a, w) => a + Number(w.balance), 0));
    assert.equal(d.today.n, 2, 'both of the staff member\'s operations today count');
    d = (await api('GET', '/api/dashboard', null, ownerA)).j;
    const all = (await api('GET', '/api/wallets', null, ownerA)).j;
    assert.equal(d.wallets_n, 3); assert.equal(d.wallets_total, all.reduce((a, w) => a + Number(w.balance), 0));
    assert.equal(d.today.n, 2, 'the owner counts every operation in the tenant');

    // reassignment: the history keeps the old staff, the wallet moves
    r = await api('PUT', `/api/wallets/${w1}`, { name: 'محفظة أول', number: '', daily_limit: 60000, monthly_limit: 200000, active: true, user_id: s2 }, ownerA);
    assert.equal(r.s, 200);
    assert.equal((await api('GET', '/api/wallets', null, tok1)).j.length, 1, 'staff1 keeps only the shared wallet');
    assert.equal((await api('GET', '/api/wallets', null, tok2)).j.length, 3, 'staff2 now has three: two assigned and the shared one');
    r = await api('POST', '/api/transactions', { wallet_id: w1, type: 'withdraw', amount: 100 }, tok1);
    assert.equal(r.s, 403, 'old owner can no longer record on it');

    // one staff member can hold several wallets (the case above), and a wallet can go back to the shop
    r = await api('PUT', `/api/wallets/${w2}`, { name: 'محفظة تاني', number: '', daily_limit: 60000, monthly_limit: 200000, active: true, user_id: null }, ownerA);
    assert.equal(r.s, 200);
    assert.equal((await api('GET', '/api/wallets', null, tok2)).j.length, 3, 'w2 went back to the shop, so it stays visible as shared');
    assert.equal((await api('GET', '/api/wallets', null, ownerA)).j.length, 3);

    // a user from another shop cannot be assigned
    await mkOwner('محل ب', 'مالك ب', 'ownerb', 'secret123');
    r = await api('POST', '/api/login', { username: 'ownerb', password: 'secret123' }); const ownerB = r.j.token;
    const usersB = (await api('GET', '/api/users', null, ownerB)).j;
    r = await api('POST', '/api/wallets', { name: 'غريب', provider: 'فوري', user_id: usersB[0].id }, ownerB);
    assert.equal(r.s, 200, 'shop B may assign its own owner row');
    r = await api('POST', '/api/wallets', { name: 'تسريب', provider: 'فوري', user_id: s1 }, ownerB);
    assert.equal(r.s, 400, 'cannot assign another shop user');

    // cross-shop: B never sees A's wallets and cannot edit them
    assert.equal((await api('GET', '/api/wallets', null, ownerB)).j.length, 1);
    r = await api('PUT', `/api/wallets/${w1}`, { name: 'hack', daily_limit: 1, monthly_limit: 1, active: false, user_id: null }, ownerB);
    assert.equal(r.s, 404, 'other shop wallet is not found');
    r = await api('POST', '/api/transactions', { wallet_id: w1, type: 'withdraw', amount: 10 }, ownerB);
    assert.equal(r.s, 400, 'other shop wallet is not usable');

    // per-staff report
    const rep = (await api('GET', '/api/report', null, ownerA)).j;
    assert(Array.isArray(rep.by_staff), 'report has by_staff');
    const row = rep.by_staff.find((x) => x.name === 'موظف أول');
    // two operations: their own wallet (commission 10) and the shared wallet (no commission)
    assert(row && row.n === 2 && Number(row.commission) === 10, 'staff commission row: ' + JSON.stringify(row));

    // export carries the assignee, restore still accepts the file
    const ex = await fetch(B + '/api/export/full.json', { headers: { authorization: 'Bearer ' + ownerA } }).then((x) => x.json());
    assert(ex.wallets.some((w) => w.staff === 'موظف تاني'), 'export names the wallet owner');
    const rr = await api('POST', '/api/restore?confirm=REPLACE', ex, ownerA);
    assert.equal(rr.s, 200, 'restore of a file with the staff column still works: ' + JSON.stringify(rr.j).slice(0, 200));

    // a shop with an admin only (no staff) keeps full permissions
    r = await api('POST', '/api/wallets', { name: 'محفظة المالك', provider: 'فوري', balance: 2000 }, ownerB);
    const wb = r.j.id;
    r = await api('POST', '/api/transactions', { wallet_id: wb, type: 'withdraw', amount: 500, commission: 5 }, ownerB);
    assert.equal(r.s, 200, 'owner-only shop records normally');
    r = await api('POST', `/api/transactions/${r.j.id}/void`, null, ownerB);
    assert.equal(r.s, 200, 'owner-only shop can void');
    d = (await api('GET', '/api/dashboard', null, ownerB)).j;
    assert.equal(d.wallets_n, 2); assert(d.cash !== null, 'owner still sees the cash figure');

    console.log('test-wallets: all assertions passed');
  } finally {
    srv.close();
  }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
