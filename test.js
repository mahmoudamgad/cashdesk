const assert = require('assert');
process.env.PORT = 3917;
const { start } = require('./server.js');
const B = 'http://localhost:3917';
let tok = '';
const api = async (m, p, body, t = tok) => {
  const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json() };
};
(async () => {
  const srv = await start();
  let r = await api('POST', '/api/signup', { shop: 'محل النور', name: 'محمود', username: 'owner1', password: 'secret123' });
  assert.equal(r.s, 200); tok = r.j.token; const ownerTok = tok;
  r = await api('POST', '/api/wallets', { name: 'فودافون 1', provider: 'فودافون كاش', number: '01000000000', balance: 10000, daily_limit: 60000, monthly_limit: 200000 });
  const w = r.j.id; assert(w);
  r = await api('POST', '/api/wallets', { name: 'صغيرة', provider: 'اورنج', balance: 1000, daily_limit: 500, monthly_limit: 1000 });
  const w2 = r.j.id;
  await api('PUT', '/api/shop', { name: 'محل النور', opening_cash: 5000 });
  // withdraw 1000 comm 10: wallet +1000, cash -990
  r = await api('POST', '/api/transactions', { wallet_id: w, type: 'withdraw', amount: 1000, commission: 10 }); assert.equal(r.s, 200);
  // deposit 2000 comm 20: wallet -2000, cash +2020
  r = await api('POST', '/api/transactions', { wallet_id: w, type: 'transfer', amount: 2000, commission: 20 }); assert.equal(r.s, 200);
  const tid = r.j.id;
  r = await api('GET', '/api/wallets'); let a = r.j.find((x) => x.id === w);
  assert.equal(a.balance, 9000); assert.equal(a.in_day, 1000); assert.equal(a.out_day, 2000);
  r = await api('GET', '/api/dashboard'); assert.equal(r.j.cash, 5000 - 990 + 2020); assert.equal(r.j.today.commission, 30);
  // limit
  r = await api('POST', '/api/transactions', { wallet_id: w2, type: 'deposit', amount: 600, commission: 5 }); assert.equal(r.s, 409); assert.equal(r.j.code, 'limit');
  r = await api('POST', '/api/transactions', { wallet_id: w2, type: 'deposit', amount: 2000, commission: 5 }); assert.equal(r.s, 409);
  r = await api('POST', '/api/transactions', { wallet_id: w2, type: 'deposit', amount: 600, commission: 5, force: true }); assert.equal(r.s, 200);
  // staff
  r = await api('POST', '/api/users', { name: 'موظف', username: 'staff1', password: 'staff123' }); assert.equal(r.s, 200);
  // a staff member only uses the wallets assigned to them, so give staff1 the second wallet
  const staffId = (await api('GET', '/api/users')).j.find((u) => u.username === 'staff1').id;
  const w2row = (await api('GET', '/api/wallets')).j.find((w) => w.id === w2);
  r = await api('PUT', `/api/wallets/${w2}`, { name: w2row.name, number: w2row.number, daily_limit: w2row.daily_limit, monthly_limit: w2row.monthly_limit, active: true, user_id: staffId });
  assert.equal(r.s, 200, 'assign the wallet to the staff member: ' + JSON.stringify(r.j));
  r = await api('POST', '/api/login', { username: 'staff1', password: 'staff123' }); tok = r.j.token;
  r = await api('POST', `/api/transactions/${tid}/void`); assert.equal(r.s, 403);
  r = await api('POST', '/api/transactions', { wallet_id: w2, type: 'deposit', amount: 100, commission: 1, force: true }); assert.equal(r.s, 409); // staff cannot force
  r = await api('GET', '/api/report'); assert.equal(r.s, 403);
  r = await api('GET', '/api/dashboard'); assert.equal(r.j.cash, null);
  r = await api('POST', '/api/login', { username: 'staff1', password: 'bad' }, ''); assert.equal(r.s, 401);
  tok = ownerTok;
  // void
  r = await api('POST', `/api/transactions/${tid}/void`); assert.equal(r.s, 200);
  r = await api('POST', `/api/transactions/${tid}/void`); assert.equal(r.s, 400);
  r = await api('GET', '/api/wallets'); assert.equal(r.j.find((x) => x.id === w).balance, 11000);
  // debts
  r = await api('POST', '/api/customers', { name: 'أحمد', phone: '0111' }); const c = r.j.id;
  await api('POST', `/api/customers/${c}/debts`, { kind: 'debt', amount: 500 });
  r = await api('POST', `/api/customers/${c}/debts`, { kind: 'payment', amount: 700 }); assert.equal(r.s, 400);
  await api('POST', `/api/customers/${c}/debts`, { kind: 'payment', amount: 200 });
  r = await api('GET', '/api/customers'); assert.equal(r.j[0].balance, 300);
  // expenses + report
  await api('POST', '/api/expenses', { title: 'إيجار', amount: 10 });
  r = await api('GET', '/api/report'); assert.equal(r.j.commission, 15); assert.equal(r.j.expenses, 10); assert.equal(r.j.profit, 5);
  r = await api('GET', '/api/report?range=month'); assert.equal(r.s, 200);
  // plans
  r = await api('POST', '/api/plans', { customer_id: c, item: 'موبايل', total: 10000, down_payment: 1000, months: 3, first_due: '2026-12-31' }); assert.equal(r.s, 200);
  const pid = r.j.id; r = await api('GET', `/api/plans/${pid}`);
  assert.deepEqual(r.j.items.map((i) => [i.due_date, i.amount]), [['2026-12-31', 3000], ['2027-01-31', 3000], ['2027-02-28', 3000]]);
  r = await api('POST', `/api/plans/${pid}/pay`, { amount: 3500 }); assert.equal(r.s, 200);
  r = await api('GET', `/api/plans/${pid}`); assert.deepEqual(r.j.items.map((i) => i.paid), [3000, 500, 0]);
  r = await api('POST', `/api/plans/${pid}/pay`, { amount: 99999 }); assert.equal(r.s, 400);
  r = await api('GET', '/api/plans'); assert.equal(r.j[0].remaining, 5500);
  // ---- extra: machines, shortages, repairs, products/sales ----
  tok = ownerTok;
  const cash0 = (await api('GET', '/api/dashboard')).j.cash;
  r = await api('POST', '/api/machines', { name: 'فوري 1', provider: 'فوري', balance: 0 }); const m = r.j.id; assert(m);
  r = await api('POST', '/api/machine-ops', { machine_id: m, kind: 'topup', amount: 5000 }); assert.equal(r.s, 200);
  r = await api('POST', '/api/machine-ops', { machine_id: m, kind: 'service', amount: 600, fee: 8 }); assert.equal(r.s, 200); const mo = r.j.id;
  r = await api('POST', '/api/machine-ops', { machine_id: m, kind: 'service', amount: 9000, fee: 8 }); assert.equal(r.s, 409);
  r = await api('GET', '/api/machines'); assert.equal(r.j[0].balance, 4400); assert.equal(r.j[0].fee_today, 8);
  r = await api('GET', '/api/dashboard'); assert.equal(r.j.cash, cash0 - 5000 + 608); assert.equal(r.j.extra.machines_total, 4400);
  r = await api('POST', `/api/machine-ops/${mo}/void`); assert.equal(r.s, 200);
  r = await api('GET', '/api/machines'); assert.equal(r.j[0].balance, 5000);
  r = await api('POST', '/api/machine-ops', { machine_id: m, kind: 'service', amount: 100, fee: 5 }); assert.equal(r.s, 200);
  r = await api('POST', '/api/shortages', { item: 'شاحن تايب سي', qty: 10, supplier: 'الأمل' }); assert.equal(r.s, 200); const sh = r.j.id;
  r = await api('PUT', `/api/shortages/${sh}`, { status: 'ordered' }); assert.equal(r.s, 200);
  r = await api('PUT', `/api/shortages/${sh}`, { status: 'bogus' }); assert.equal(r.s, 400);
  r = await api('GET', '/api/shortages'); assert.equal(r.j[0].status, 'ordered');
  r = await api('POST', '/api/repairs', { device: 'سامسونج A12', customer_name: 'علي', phone: '0100', issue: 'شاشة', price: 800, deposit: 200 }); const rp = r.j.id;
  r = await api('PUT', `/api/repairs/${rp}`, { status: 'delivered', cost: 300 }); assert.equal(r.s, 200);
  r = await api('PUT', `/api/repairs/${rp}`, { status: 'ready' }); assert.equal(r.s, 400);
  { const c1 = (await api('GET', '/api/dashboard')).j.cash; await api('POST', '/api/repairs', { device: 'x', price: 100, deposit: 40 }); assert.equal((await api('GET', '/api/dashboard')).j.cash, c1 + 40); }
  r = await api('POST', '/api/products', { name: 'كفر', price: 50, cost: 30, stock: 10, min_stock: 3 }); const pr = r.j.id; assert(pr);
  r = await api('POST', '/api/sales', { product_id: pr, qty: 12 }); assert.equal(r.s, 409);
  r = await api('POST', '/api/sales', { product_id: pr, qty: 8 }); assert.equal(r.s, 200); assert.equal(r.j.total, 400); const sl = r.j.id;
  r = await api('POST', '/api/sales', { product_id: pr, qty: 1, credit: true }); assert.equal(r.s, 400);
  r = await api('POST', '/api/sales', { product_id: pr, qty: 1, credit: true, customer_id: c }); assert.equal(r.s, 200);
  r = await api('GET', '/api/customers'); assert.equal(r.j.find((x) => x.id === c).balance, 350);
  r = await api('GET', '/api/dashboard'); assert.equal(r.j.extra.low_stock, 1);
  r = await api('GET', '/api/report'); assert.equal(r.j.machine_fees, 5); assert.equal(r.j.sales_profit, 9 * 20); assert.equal(r.j.repairs_profit, 500);
  assert.equal(r.j.profit, 5 + 5 + 180 + 500 - 0); // wallet commission 15 - expenses 10 = 5
  r = await api('POST', `/api/sales/${sl}/void`); assert.equal(r.s, 200);
  r = await api('GET', '/api/products'); assert.equal(r.j[0].stock, 9);
  r = await api('POST', `/api/products/${pr}/restock`, { qty: 5, unit_cost: 32, paid_cash: true }); assert.equal(r.s, 200);
  r = await api('GET', '/api/products'); assert.equal(r.j[0].stock, 14); assert.equal(r.j[0].cost, 32);
  tok = ownerTok;
  r = await api('POST', '/api/users', { name: 'م2', username: 'staff9', password: 'staff123' }); r = await api('POST', '/api/login', { username: 'staff9', password: 'staff123' }); tok = r.j.token;
  r = await api('POST', '/api/products', { name: 'x', price: 1 }); assert.equal(r.s, 403);
  r = await api('POST', '/api/sales', { product_id: pr, qty: 1, unit_price: 5 }); assert.equal(r.s, 403);
  r = await api('POST', '/api/machine-ops/1/void'); assert.equal(r.s, 403);
  r = await api('POST', '/api/sales', { product_id: pr, qty: 1 }); assert.equal(r.s, 200);
  tok = ownerTok;
  // isolation: other shop
  await require('./testutil').mkOwner('تاني', 'س', 'owner2', 'secret456'); r = await api('POST', '/api/login', { username: 'owner2', password: 'secret456' }); tok = r.j.token;
  r = await api('GET', '/api/wallets'); assert.equal(r.j.length, 0);
  r = await api('POST', '/api/machine-ops', { machine_id: m, kind: 'topup', amount: 5 }); assert.equal(r.s, 400);
  r = await api('POST', `/api/products/${pr}/restock`, { qty: 1 }); assert.equal(r.s, 404);
  r = await api('POST', '/api/transactions', { wallet_id: w, type: 'withdraw', amount: 5 }); assert.equal(r.s, 400);
  r = await api('GET', `/api/plans/${pid}`); assert.equal(r.s, 404);
  console.log('ALL TESTS PASSED'); srv.close(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
