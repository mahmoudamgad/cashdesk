'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 2 }).format(n || 0);
const fdate = (d) => new Date(d).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' });
const ftime = (d) => new Date(d).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
const TYPES = { withdraw: ['سحب', '⬇️'], deposit: ['إيداع', '⬆️'], transfer: ['تحويل', '↗️'] };
const state = { token: localStorage.getItem('cd_token'), me: null, wallets: [], tab: 'home', sub: 'debts' };

async function api(method, path, body) {
  const r = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (state.token || '') }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && state.token) { logout(); throw new Error(j.error || 'سجل دخول'); }
  if (!r.ok) { const e = new Error(j.error || 'حصل خطأ'); e.code = j.code; throw e; }
  return j;
}
function toast(m, err) { const t = $('#toast'); t.textContent = m; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800); }
function logout() { localStorage.removeItem('cd_token'); state.token = null; state.me = null; render(); }
const isOwner = () => state.me && state.me.user.role === 'owner';
function sheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="sheet">${html}</div>`; s.hidden = false; s.onclick = (e) => { if (e.target === s) closeSheet(); }; }
function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; }
const val = (id) => document.getElementById(id).value;
async function act(fn, okMsg) { try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, true); } }

// ---------- auth screen ----------
function authView(mode = 'login') {
  $('#app').innerHTML = `<div class="auth"><h1>💸 دفتر الكاش</h1><p style="color:var(--mut);margin:0 0 18px">إدارة محل المحافظ الإلكترونية: عمليات، حدود، ديون، أقساط وتقارير.</p>
  <div class="seg" style="margin:0 0 6px"><button id="m1" class="${mode === 'login' ? 'on' : ''}">دخول</button><button id="m2" class="${mode === 'signup' ? 'on' : ''}">محل جديد</button></div>
  ${mode === 'signup' ? `<label>اسم المحل</label><input id="shop"><label>اسمك</label><input id="name">` : ''}
  <label>اسم المستخدم (إنجليزي)</label><input id="u" autocapitalize="off" autocomplete="username">
  <label>كلمة السر</label><input id="p" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
  <div style="margin-top:20px"><button class="btn" id="go">${mode === 'login' ? 'دخول' : 'إنشاء المحل'}</button></div></div>`;
  $('#m1').onclick = () => authView('login'); $('#m2').onclick = () => authView('signup');
  const go = () => act(async () => {
    const body = { username: val('u'), password: val('p') };
    if (mode === 'signup') { body.shop = val('shop'); body.name = val('name'); }
    const r = await api('POST', mode === 'login' ? '/login' : '/signup', body);
    state.token = r.token; localStorage.setItem('cd_token', r.token); state.tab = 'home'; await render();
  });
  $('#go').onclick = go; $('#p').onkeydown = (e) => { if (e.key === 'Enter') go(); };
}

// ---------- shell ----------
async function render() {
  if (!state.token) return authView();
  try { state.me = await api('GET', '/me'); } catch { return authView(); }
  const tabs = [['home', '🏠', 'الرئيسية'], ['wallets', '👛', 'المحافظ'], ['new', '＋', ''], ['people', '📒', 'الديون'], ['more', '☰', 'المزيد']];
  $('#app').innerHTML = `<div id="view"></div><nav class="nav">${tabs.map(([k, i, l]) => `<a data-k="${k}" class="${state.tab === k ? 'on' : ''} ${k === 'new' ? 'plus' : ''}"><span>${i}</span>${l}</a>`).join('')}</nav>`;
  document.querySelectorAll('.nav a').forEach((a) => (a.onclick = () => (a.dataset.k === 'new' ? txSheet() : ((state.tab = a.dataset.k), render()))));
  const v = { home: homeView, wallets: walletsView, people: peopleView, more: moreView }[state.tab];
  await v().catch((e) => ($('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`));
}

// ---------- home ----------
async function homeView() {
  const [d, tx] = await Promise.all([api('GET', '/dashboard'), api('GET', '/transactions?limit=8')]);
  $('#view').innerHTML = `<div class="hero"><div class="row"><div><small>أهلا ${esc(state.me.user.name)}</small><h1>${esc(state.me.shop.name)}</h1></div><span class="pill" style="background:rgba(255,255,255,.2);color:#fff">${isOwner() ? 'مالك' : 'موظف'}</span></div></div>
  <div class="pull"><div class="card"><small style="color:var(--mut)">إجمالي أرصدة المحافظ</small><div class="big">${money(d.wallets_total)} <small style="font-size:15px">ج.م</small></div>
    ${d.cash != null ? `<div class="kv"><span>رصيد الدرج (كاش)</span><b>${money(d.cash)} ج</b></div>` : ''}</div>
  <div class="grid2" style="margin-bottom:14px"><div class="stat"><span>عمليات اليوم</span><b>${d.today.n}</b></div><div class="stat"><span>عمولة اليوم</span><b class="pos">${money(d.today.commission)}</b></div>
  <div class="stat"><span>ديون العملاء</span><b>${money(d.debts_owed)}</b></div><div class="stat"><span>أقساط متأخرة</span><b class="${d.installments.overdue > 0 ? 'neg' : ''}">${money(d.installments.overdue)}</b></div></div></div>
  <h2>آخر العمليات</h2><div class="list">${txList(tx) || '<div class="empty">لسه مفيش عمليات. اضغط ＋ لتسجيل أول عملية.</div>'}</div>`;
  bindVoid();
}
function txList(tx) {
  return tx.map((t) => `<div class="item" style="${t.voided ? 'opacity:.45' : ''}"><div class="ico">${TYPES[t.type][1]}</div><div class="t"><b>${TYPES[t.type][0]} · ${esc(t.wallet)}</b><small>${ftime(t.created_at)} · ${esc(t.by || '')}${t.customer_phone ? ' · ' + esc(t.customer_phone) : ''}${t.voided ? ' · ملغية' : ''}</small></div>
  <div style="text-align:left"><div class="amt">${money(t.amount)}</div><small class="pos">+${money(t.commission)}</small>${isOwner() && !t.voided ? `<br><a data-void="${t.id}" style="color:var(--red);font-size:12px;cursor:pointer">إلغاء</a>` : ''}</div></div>`).join('');
}
function bindVoid() {
  document.querySelectorAll('[data-void]').forEach((a) => (a.onclick = () => { if (confirm('إلغاء العملية وتعديل رصيد المحفظة؟')) act(async () => { await api('POST', `/transactions/${a.dataset.void}/void`); await render(); }, 'تم الإلغاء'); }));
}

// ---------- new transaction ----------
async function txSheet(pre = {}) {
  state.wallets = (await api('GET', '/wallets')).filter((w) => w.active);
  if (!state.wallets.length) { toast(isOwner() ? 'أضف محفظة الأول من تبويب المحافظ' : 'مفيش محافظ، اطلب من المالك يضيف', true); return; }
  let type = pre.type || 'withdraw';
  const draw = () => {
    sheet(`<h3>عملية جديدة</h3><div class="types">${Object.entries(TYPES).map(([k, [l, i]]) => `<button data-t="${k}" class="${type === k ? 'on' : ''}">${i}<br>${l}</button>`).join('')}</div>
    <label>المحفظة</label><select id="w">${state.wallets.map((w) => `<option value="${w.id}">${esc(w.name)} · ${money(w.balance)} ج</option>`).join('')}</select>
    <div class="grid2"><div><label>المبلغ</label><input id="a" type="number" inputmode="decimal" min="0"></div><div><label>العمولة</label><input id="c" type="number" inputmode="decimal" min="0" value="0"></div></div>
    <label>رقم العميل (اختياري)</label><input id="ph" inputmode="tel"><label>ملاحظة (اختياري)</label><input id="n">
    <div class="hint" id="sum"></div><div style="margin-top:16px;display:grid;gap:8px"><button class="btn" id="save">تسجيل العملية</button></div>`);
    document.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { type = b.dataset.t; draw(); }));
    const upd = () => { const a = +val('a') || 0, c = +val('c') || 0; $('#sum').textContent = type === 'withdraw' ? `الكاش اللي هتدفعه للعميل: ${money(a - c)} ج (المبلغ ناقص العمولة)` : `الكاش اللي هتستلمه من العميل: ${money(a + c)} ج (المبلغ زائد العمولة)`; };
    $('#a').oninput = upd; $('#c').oninput = upd; upd();
    $('#save').onclick = () => send(false);
  };
  const send = (force) => act(async () => {
    try {
      await api('POST', '/transactions', { type, wallet_id: +val('w'), amount: val('a'), commission: val('c'), customer_phone: val('ph'), note: val('n'), force });
    } catch (e) {
      if ((e.code === 'limit' || e.code === 'balance') && isOwner() && confirm(e.message + '\nتسجيل العملية رغم كده؟')) return send(true);
      throw e;
    }
    closeSheet(); await render();
  }, 'تم تسجيل العملية');
  draw();
}

// ---------- wallets ----------
const pct = (u, l) => Math.min(100, l ? (u / l) * 100 : 0);
const bar = (u, l) => { const p = pct(u, l); return `<div class="bar"><i class="${p >= 100 ? 'full' : p >= 80 ? 'warn' : ''}" style="width:${p}%"></i></div>`; };
async function walletsView() {
  const ws = await api('GET', '/wallets');
  $('#view').innerHTML = `<div class="pad"><h2 style="margin:8px 0 12px">المحافظ</h2></div>${isOwner() ? '<div class="fab"><button class="btn" id="addw">＋ إضافة محفظة</button></div>' : ''}
  <div class="list">${ws.map((w) => `<div class="card" style="${w.active ? '' : 'opacity:.55'}"><div style="display:flex;justify-content:space-between;align-items:center"><div><b>${esc(w.name)}</b><br><small style="color:var(--mut)">${esc(w.provider)} ${esc(w.number || '')}</small></div><div class="big" style="font-size:22px">${money(w.balance)}</div></div>
  <div style="margin-top:12px"><div class="lim"><span>وارد اليوم (سحب)</span><span>${money(w.in_day)} من ${money(w.daily_limit)}</span></div>${bar(w.in_day, w.daily_limit)}
  <div class="lim"><span>صادر اليوم (إيداع وتحويل)</span><span>${money(w.out_day)} من ${money(w.daily_limit)}</span></div>${bar(w.out_day, w.daily_limit)}
  <div class="lim"><span>وارد الشهر</span><span>${money(w.in_month)} من ${money(w.monthly_limit)}</span></div>${bar(w.in_month, w.monthly_limit)}
  <div class="lim"><span>صادر الشهر</span><span>${money(w.out_month)} من ${money(w.monthly_limit)}</span></div>${bar(w.out_month, w.monthly_limit)}</div>
  ${isOwner() ? `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn sec sm" data-edit="${w.id}">تعديل</button><button class="btn sec sm" data-adj="${w.id}">جرد الرصيد</button></div>` : ''}</div>`).join('') || '<div class="empty">مفيش محافظ لسه.</div>'}</div>`;
  if (isOwner()) {
    $('#addw').onclick = () => walletForm();
    document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => walletForm(ws.find((w) => w.id == b.dataset.edit))));
    document.querySelectorAll('[data-adj]').forEach((b) => (b.onclick = () => { const w = ws.find((x) => x.id == b.dataset.adj); const v = prompt(`الرصيد الفعلي لمحفظة ${w.name}`, w.balance); if (v !== null) act(async () => { await api('POST', `/wallets/${w.id}/adjust`, { balance: v }); await render(); }, 'تم تعديل الرصيد'); }));
  }
}
function walletForm(w) {
  sheet(`<h3>${w ? 'تعديل محفظة' : 'محفظة جديدة'}</h3><label>الاسم</label><input id="wn" value="${esc(w?.name || '')}" placeholder="فودافون كاش 1">
  ${w ? '' : `<label>الشركة</label><select id="wp"><option>فودافون كاش</option><option>اتصالات كاش</option><option>اورنج كاش</option><option>وي باي</option><option>انستا باي</option><option>فوري</option><option>أخرى</option></select>`}
  <label>رقم المحفظة</label><input id="wnum" inputmode="tel" value="${esc(w?.number || '')}">
  ${w ? '' : '<label>الرصيد الحالي</label><input id="wb" type="number" value="0">'}
  <div class="grid2"><div><label>الحد اليومي</label><input id="wd" type="number" value="${w?.daily_limit ?? 60000}"></div><div><label>الحد الشهري</label><input id="wm" type="number" value="${w?.monthly_limit ?? 200000}"></div></div>
  ${w ? `<label>الحالة</label><select id="wa"><option value="1">شغالة</option><option value="0" ${w.active ? '' : 'selected'}>موقوفة</option></select>` : ''}
  <div style="margin-top:16px"><button class="btn" id="sv">حفظ</button></div>`);
  $('#sv').onclick = () => act(async () => {
    if (w) await api('PUT', `/wallets/${w.id}`, { name: val('wn'), number: val('wnum'), daily_limit: val('wd'), monthly_limit: val('wm'), active: val('wa') === '1' });
    else await api('POST', '/wallets', { name: val('wn'), provider: val('wp'), number: val('wnum'), balance: val('wb'), daily_limit: val('wd'), monthly_limit: val('wm') });
    closeSheet(); await render();
  }, 'تم الحفظ');
}

// ---------- debts & installments ----------
async function peopleView() {
  $('#view').innerHTML = `<div class="pad"><h2 style="margin:8px 0 12px">الديون والأقساط</h2></div><div class="seg"><button data-s="debts" class="${state.sub === 'debts' ? 'on' : ''}">ديون العملاء</button><button data-s="plans" class="${state.sub === 'plans' ? 'on' : ''}">الأقساط</button></div><div id="sub"></div>`;
  document.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { state.sub = b.dataset.s; peopleView(); }));
  state.sub === 'debts' ? debtsView() : plansView();
}
async function debtsView() {
  const cs = await api('GET', '/customers');
  $('#sub').innerHTML = `<div class="fab"><button class="btn" id="addc">＋ عميل جديد</button></div><div class="list">${cs.map((c) => `<div class="item" data-c="${c.id}" style="cursor:pointer"><div class="ico">👤</div><div class="t"><b>${esc(c.name)}</b><small>${esc(c.phone || '')}</small></div><div class="amt ${c.balance > 0 ? 'neg' : ''}">${c.balance > 0 ? money(c.balance) : 'خالص'}</div></div>`).join('') || '<div class="empty">مفيش عملاء لسه.</div>'}</div>`;
  $('#addc').onclick = () => { sheet(`<h3>عميل جديد</h3><label>الاسم</label><input id="cn"><label>الموبايل</label><input id="cp" inputmode="tel"><div style="margin-top:16px"><button class="btn" id="sv">حفظ</button></div>`); $('#sv').onclick = () => act(async () => { await api('POST', '/customers', { name: val('cn'), phone: val('cp') }); closeSheet(); debtsView(); }, 'تم'); };
  document.querySelectorAll('[data-c]').forEach((el) => (el.onclick = () => customerSheet(el.dataset.c)));
}
async function customerSheet(id) {
  const c = await api('GET', `/customers/${id}/debts`);
  const bal = c.entries.reduce((s, e) => s + (e.kind === 'debt' ? e.amount : -e.amount), 0);
  sheet(`<h3>${esc(c.name)}</h3><div class="big ${bal > 0 ? 'neg' : 'pos'}">${bal > 0 ? money(bal) + ' ج عليه' : 'خالص'}</div>
  <div class="grid2" style="margin:12px 0"><button class="btn red" id="ad">＋ دين</button><button class="btn sec" id="ap">＋ سداد</button></div>
  ${c.entries.map((e) => `<div class="kv"><span>${e.kind === 'debt' ? 'دين' : 'سداد'} · ${fdate(e.created_at)} ${esc(e.note || '')}</span><b class="${e.kind === 'debt' ? 'neg' : 'pos'}">${money(e.amount)}</b></div>`).join('')}`);
  const add = (kind) => { const a = prompt(kind === 'debt' ? 'مبلغ الدين' : 'مبلغ السداد'); if (a) act(async () => { await api('POST', `/customers/${id}/debts`, { kind, amount: a }); await customerSheet(id); debtsView(); }, 'تم'); };
  $('#ad').onclick = () => add('debt'); $('#ap').onclick = () => add('payment');
}
async function plansView() {
  const ps = await api('GET', '/plans');
  $('#sub').innerHTML = `<div class="fab"><button class="btn" id="addp">＋ خطة تقسيط</button></div><div class="list">${ps.map((p) => `<div class="item" data-p="${p.id}" style="cursor:pointer"><div class="ico">🗓️</div><div class="t"><b>${esc(p.customer)} · ${esc(p.item)}</b><small>${p.remaining > 0 ? 'القسط الجاي ' + fdate(p.next_due) : 'مسددة'}</small></div><div style="text-align:left"><div class="amt">${money(p.remaining)}</div>${p.overdue > 0 ? `<span class="pill red">متأخر ${money(p.overdue)}</span>` : p.remaining == 0 ? '<span class="pill">خالص</span>' : ''}</div></div>`).join('') || '<div class="empty">مفيش أقساط لسه.</div>'}</div>`;
  $('#addp').onclick = planForm;
  document.querySelectorAll('[data-p]').forEach((el) => (el.onclick = () => planSheet(el.dataset.p)));
}
async function planForm() {
  const cs = await api('GET', '/customers');
  if (!cs.length) return toast('أضف عميل الأول', true);
  const d = new Date(); d.setMonth(d.getMonth() + 1);
  sheet(`<h3>خطة تقسيط جديدة</h3><label>العميل</label><select id="pc">${cs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
  <label>الصنف</label><input id="pi"><div class="grid2"><div><label>الإجمالي</label><input id="pt" type="number"></div><div><label>المقدم</label><input id="pd" type="number" value="0"></div>
  <div><label>عدد الشهور</label><input id="pm" type="number" value="6"></div><div><label>أول قسط</label><input id="pf" type="date" value="${d.toISOString().slice(0, 10)}"></div></div>
  <div class="hint" id="ps"></div><div style="margin-top:16px"><button class="btn" id="sv">إنشاء</button></div>`);
  const upd = () => { const m = +val('pm') || 1; $('#ps').textContent = `القسط الشهري ≈ ${money(((+val('pt') || 0) - (+val('pd') || 0)) / m)} ج`; };
  ['pt', 'pd', 'pm'].forEach((i) => ($('#' + i).oninput = upd));
  $('#sv').onclick = () => act(async () => { await api('POST', '/plans', { customer_id: +val('pc'), item: val('pi'), total: val('pt'), down_payment: val('pd'), months: val('pm'), first_due: val('pf') }); closeSheet(); plansView(); }, 'تم إنشاء الخطة');
}
async function planSheet(id) {
  const p = await api('GET', `/plans/${id}`);
  const today = new Date().toISOString().slice(0, 10), rem = p.items.reduce((s, i) => s + i.amount - i.paid, 0);
  sheet(`<h3>${esc(p.customer)} · ${esc(p.item)}</h3><div class="kv"><span>الإجمالي / المقدم</span><b>${money(p.total)} / ${money(p.down_payment)}</b></div><div class="kv"><span>المتبقي</span><b class="${rem > 0 ? 'neg' : 'pos'}">${money(rem)}</b></div>
  ${p.items.map((i, n) => `<div class="kv"><span>قسط ${n + 1} · ${i.due_date}</span><span>${money(i.paid)} / ${money(i.amount)} ${i.paid >= i.amount ? '<span class="pill">مدفوع</span>' : i.due_date < today ? '<span class="pill red">متأخر</span>' : '<span class="pill gray">قادم</span>'}</span></div>`).join('')}
  ${rem > 0 ? '<div style="margin-top:14px"><button class="btn" id="pp">تسجيل دفعة</button></div>' : ''}`);
  const b = $('#pp'); if (b) b.onclick = () => { const a = prompt('المبلغ المدفوع (بيتوزع على أقدم الأقساط)'); if (a) act(async () => { await api('POST', `/plans/${id}/pay`, { amount: a }); await planSheet(id); plansView(); }, 'تم تسجيل الدفعة'); };
}

// ---------- more ----------
async function moreView() {
  const o = isOwner();
  $('#view').innerHTML = `<div class="pad"><h2 style="margin:8px 0 12px">المزيد</h2></div><div class="list">
  <div class="item" data-m="expenses" style="cursor:pointer"><div class="ico">🧾</div><div class="t"><b>المصروفات</b><small>سجل مصروفات المحل</small></div></div>
  ${o ? `<div class="item" data-m="report" style="cursor:pointer"><div class="ico">📊</div><div class="t"><b>التقارير والأرباح</b><small>يومي وشهري</small></div></div>
  <div class="item" data-m="staff" style="cursor:pointer"><div class="ico">🧑‍💼</div><div class="t"><b>الكاشير والموظفين</b><small>إضافة وإيقاف</small></div></div>
  <div class="item" data-m="shop" style="cursor:pointer"><div class="ico">⚙️</div><div class="t"><b>إعدادات المحل</b><small>الاسم ورصيد الدرج الافتتاحي</small></div></div>` : ''}
  <div class="item" data-m="out" style="cursor:pointer"><div class="ico">🚪</div><div class="t"><b>تسجيل خروج</b></div></div></div>`;
  document.querySelectorAll('[data-m]').forEach((el) => (el.onclick = () => ({ expenses: expensesSheet, report: () => reportSheet('day'), staff: staffSheet, shop: shopSheet, out: logout }[el.dataset.m]())));
}
async function expensesSheet() {
  const list = isOwner() ? await api('GET', '/expenses') : [];
  sheet(`<h3>المصروفات</h3><label>البند</label><input id="et" placeholder="إيجار، كهرباء، شاي..."><div class="grid2"><div><label>المبلغ</label><input id="ea" type="number"></div><div><label>التصنيف</label><input id="ec"></div></div>
  <div style="margin:14px 0"><button class="btn" id="sv">إضافة مصروف</button></div>${list.map((e) => `<div class="kv"><span>${esc(e.title)} · ${fdate(e.created_at)}</span><span><b>${money(e.amount)}</b> <a data-del="${e.id}" style="color:var(--red);cursor:pointer">حذف</a></span></div>`).join('')}`);
  $('#sv').onclick = () => act(async () => { await api('POST', '/expenses', { title: val('et'), amount: val('ea'), category: val('ec') }); await expensesSheet(); }, 'تم');
  document.querySelectorAll('[data-del]').forEach((a) => (a.onclick = () => confirm('حذف المصروف؟') && act(async () => { await api('DELETE', `/expenses/${a.dataset.del}`); await expensesSheet(); })));
}
async function reportSheet(range) {
  const r = await api('GET', `/report?range=${range}`);
  sheet(`<h3>تقرير ${range === 'day' ? 'اليوم' : 'الشهر'}</h3><div class="seg" style="margin:10px 0"><button data-r="day" class="${range === 'day' ? 'on' : ''}">اليوم</button><button data-r="month" class="${range === 'month' ? 'on' : ''}">الشهر</button></div>
  ${r.by_type.map((t) => `<div class="kv"><span>${TYPES[t.type][0]} (${t.n} عملية)</span><span>${money(t.volume)} · عمولة ${money(t.commission)}</span></div>`).join('') || '<div class="empty">لا عمليات</div>'}
  <div class="kv"><span>إجمالي العمولات</span><b class="pos">${money(r.commission)}</b></div><div class="kv"><span>المصروفات</span><b class="neg">${money(r.expenses)}</b></div>
  <div class="kv"><span><b>صافي الربح</b></span><b class="${r.profit >= 0 ? 'pos' : 'neg'}" style="font-size:20px">${money(r.profit)} ج</b></div>
  ${r.by_wallet.length ? '<h3 style="margin-top:16px">العمولة حسب المحفظة</h3>' + r.by_wallet.map((w) => `<div class="kv"><span>${esc(w.name)} (${w.n})</span><b>${money(w.commission)}</b></div>`).join('') : ''}
  <div class="hint">الربح = العمولات المسجلة ناقص المصروفات. مش بيشمل أرباح البيع بالتقسيط.</div>`);
  document.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => reportSheet(b.dataset.r)));
}
async function staffSheet() {
  const us = await api('GET', '/users');
  sheet(`<h3>الكاشير والموظفين</h3>${us.map((u) => `<div class="kv"><span>${esc(u.name)} <small>(${esc(u.username)})</small> ${u.role === 'owner' ? '<span class="pill">مالك</span>' : u.active ? '' : '<span class="pill gray">موقوف</span>'}</span>${u.role === 'owner' ? '' : `<span><a data-tg="${u.id}" data-a="${u.active}" style="color:var(--blue);cursor:pointer">${u.active ? 'إيقاف' : 'تفعيل'}</a> · <a data-pw="${u.id}" style="color:var(--blue);cursor:pointer">كلمة سر</a></span>`}</div>`).join('')}
  <h3 style="margin-top:18px">موظف جديد</h3><label>الاسم</label><input id="sn"><label>اسم المستخدم</label><input id="su" autocapitalize="off"><label>كلمة السر</label><input id="sp" type="password">
  <div class="hint">الموظف يسجل العمليات والديون والأقساط والمصروفات، لكن لا يلغي عمليات ولا يتخطى الحدود ولا يشوف الأرباح.</div><div style="margin-top:14px"><button class="btn" id="sv">إضافة</button></div>`);
  $('#sv').onclick = () => act(async () => { await api('POST', '/users', { name: val('sn'), username: val('su'), password: val('sp') }); await staffSheet(); }, 'تمت الإضافة');
  document.querySelectorAll('[data-tg]').forEach((a) => (a.onclick = () => act(async () => { await api('PUT', `/users/${a.dataset.tg}`, { active: a.dataset.a !== 'true' }); await staffSheet(); })));
  document.querySelectorAll('[data-pw]').forEach((a) => (a.onclick = () => { const p = prompt('كلمة السر الجديدة (6 حروف على الأقل)'); if (p) act(async () => { await api('PUT', `/users/${a.dataset.pw}`, { password: p }); }, 'تم تغيير كلمة السر'); }));
}
function shopSheet() {
  sheet(`<h3>إعدادات المحل</h3><label>اسم المحل</label><input id="sn" value="${esc(state.me.shop.name)}"><label>رصيد الدرج الافتتاحي (كاش)</label><input id="so" type="number" value="${state.me.shop.opening_cash}">
  <div class="hint">رصيد الدرج = الافتتاحي + كاش العمليات − المصروفات.</div><div style="margin-top:14px"><button class="btn" id="sv">حفظ</button></div>`);
  $('#sv').onclick = () => act(async () => { await api('PUT', '/shop', { name: val('sn'), opening_cash: val('so') }); closeSheet(); await render(); }, 'تم الحفظ');
}
render();
