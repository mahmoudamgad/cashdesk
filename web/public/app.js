'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => new Intl.NumberFormat('ar-EG-u-nu-latn', { maximumFractionDigits: 2 }).format(n || 0);
const fdate = (d) => new Date(d).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' });
const ftime = (d) => new Date(d).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
const TYPES = { withdraw: ['سحب', '⬇️'], deposit: ['إيداع', '⬆️'], transfer: ['تحويل', '↗️'] };
const state = { token: localStorage.getItem('cd_token'), me: null, wallets: [], tab: 'home', sub: 'debts' };

// which build is calling: sent on every API request so the server log names the app version.
const APP_VERSION = '1.4.6';
const CLIENT = (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ? 'capacitor' : 'web';
let CLIENT_VERSION = APP_VERSION;
// tell the Android shell about the session: native cannot read localStorage on some devices
// ---- push notifications: the page drives the official Capacitor plugin and posts the token itself
const PUSH = { state: 'idle', id: null, error: '' };
function pushPlugin() {
  const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
  return P || null;
}
function pushStatusText() {
  const s = PUSH.state;
  if (s === 'connected') return 'متوصلة' + (PUSH.id ? ' · جهاز #' + PUSH.id : '');
  if (s === 'denied') return 'مرفوضة من إعدادات الموبايل';
  if (s === 'error') return 'خطأ: ' + (PUSH.error || 'غير معروف');
  if (s === 'unsupported') return 'الإشعارات تشتغل من تطبيق الموبايل بس';
  if (s === 'registering') return 'جاري التسجيل…';
  return 'مش متوصلة';
}
function paintPushStatus() {
  const el = document.getElementById('pushstat');
  if (el) el.textContent = pushStatusText();
}
async function setupPush() {
  const P = pushPlugin();
  if (!P) { PUSH.state = 'unsupported'; paintPushStatus(); return; }
  if (!state.token) { paintPushStatus(); return; }
  try {
    PUSH.state = 'registering'; paintPushStatus();
    if (!PUSH.listening) {
      PUSH.listening = true;
      await P.addListener('registration', async (tok) => {
        try {
          const r = await api('POST', '/push/token', { token: tok.value, platform: 'android', app_version: CLIENT_VERSION, device: (navigator.userAgent.match(/Android[^;]*/) || [''])[0] });
          PUSH.state = 'connected';
          PUSH.id = (r && (r.id || (r.device && r.device.id))) || null;
          PUSH.error = '';
        } catch (e) {
          PUSH.state = 'error'; PUSH.error = e.message || 'تعذر حفظ الجهاز';
        }
        paintPushStatus();
      });
      await P.addListener('registrationError', (e) => {
        PUSH.state = 'error'; PUSH.error = String((e && e.error) || 'registration error'); paintPushStatus();
      });
    }
    let perm = await P.checkPermissions();
    if (perm.receive !== 'granted') perm = await P.requestPermissions();
    if (perm.receive !== 'granted') { PUSH.state = 'denied'; paintPushStatus(); return; }
    await P.register();
  } catch (e) {
    PUSH.state = 'error'; PUSH.error = String((e && e.message) || e); paintPushStatus();
  }
}

// the Android shell reads this cookie to register the push token for the session
function setSessionCookie(token) {
  try {
    const v = token || '';
    document.cookie = 'cd_push_session=' + encodeURIComponent(v) + '; path=/; max-age=' + (v ? 31536000 : 0) + '; secure; samesite=lax';
  } catch (e) { /* cookies blocked */ }
}
function notifyNative(token) {
  setSessionCookie(token);
  try {
    const b = window.CashdeskPush;
    if (b && typeof b.onSession === 'function') b.onSession(token || '');
  } catch (e) { /* web only */ }
}

// the shell may attach its bridge after the page has loaded: hand it the session again on boot
if (state.token) {
  notifyNative(state.token);
  setTimeout(() => notifyNative(state.token), 1200);
  setTimeout(() => notifyNative(state.token), 4000);
}
try {
  const info = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && window.Capacitor.Plugins.App.getInfo;
  if (info) Promise.resolve(info.call(window.Capacitor.Plugins.App)).then((i) => { if (i && i.version) CLIENT_VERSION = String(i.version); }).catch(() => {});
} catch (e) { /* web build constant is enough */ }

// ---- network layer: slow-start banner, retries, idempotency keys ----
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
let pending = 0, wakeTimer = null;
function wake(on) {
  let el = document.getElementById('wake');
  if (!el) { el = document.createElement('div'); el.id = 'wake'; el.className = 'wake'; el.setAttribute('role', 'status'); el.textContent = 'السيرفر بيصحى من النوم... أول مرة بتاخد حوالي دقيقة، استنى ومتقفلش الصفحة'; el.hidden = true; document.body.appendChild(el); }
  pending += on ? 1 : -1;
  if (on && !wakeTimer) wakeTimer = setTimeout(() => { if (pending > 0) el.hidden = false; }, 3500);
  if (pending <= 0) { pending = 0; clearTimeout(wakeTimer); wakeTimer = null; el.hidden = true; }
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, path, body) {
  if (!navigator.onLine) { const e = new Error('مفيش إنترنت. اتأكد من الاتصال وجرب تاني'); e.offline = true; throw e; }
  const key = method === 'POST' ? uid() : null;
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + (state.token || ''), 'x-app-version': CLIENT_VERSION, 'x-client': CLIENT };
  if (key) headers['idempotency-key'] = key;
  const tries = method === 'GET' ? 5 : 3; // same key on every retry, so a retried POST can never run twice
  wake(true);
  try {
    for (let i = 1; ; i++) {
      let r;
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 70000);
        r = await fetch('/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal }).finally(() => clearTimeout(t));
      } catch {
        if (i < tries) { await sleepMs(2500); continue; }
        throw new Error('السيرفر مش بيرد دلوقتي. جرب بعد شوية');
      }
      if ([502, 503, 504].includes(r.status) && i < tries) { await sleepMs(3000); continue; }
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && state.token) { logout(); throw Object.assign(new Error(j.error || 'سجل دخول'), { status: 401 }); }
      if (!r.ok) { const e = new Error(j.error || 'حصل خطأ'); e.code = j.code; e.status = r.status; if (j.code === 'expired' || j.code === 'suspended') blocked(e.message); throw e; }
      return j;
    }
  } finally { wake(false); }
}
async function download(path, name) {
  const r = await fetch('/api' + path, { headers: { authorization: 'Bearer ' + state.token } });
  if (!r.ok) throw new Error('تعذر التنزيل');
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function toast(m, err) { const t = $('#toast'); t.textContent = m; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800); }
function logout() { localStorage.removeItem('cd_token'); notifyNative(''); state.token = null; state.me = null; render(); }
// the tenant's subscription ran out or the shop was suspended: one clear screen instead of a toast
function blocked(msg) {
  $('#app').innerHTML = `<div class="auth"><h1>💸 دفتر الكاش</h1><div class="card" style="margin-top:18px"><b>${esc(msg)}</b>
    <div class="hint">لو الاشتراك اتجدد، سجل خروج وادخل تاني.</div>
    <div style="margin-top:14px"><button class="btn" id="blout">تسجيل خروج</button></div></div></div>`;
  $('#blout').onclick = logout;
}
const isOwner = () => state.me && state.me.user.role === 'owner';
function sheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="sheet">${html}</div>`; s.hidden = false; s.onclick = (e) => { if (e.target === s) closeSheet(); }; }
function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; }
const val = (id) => document.getElementById(id).value;
let busy = false; // one action at a time: a double tap can never submit twice
async function act(fn, okMsg) { if (busy) return; busy = true; document.body.classList.add('busy'); try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, true); } finally { busy = false; document.body.classList.remove('busy'); } }

// ---------- auth screen ----------
async function authView(mode) {
  let st = { open: false, needs_code: false, configured: true };
  try { st = await api('GET', '/setup-status'); } catch {}
  if (mode === undefined) mode = st.open ? 'signup' : 'login';
  if (mode === 'signup' && !st.open) mode = 'login';
  $('#app').innerHTML = `<main class="auth"><h1>💸 دفتر الكاش</h1><p style="color:var(--mut);margin:0 0 18px">إدارة محل المحافظ الإلكترونية: عمليات، حدود، ديون، أقساط وتقارير.</p>
  ${st.open ? `<div class="seg" style="margin:0 0 6px"><button id="m1" class="${mode === 'login' ? 'on' : ''}">دخول</button><button id="m2" class="${mode === 'signup' ? 'on' : ''}">إعداد المحل (أول مرة)</button></div>` : ''}
  ${mode === 'signup' && !st.configured ? '<div class="warnbox">السيرفر لسه متظبطش: لازم المالك يضيف SETUP_CODE في إعدادات Render الأول.</div>' : ''}
  ${mode === 'signup' ? `<label>اسم المحل</label><input id="shop" autocomplete="organization"><label>اسمك</label><input id="name" autocomplete="name">${st.needs_code ? '<label>كود التفعيل (من إعدادات السيرفر)</label><input id="sc" type="password" autocomplete="off">' : ''}` : ''}
  <label>اسم المستخدم (إنجليزي)</label><input id="u" autocapitalize="off" autocomplete="username" dir="ltr">
  <label>كلمة السر${mode === 'signup' ? ' (8 حروف على الأقل)' : ''}</label><input id="p" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
  ${mode === 'login' && !st.open ? '<div class="hint">الموظفين بيدخلوا بالحساب اللي المالك عمله ليهم. لو نسيت كلمة السر اطلبها من المالك.</div>' : ''}
  <div style="margin-top:20px"><button class="btn" id="go">${mode === 'login' ? 'دخول' : 'إنشاء المحل'}</button></div></main>`;
  if (st.open) { $('#m1').onclick = () => authView('login'); $('#m2').onclick = () => authView('signup'); }
  const go = () => act(async () => {
    const body = { username: val('u').trim().toLowerCase(), password: val('p') };
    if (mode === 'signup') { body.shop = val('shop'); body.name = val('name'); if (document.getElementById('sc')) body.setup_code = val('sc'); }
    const r = await api('POST', mode === 'login' ? '/login' : '/signup', body);
    state.token = r.token; localStorage.setItem('cd_token', r.token); notifyNative(r.token); state.tab = 'home'; await render(); setupPush();
  });
  $('#go').onclick = go; $('#p').onkeydown = (e) => { if (e.key === 'Enter') go(); };
}

// ---------- shell ----------
let rendering = false, again = false;
async function render() {
  if (rendering) { again = true; return; }
  rendering = true;
  try { do { again = false; await renderOnce(); } while (again); } finally { rendering = false; }
}
async function renderOnce() {
  if (!state.token) return authView();
  try { state.me = await api('GET', '/me'); } catch (e) {
    if (e.status === 401 || !state.token) return authView();
    $('#app').innerHTML = `<div class="auth"><h1>💸 دفتر الكاش</h1><div class="card"><p>${esc(e.message)}</p><button class="btn" id="retry">إعادة المحاولة</button></div></div>`; $('#retry').onclick = () => render(); return;
  }
  const tabs = [['home', '🏠', 'الرئيسية'], ['wallets', '👛', 'المحافظ'], ['new', '＋', ''], ['people', '📒', 'الديون'], ['more', '☰', 'المزيد']];
  $('#app').innerHTML = `<div id="view"></div><nav class="nav">${tabs.map(([k, i, l]) => `<a data-k="${k}" class="${(state.tab === k || (k === 'more' && !['home','wallets','people'].includes(state.tab))) ? 'on' : ''} ${k === 'new' ? 'plus' : ''}"><span>${i}</span>${l}</a>`).join('')}</nav>`;
  document.querySelectorAll('.nav a').forEach((a) => (a.onclick = () => (a.dataset.k === 'new' ? txSheet() : goTab(a.dataset.k))));
  const v = { home: homeView, wallets: walletsView, people: peopleView, more: moreView, machines: machinesView, sales: salesView, repairs: repairsView, shortages: shortagesView }[state.tab];
  await v().catch((e) => ($('#view').innerHTML = `<div class="empty">${esc(e.message)}</div>`));
}

// ---------- home ----------
async function homeView() {
  const [d, tx] = await Promise.all([api('GET', '/dashboard'), api('GET', '/transactions?limit=8')]);
  $('#view').innerHTML = `<div class="hero"><div class="row"><div><small>أهلا ${esc(state.me.user.name)}</small><h1>${esc(state.me.shop.name)}</h1></div><span class="pill" style="background:rgba(255,255,255,.2);color:#fff">${isOwner() ? 'مالك' : 'موظف'}</span></div></div>
  <div class="pull"><div class="card"><small style="color:var(--mut)">${isOwner() ? 'إجمالي أرصدة المحافظ' : 'أرصدة محافظي'}</small><div class="big">${money(d.wallets_total)} <small style="font-size:15px">ج.م</small></div>
    ${d.cash != null ? `<div class="kv"><span>رصيد الدرج (كاش)</span><b>${money(d.cash)} ج</b></div>${d.cash < 0 ? '<div class="hint neg">⚠️ الدرج بالسالب. راجع الرصيد الافتتاحي في الإعدادات أو الجرد الفعلي.</div>' : ''}` : ''}</div>
  <div class="grid2" style="margin-bottom:14px"><div class="stat"><span>عمليات اليوم</span><b>${d.today.n}</b></div><div class="stat"><span>عمولة اليوم</span><b class="pos">${money(d.today.commission)}</b></div>
  <div class="stat"><span>ديون العملاء</span><b>${money(d.debts_owed)}</b></div><div class="stat"><span>أقساط متأخرة</span><b class="${d.installments.overdue > 0 ? 'neg' : ''}">${money(d.installments.overdue)}</b></div></div></div>
  ${isOwner() && state.me.shop && state.me.shop.days_left != null && state.me.shop.days_left <= 7 && state.me.shop.days_left >= 0 ? `<div class="warnbox">اشتراك المحل بينتهي بعد ${state.me.shop.days_left} يوم. كلم صاحب التطبيق للتجديد.</div>` : ''}
  ${!isOwner() && d.wallets_n === 0 ? '<div class="warnbox">مفيش محافظ متاحة ليك. اطلب من المالك يخصصلك محفظة من تبويب المحافظ.</div>' : ''}
  <div class="shortcuts">${[['machines', '🖨️', 'الماكينات', d.extra.machines_total ? money(d.extra.machines_total) + ' ج' : ''], ['sales', '🛍️', 'المبيعات', d.extra.low_stock ? d.extra.low_stock + ' ناقص' : ''], ['repairs', '🔧', 'الصيانة', d.extra.repairs_ready ? d.extra.repairs_ready + ' جاهز' : d.extra.repairs_open ? d.extra.repairs_open + ' مفتوح' : ''], ['shortages', '📋', 'النواقص', d.extra.shortages_open ? d.extra.shortages_open + ' صنف' : ''], ['sms', '💬', 'رسالة SMS', '']].map(([k, i, l, n]) => `<a data-go="${k}"><span>${i}</span><b>${l}</b><small>${n}</small></a>`).join('')}</div>
  <h2>آخر العمليات</h2><div class="list">${txList(tx) || '<div class="empty">لسه مفيش عمليات. اضغط ＋ لتسجيل أول عملية.</div>'}</div>`;
  bindVoid(); bindGo();
}
function goTab(k) {
  if (k !== state.tab) { try { window.Sting && window.Sting.play(); } catch (e) {} }
  state.tab = k;
  render();
}
function bindGo() { document.querySelectorAll('[data-go]').forEach((a) => (a.onclick = () => (a.dataset.go === 'sms' ? smsSheet() : goTab(a.dataset.go)))); }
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
  if (!state.wallets.length) { toast(isOwner() ? 'أضف محفظة الأول من تبويب المحافظ' : 'مفيش محافظ متخصصة ليك، اطلب من المالك يخصصلك محفظة', true); return; }
  let type = pre.type || 'withdraw';
  const draw = () => {
    sheet(`<h3>عملية جديدة</h3><div class="types">${Object.entries(TYPES).map(([k, [l, i]]) => `<button data-t="${k}" class="${type === k ? 'on' : ''}">${i}<br>${l}</button>`).join('')}</div>
    <label>المحفظة</label><select id="w">${state.wallets.map((w) => `<option value="${w.id}">${esc(w.name)} · ${money(w.balance)} ج</option>`).join('')}</select>
    <div class="grid2"><div><label>المبلغ</label><input id="a" type="number" inputmode="decimal" min="0"></div><div><label>العمولة</label><input id="c" type="number" inputmode="decimal" min="0" value="0"></div></div>
    <label>رقم العميل (اختياري)</label><input id="ph" inputmode="tel"><label>ملاحظة (اختياري)</label><input id="n">
    <div class="hint" id="sum"></div><div style="margin-top:16px;display:grid;gap:8px"><button class="btn" id="save">تسجيل العملية</button></div>`);
    document.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { type = b.dataset.t; draw(); }));
    const upd = () => { const a = +val('a') || 0, c = +val('c') || 0; $('#sum').textContent = type === 'withdraw' ? `الكاش اللي هتدفعه للعميل: ${money(a - c)} ج (المبلغ ناقص العمولة)` : `الكاش اللي هتستلمه من العميل: ${money(a + c)} ج (المبلغ زائد العمولة)`; };
    if (pre.amount) $('#a').value = pre.amount; if (pre.phone) $('#ph').value = pre.phone;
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
  const us = isOwner() ? (await api('GET', '/users')).filter((u) => u.role !== 'owner') : [];
  $('#view').innerHTML = `<div class="pad"><h2 style="margin:8px 0 12px">${isOwner() ? 'المحافظ' : 'محافظي'}</h2></div>${isOwner() ? '<div class="fab"><button class="btn" id="addw">＋ إضافة محفظة</button></div>' : ''}
  <div class="list">${ws.map((w) => `<div class="card" style="${w.active ? '' : 'opacity:.55'}"><div style="display:flex;justify-content:space-between;align-items:center"><div><b>${esc(w.name)}</b><br><small style="color:var(--mut)">${esc(w.provider)} ${esc(w.number || '')}</small>${isOwner() ? `<br><small class="pill ${w.assignee ? 'amb' : 'gray'}" style="margin-top:6px;display:inline-block">${w.assignee ? 'الموظف: ' + esc(w.assignee) : 'محفظة المحل (للمالك)'}</small>` : ''}</div><div class="big" style="font-size:22px">${money(w.balance)}</div></div>
  <div style="margin-top:12px"><div class="lim"><span>وارد اليوم (سحب)</span><span>${money(w.in_day)} من ${money(w.daily_limit)}</span></div>${bar(w.in_day, w.daily_limit)}
  <div class="lim"><span>صادر اليوم (إيداع وتحويل)</span><span>${money(w.out_day)} من ${money(w.daily_limit)}</span></div>${bar(w.out_day, w.daily_limit)}
  <div class="lim"><span>وارد الشهر</span><span>${money(w.in_month)} من ${money(w.monthly_limit)}</span></div>${bar(w.in_month, w.monthly_limit)}
  <div class="lim"><span>صادر الشهر</span><span>${money(w.out_month)} من ${money(w.monthly_limit)}</span></div>${bar(w.out_month, w.monthly_limit)}</div>
  ${isOwner() ? `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn sec sm" data-edit="${w.id}">تعديل</button><button class="btn sec sm" data-adj="${w.id}">جرد الرصيد</button></div>` : ''}</div>`).join('') || `<div class="empty">${isOwner() ? 'مفيش محافظ لسه.' : 'مفيش محافظ متخصصة ليك، اطلب من المالك يخصصلك محفظة.'}</div>`}</div>`;
  if (isOwner()) {
    $('#addw').onclick = () => walletForm(null, us);
    document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => walletForm(ws.find((w) => w.id == b.dataset.edit), us)));
    document.querySelectorAll('[data-adj]').forEach((b) => (b.onclick = () => { const w = ws.find((x) => x.id == b.dataset.adj); const v = prompt(`الرصيد الفعلي لمحفظة ${w.name}`, w.balance); if (v !== null) act(async () => { await api('POST', `/wallets/${w.id}/adjust`, { balance: v }); await render(); }, 'تم تعديل الرصيد'); }));
  }
}
function walletForm(w, us = []) {
  sheet(`<h3>${w ? 'تعديل محفظة' : 'محفظة جديدة'}</h3><label>الاسم</label><input id="wn" value="${esc(w?.name || '')}" placeholder="فودافون كاش 1">
  ${w ? '' : `<label>الشركة</label><select id="wp"><option>فودافون كاش</option><option>اتصالات كاش</option><option>اورنج كاش</option><option>وي باي</option><option>انستا باي</option><option>فوري</option><option>أخرى</option></select>`}
  <label>تابع لـ</label><select id="wu"><option value="">المحل (للمالك فقط)</option>${us.map((u) => `<option value="${u.id}" ${w && w.user_id === u.id ? 'selected' : ''}>${esc(u.name)}${u.active ? '' : ' (موقوف)'}</option>`).join('')}</select>
  <label>رقم المحفظة</label><input id="wnum" inputmode="tel" value="${esc(w?.number || '')}">
  ${w ? '' : '<label>الرصيد الحالي</label><input id="wb" type="number" value="0">'}
  <div class="grid2"><div><label>الحد اليومي</label><input id="wd" type="number" value="${w?.daily_limit ?? 60000}"></div><div><label>الحد الشهري</label><input id="wm" type="number" value="${w?.monthly_limit ?? 200000}"></div></div>
  ${w ? `<label>الحالة</label><select id="wa"><option value="1">شغالة</option><option value="0" ${w.active ? '' : 'selected'}>موقوفة</option></select>` : ''}
  <div style="margin-top:16px"><button class="btn" id="sv">حفظ</button></div>`);
  $('#sv').onclick = () => act(async () => {
    if (w) await api('PUT', `/wallets/${w.id}`, { name: val('wn'), number: val('wnum'), daily_limit: val('wd'), monthly_limit: val('wm'), active: val('wa') === '1', user_id: val('wu') || null });
    else await api('POST', '/wallets', { name: val('wn'), provider: val('wp'), number: val('wnum'), balance: val('wb'), daily_limit: val('wd'), monthly_limit: val('wm'), user_id: val('wu') || null });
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
  const sub = state.me.shop || {};
  const until = sub.subscription_end ? String(sub.subscription_end).slice(0, 10) : null;
  const subCard = o && until ? `<div class="pad" style="padding-top:0;padding-bottom:0"><div class="card"><div class="kv"><span>اشتراك المحل لحد</span><b>${esc(until)}</b></div><div class="kv"><span>باقي</span><b class="${(sub.days_left ?? 99) <= 7 ? 'neg' : 'pos'}">${sub.days_left} يوم</b></div></div></div>` : '';
  $('#view').innerHTML = `<div class="pad"><h2 style="margin:8px 0 12px">المزيد</h2></div>${subCard}<div class="list">
 ${[['machines', '🖨️', 'ماكينات الدفع (فوري / أمان / مصاري)', 'شحن الرصيد والخدمات والعمولات'], ['sales', '🛍️', 'المنتجات والمبيعات', 'مخزون، بيع كاش وآجل'], ['repairs', '🔧', 'الصيانة', 'استلام وتسليم الأجهزة'], ['shortages', '📋', 'النواقص والطلبيات', 'اللي ناقص واللي اتطلب'], ['sms', '💬', 'قراءة رسالة SMS', 'الصق رسالة المحفظة وسجلها']].map(([k, i, t, sm]) => `<div class="item" data-go="${k}" style="cursor:pointer"><div class="ico">${i}</div><div class="t"><b>${t}</b><small>${sm}</small></div></div>`).join('')}
  <div class="item" data-m="expenses" style="cursor:pointer"><div class="ico">🧾</div><div class="t"><b>المصروفات</b><small>سجل مصروفات المحل</small></div></div>
  ${o ? `<div class="item" data-m="report" style="cursor:pointer"><div class="ico">📊</div><div class="t"><b>التقارير والأرباح</b><small>يومي وشهري</small></div></div>
  <div class="item" data-m="staff" style="cursor:pointer"><div class="ico">🧑‍💼</div><div class="t"><b>الكاشير والموظفين</b><small>إضافة وإيقاف</small></div></div>
  <div class="item" data-m="shop" style="cursor:pointer"><div class="ico">⚙️</div><div class="t"><b>إعدادات المحل</b><small>الاسم ورصيد الدرج الافتتاحي</small></div></div>` : ''}
  <a class="item" href="/app/cashdesk.apk" download="cashdesk.apk"><div class="ico">📲</div><div class="t"><b>تطبيق الموبايل (أندرويد)</b><small>نزّل التطبيق وثبّته على الموبايل</small></div></a>
  <div class="item" data-m="account" style="cursor:pointer"><div class="ico">🔐</div><div class="t"><b>حسابي</b><small>تغيير كلمة السر</small></div></div>
  <div class="item" data-m="push" style="cursor:pointer"><div class="ico">🔔</div><div class="t"><b>الإشعارات</b><small id="pushstat">جاري الفحص…</small></div></div>
  ${o ? `<div class="item" data-m="backup" style="cursor:pointer"><div class="ico">💾</div><div class="t"><b>نسخة احتياطية وتصدير</b><small>تنزيل بياناتك JSON و CSV</small></div></div>
  <div class="item" data-m="status" style="cursor:pointer"><div class="ico">📊</div><div class="t"><b>حالة النظام</b><small>الإصدار، قاعدة البيانات، الأخطاء</small></div></div>
  <div class="item" data-m="audit" style="cursor:pointer"><div class="ico">🛡️</div><div class="t"><b>سجل العمليات الحساسة</b><small>جرد، إلغاء، تعديل موظفين</small></div></div>` : ''}
  <div class="item" data-m="out" style="cursor:pointer"><div class="ico">🚪</div><div class="t"><b>تسجيل خروج</b></div></div></div>`;
  bindGo();
  document.querySelectorAll('[data-m]').forEach((el) => (el.onclick = () => ({ expenses: expensesSheet, report: () => reportSheet('day'), staff: staffSheet, shop: shopSheet, account: accountSheet, push: () => setupPush(), backup: backupSheet, audit: auditSheet, status: statusSheet, out: logout }[el.dataset.m]())));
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
  <div class="kv"><span>عمولات المحافظ</span><b class="pos">${money(r.wallet_commission)}</b></div>
  <div class="kv"><span>عمولات الماكينات (${r.machine_ops} خدمة)</span><b class="pos">${money(r.machine_fees)}</b></div>
  <div class="kv"><span>ربح المبيعات (إيراد ${money(r.sales_revenue)})</span><b class="pos">${money(r.sales_profit)}</b></div>
  <div class="kv"><span>ربح الصيانة (${r.repairs_n} جهاز)</span><b class="pos">${money(r.repairs_profit)}</b></div><div class="kv"><span>المصروفات</span><b class="neg">${money(r.expenses)}</b></div>
  <div class="kv"><span><b>صافي الربح</b></span><b class="${r.profit >= 0 ? 'pos' : 'neg'}" style="font-size:20px">${money(r.profit)} ج</b></div>
  ${r.by_wallet.length ? '<h3 style="margin-top:16px">العمولة حسب المحفظة</h3>' + r.by_wallet.map((w) => `<div class="kv"><span>${esc(w.name)} (${w.n})</span><b>${money(w.commission)}</b></div>`).join('') : ''}
  <div class="hint">الربح = عمولات المحافظ والماكينات + ربح المبيعات والصيانة − المصروفات. مش بيشمل أرباح البيع بالتقسيط.</div>`);
  document.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => reportSheet(b.dataset.r)));
}
async function staffSheet() {
  const us = await api('GET', '/users');
  sheet(`<h3>الكاشير والموظفين</h3>${us.map((u) => `<div class="kv"><span>${esc(u.name)} <small>(${esc(u.username)})</small> ${u.role === 'owner' ? '<span class="pill">مالك</span>' : u.active ? '' : '<span class="pill gray">موقوف</span>'}${u.role === 'owner' ? '' : `<small style="color:var(--mut)"> · محافظ: ${u.wallets || 0}</small>`}</span>${u.role === 'owner' ? '' : `<span><a data-tg="${u.id}" data-a="${u.active}" style="color:var(--blue);cursor:pointer">${u.active ? 'إيقاف' : 'تفعيل'}</a> · <a data-pw="${u.id}" style="color:var(--blue);cursor:pointer">كلمة سر</a></span>`}</div>`).join('')}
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
// ---------- shared page header ----------
const back = (title, extra = '') => `<div class="pad" style="display:flex;align-items:center;gap:10px"><a id="bk" style="cursor:pointer;font-size:22px;color:var(--mut)">›</a><h2 style="margin:8px 0 12px;flex:1">${title}</h2>${extra}</div>`;
const bindBack = () => { const b = $('#bk'); if (b) b.onclick = () => { state.tab = 'more'; render(); }; };

// ---------- machines (Fawry / Aman / Masary) ----------
async function machinesView() {
  const [ms, ops] = await Promise.all([api('GET', '/machines'), api('GET', '/machine-ops')]);
  $('#view').innerHTML = `${back('ماكينات الدفع')}${isOwner() ? '<div class="fab"><button class="btn" id="addm">＋ إضافة ماكينة</button></div>' : ''}
  <div class="list">${ms.map((m) => `<div class="card" style="${m.active ? '' : 'opacity:.55'}"><div style="display:flex;justify-content:space-between;align-items:center"><div><b>${esc(m.name)}</b><br><small style="color:var(--mut)">${esc(m.provider)} · النهاردة ${m.ops_today} خدمة · عمولة ${money(m.fee_today)}</small></div><div class="big" style="font-size:22px">${money(m.balance)}</div></div>
  <div class="grid2" style="margin-top:12px"><button class="btn sm" data-mk="service" data-m="${m.id}">خدمة / فاتورة</button><button class="btn sec sm" data-mk="topup" data-m="${m.id}">شحن رصيد الماكينة</button></div></div>`).join('') || '<div class="empty">مفيش ماكينات. أضف ماكينة فوري أو أمان أو مصاري.</div>'}
  ${ops.length ? '<h2 style="padding:0 16px">آخر العمليات</h2>' : ''}${ops.map((o) => `<div class="item" style="${o.voided ? 'opacity:.45' : ''}"><div class="ico">${o.kind === 'topup' ? '⬆️' : '🧾'}</div><div class="t"><b>${o.kind === 'topup' ? 'شحن' : 'خدمة'} · ${esc(o.machine)}</b><small>${ftime(o.created_at)} · ${esc(o.by || '')} ${esc(o.note || '')}${o.voided ? ' · ملغية' : ''}</small></div>
  <div style="text-align:left"><div class="amt">${money(o.amount)}</div>${o.kind === 'service' ? `<small class="pos">+${money(o.fee)}</small>` : ''}${isOwner() && !o.voided ? `<br><a data-vo="${o.id}" style="color:var(--red);font-size:12px;cursor:pointer">إلغاء</a>` : ''}</div></div>`).join('')}</div>`;
  bindBack();
  if (isOwner()) $('#addm').onclick = () => {
    sheet(`<h3>ماكينة جديدة</h3><label>الاسم</label><input id="mn" placeholder="فوري 1"><label>الشركة</label><select id="mp"><option>فوري</option><option>أمان</option><option>مصاري</option><option>أخرى</option></select><label>الرصيد الحالي</label><input id="mb" type="number" value="0"><div style="margin-top:16px"><button class="btn" id="sv">حفظ</button></div>`);
    $('#sv').onclick = () => act(async () => { await api('POST', '/machines', { name: val('mn'), provider: val('mp'), balance: val('mb') }); closeSheet(); machinesView(); }, 'تمت الإضافة');
  };
  document.querySelectorAll('[data-mk]').forEach((b) => (b.onclick = () => {
    const svc = b.dataset.mk === 'service';
    sheet(`<h3>${svc ? 'خدمة / فاتورة' : 'شحن رصيد الماكينة'}</h3><div class="grid2"><div><label>المبلغ</label><input id="ma" type="number" inputmode="decimal"></div>${svc ? '<div><label>العمولة (من العميل)</label><input id="mf" type="number" inputmode="decimal" value="0"></div>' : ''}</div><label>ملاحظة (اختياري)</label><input id="mnote">
    <div class="hint" id="msum"></div><div style="margin-top:16px"><button class="btn" id="sv">تسجيل</button></div>`);
    const upd = () => { const a = +val('ma') || 0, f = svc ? +val('mf') || 0 : 0; $('#msum').textContent = svc ? `هتستلم من العميل ${money(a + f)} ج وبيتخصم ${money(a)} ج من رصيد الماكينة` : `هتدفع ${money(a)} ج كاش من الدرج ويزيد رصيد الماكينة بنفس المبلغ`; };
    $('#ma').oninput = upd; if (svc) $('#mf').oninput = upd; upd();
    $('#sv').onclick = () => act(async () => { await api('POST', '/machine-ops', { machine_id: +b.dataset.m, kind: b.dataset.mk, amount: val('ma'), fee: svc ? val('mf') : 0, note: val('mnote') }); closeSheet(); machinesView(); }, 'تم التسجيل');
  }));
  document.querySelectorAll('[data-vo]').forEach((a) => (a.onclick = () => confirm('إلغاء العملية؟') && act(async () => { await api('POST', `/machine-ops/${a.dataset.vo}/void`); machinesView(); }, 'تم الإلغاء')));
}

// ---------- products & sales ----------
async function salesView() {
  const [ps, ss] = await Promise.all([api('GET', '/products'), api('GET', '/sales')]);
  $('#view').innerHTML = `${back('المنتجات والمبيعات')}<div class="fab" style="display:grid;gap:8px"><button class="btn" id="sell">＋ بيع</button>${isOwner() ? '<button class="btn sec" id="addpr">＋ منتج جديد</button>' : ''}</div>
  <div class="list">${ps.map((p) => `<div class="item" data-pr="${p.id}" style="cursor:pointer"><div class="ico">📦</div><div class="t"><b>${esc(p.name)}</b><small>سعر ${money(p.price)} ج${isOwner() ? ' · تكلفة ' + money(p.cost) : ''}</small></div><div style="text-align:left"><div class="amt">${p.stock}</div>${p.min_stock > 0 && p.stock <= p.min_stock ? '<span class="pill red">ناقص</span>' : '<small style="color:var(--mut)">في المخزون</small>'}</div></div>`).join('') || '<div class="empty">مفيش منتجات لسه.</div>'}
  ${ss.length ? '<h2 style="padding:0 16px">آخر المبيعات</h2>' : ''}${ss.map((x) => `<div class="item" style="${x.voided ? 'opacity:.45' : ''}"><div class="ico">${x.credit ? '📒' : '💵'}</div><div class="t"><b>${esc(x.product)} × ${x.qty}</b><small>${ftime(x.created_at)}${x.credit ? ' · آجل: ' + esc(x.customer || '') : ''}${x.voided ? ' · ملغي' : ''}</small></div><div style="text-align:left"><div class="amt">${money(x.total)}</div>${isOwner() && !x.voided ? `<a data-vs="${x.id}" style="color:var(--red);font-size:12px;cursor:pointer">إلغاء</a>` : ''}</div></div>`).join('')}</div>`;
  bindBack();
  $('#sell').onclick = async () => {
    const cs = await api('GET', '/customers'); const av = ps.filter((p) => p.stock > 0);
    if (!av.length) return toast('مفيش منتجات متاحة للبيع', true);
    sheet(`<h3>بيع</h3><label>المنتج</label><select id="sp">${av.map((p) => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)} ج (${p.stock})</option>`).join('')}</select>
    <div class="grid2"><div><label>الكمية</label><input id="sq" type="number" value="1" min="1"></div><div><label>السعر${isOwner() ? '' : ' (ثابت)'}</label><input id="su2" type="number" ${isOwner() ? '' : 'disabled'}></div></div>
    <label>طريقة الدفع</label><select id="sc"><option value="cash">كاش</option><option value="credit">آجل (على العميل)</option></select><div id="scw" hidden><label>العميل</label><select id="sk">${cs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div class="hint" id="ssum"></div><div style="margin-top:16px"><button class="btn" id="sv">تسجيل البيع</button></div>`);
    const upd = () => { const p = av.find((x) => x.id == val('sp')); const u = +val('su2') || p.price; $('#ssum').textContent = `الإجمالي: ${money(u * (+val('sq') || 0))} ج`; $('#scw').hidden = val('sc') !== 'credit'; };
    ['sp', 'sq', 'su2', 'sc'].forEach((i) => ($('#' + i).oninput = upd)); $('#sc').onchange = upd; $('#sp').onchange = upd; upd();
    $('#sv').onclick = () => act(async () => { await api('POST', '/sales', { product_id: +val('sp'), qty: val('sq'), unit_price: val('su2') || undefined, credit: val('sc') === 'credit', customer_id: val('sc') === 'credit' ? +val('sk') : undefined }); closeSheet(); salesView(); }, 'تم البيع');
  };
  if (isOwner()) $('#addpr').onclick = () => {
    sheet(`<h3>منتج جديد</h3><label>الاسم</label><input id="pn"><div class="grid2"><div><label>سعر البيع</label><input id="pp2" type="number"></div><div><label>سعر الشراء</label><input id="pc2" type="number" value="0"></div><div><label>المخزون الحالي</label><input id="ps2" type="number" value="0"></div><div><label>حد الطلب</label><input id="pm2" type="number" value="0"></div></div><div style="margin-top:16px"><button class="btn" id="sv">حفظ</button></div>`);
    $('#sv').onclick = () => act(async () => { await api('POST', '/products', { name: val('pn'), price: val('pp2'), cost: val('pc2'), stock: val('ps2'), min_stock: val('pm2') }); closeSheet(); salesView(); }, 'تمت الإضافة');
  };
  document.querySelectorAll('[data-pr]').forEach((el) => (el.onclick = () => {
    const p = ps.find((x) => x.id == el.dataset.pr);
    sheet(`<h3>${esc(p.name)}</h3><div class="kv"><span>المخزون</span><b>${p.stock}</b></div><h3 style="margin-top:14px">توريد بضاعة</h3><div class="grid2"><div><label>الكمية</label><input id="rq" type="number" value="1"></div><div><label>سعر الشراء للقطعة</label><input id="rc" type="number" value="${p.cost}"></div></div>
    <label>اتدفع كاش من الدرج؟</label><select id="rp"><option value="1">أيوه</option><option value="0">لا</option></select><div style="margin-top:14px"><button class="btn" id="sv">إضافة للمخزون</button></div>
    ${isOwner() ? '<div style="margin-top:10px"><button class="btn sec" id="ed">تعديل السعر</button></div>' : ''}`);
    $('#sv').onclick = () => act(async () => { await api('POST', `/products/${p.id}/restock`, { qty: val('rq'), unit_cost: val('rc'), paid_cash: val('rp') === '1' }); closeSheet(); salesView(); }, 'تم التوريد');
    if (isOwner()) $('#ed').onclick = () => { const v = prompt('سعر البيع الجديد', p.price); if (v) act(async () => { await api('PUT', `/products/${p.id}`, { price: v }); closeSheet(); salesView(); }, 'تم'); };
  }));
  document.querySelectorAll('[data-vs]').forEach((a) => (a.onclick = () => confirm('إلغاء البيع ورجوع المخزون؟') && act(async () => { await api('POST', `/sales/${a.dataset.vs}/void`); salesView(); }, 'تم الإلغاء')));
}

// ---------- repairs ----------
const RS = { received: ['استلمناه', 'gray'], repairing: ['بيتصلح', ''], ready: ['جاهز', ''], delivered: ['اتسلم', 'gray'] };
const RNEXT = { received: ['repairing', 'بدأت الصيانة'], repairing: ['ready', 'جاهز للتسليم'], ready: ['delivered', 'تسليم وتحصيل'] };
async function repairsView() {
  const rs = await api('GET', '/repairs');
  $('#view').innerHTML = `${back('الصيانة')}<div class="fab"><button class="btn" id="addr">＋ جهاز جديد</button></div><div class="list">${rs.map((r) => `<div class="item" data-r="${r.id}" style="cursor:pointer"><div class="ico">🔧</div><div class="t"><b>${esc(r.device)}</b><small>${esc(r.customer_name || '')} ${esc(r.issue || '')}</small></div><div style="text-align:left"><span class="pill ${RS[r.status][1]}">${RS[r.status][0]}</span><br><small>${r.price > 0 ? money(r.price) + ' ج' : 'السعر؟'}</small></div></div>`).join('') || '<div class="empty">مفيش أجهزة في الصيانة.</div>'}</div>`;
  bindBack();
  $('#addr').onclick = () => {
    sheet(`<h3>استلام جهاز</h3><label>الجهاز</label><input id="rd" placeholder="سامسونج A12"><div class="grid2"><div><label>اسم العميل</label><input id="rn"></div><div><label>الموبايل</label><input id="rph" inputmode="tel"></div></div><label>العطل</label><input id="ri"><div class="grid2"><div><label>السعر المتفق عليه</label><input id="rpr" type="number"></div><div><label>عربون</label><input id="rdp" type="number" value="0"></div></div><div style="margin-top:16px"><button class="btn" id="sv">تسجيل</button></div>`);
    $('#sv').onclick = () => act(async () => { await api('POST', '/repairs', { device: val('rd'), customer_name: val('rn'), phone: val('rph'), issue: val('ri'), price: val('rpr') || 0, deposit: val('rdp') || 0 }); closeSheet(); repairsView(); }, 'تم تسجيل الجهاز');
  };
  document.querySelectorAll('[data-r]').forEach((el) => (el.onclick = () => {
    const r = rs.find((x) => x.id == el.dataset.r), nx = RNEXT[r.status];
    sheet(`<h3>${esc(r.device)}</h3><div class="kv"><span>العميل</span><b>${esc(r.customer_name || '-')} ${esc(r.phone || '')}</b></div><div class="kv"><span>العطل</span><span>${esc(r.issue || '-')}</span></div><div class="kv"><span>اتدفع (عربون)</span><b>${money(r.paid)} ج</b></div>
    ${r.status !== 'delivered' ? `<div class="grid2"><div><label>السعر</label><input id="xp" type="number" value="${r.price}"></div><div><label>تكلفة القطع</label><input id="xc" type="number" value="${r.cost}"></div></div><div style="margin-top:14px"><button class="btn" id="nx">${nx[1]}</button></div>` : '<div class="hint">تم التسليم</div>'}`);
    if (nx && r.status !== 'delivered') $('#nx').onclick = () => { if (nx[0] === 'delivered' && !confirm(`تسليم الجهاز وتحصيل ${money(Math.max(0, (+val('xp') || 0) - r.paid))} ج؟`)) return; act(async () => { await api('PUT', `/repairs/${r.id}`, { status: nx[0], price: val('xp'), cost: val('xc') }); closeSheet(); repairsView(); }, 'تم'); };
  }));
}

// ---------- shortages & orders ----------
const SS = { needed: ['ناقص', 'red'], ordered: ['اتطلب', ''], received: ['وصل', 'gray'] };
async function shortagesView() {
  const xs = await api('GET', '/shortages');
  $('#view').innerHTML = `${back('النواقص والطلبيات')}<div class="fab"><button class="btn" id="adds">＋ صنف ناقص</button></div><div class="list">${xs.map((x) => `<div class="item" style="${x.status === 'received' ? 'opacity:.5' : ''}"><div class="ico">📋</div><div class="t"><b>${esc(x.item)} × ${x.qty}</b><small>${esc(x.supplier || '')} ${esc(x.note || '')}</small></div><div style="text-align:left"><span class="pill ${SS[x.status][1]}">${SS[x.status][0]}</span><br>${x.status !== 'received' ? `<a data-sn="${x.id}" data-st="${x.status === 'needed' ? 'ordered' : 'received'}" style="color:var(--blue);font-size:12px;cursor:pointer">${x.status === 'needed' ? 'اتطلب' : 'وصل'}</a> · ` : ''}<a data-sd="${x.id}" style="color:var(--red);font-size:12px;cursor:pointer">حذف</a></div></div>`).join('') || '<div class="empty">مفيش نواقص. تمام!</div>'}</div>`;
  bindBack();
  $('#adds').onclick = () => {
    sheet(`<h3>صنف ناقص</h3><label>الصنف</label><input id="si"><div class="grid2"><div><label>الكمية</label><input id="sqn" type="number" value="1"></div><div><label>المورد</label><input id="ssu"></div></div><label>ملاحظة</label><input id="sno"><div style="margin-top:16px"><button class="btn" id="sv">إضافة</button></div>`);
    $('#sv').onclick = () => act(async () => { await api('POST', '/shortages', { item: val('si'), qty: val('sqn'), supplier: val('ssu'), note: val('sno') }); closeSheet(); shortagesView(); }, 'تمت الإضافة');
  };
  document.querySelectorAll('[data-sn]').forEach((a) => (a.onclick = () => act(async () => { await api('PUT', `/shortages/${a.dataset.sn}`, { status: a.dataset.st }); shortagesView(); })));
  document.querySelectorAll('[data-sd]').forEach((a) => (a.onclick = () => act(async () => { await api('DELETE', `/shortages/${a.dataset.sd}`); shortagesView(); })));
}

// ---------- SMS reader (paste / share) ----------
function smsSheet(text = '') {
  sheet(`<h3>قراءة رسالة SMS</h3><div class="hint">المتصفح مبيقدرش يقرا رسائل الموبايل تلقائيا. انسخ رسالة المحفظة والصقها هنا، أو من الرسائل اختار «مشاركة» ← دفتر الكاش، وهنقرا المبلغ والرقم ونجهز العملية.</div>
  <label>نص الرسالة</label><textarea id="smst" rows="5">${esc(text)}</textarea><div class="grid2" style="margin-top:10px"><button class="btn sec" id="pst">لصق من الحافظة</button><button class="btn" id="rd">قراءة</button></div><div id="smsr"></div>`);
  $('#pst').onclick = async () => { try { $('#smst').value = await navigator.clipboard.readText(); read(); } catch { toast('اسمح بالوصول للحافظة أو الصق يدويا', true); } };
  const read = () => {
    const r = parseSms(val('smst'));
    if (!r.ok) { $('#smsr').innerHTML = `<div class="hint neg">${esc(r.error)}</div>`; return; }
    $('#smsr').innerHTML = `<div class="card" style="margin-top:12px"><div class="kv"><span>النوع</span><b>${r.sure ? TYPES[r.type][0] : 'غير واضح (اختار بنفسك)'}</b></div><div class="kv"><span>المبلغ</span><b>${money(r.amount)} ج</b></div>${r.provider ? `<div class="kv"><span>الشركة</span><b>${({vodafone:'فودافون كاش',orange:'أورنج كاش',etisalat:'اتصالات كاش',we:'WE Pay',instapay:'انستاباي',fawry:'فوري'})[r.provider]}</b></div>` : ''}${r.fee != null ? `<div class="kv"><span>رسوم مذكورة</span><b>${money(r.fee)} ج</b></div>` : ''}<div class="hint">راجع الأرقام مع الرسالة قبل الحفظ.</div>${r.phone ? `<div class="kv"><span>الرقم</span><b>${esc(r.phone)}</b></div>` : ''}${r.balance != null ? `<div class="kv"><span>الرصيد بعد العملية</span><b>${money(r.balance)} ج</b></div>` : ''}<div style="margin-top:12px"><button class="btn" id="mk">تجهيز العملية</button></div></div>`;
    $('#mk').onclick = () => txSheet({ type: r.type, amount: r.amount, phone: r.phone });
  };
  $('#rd').onclick = read; if (text) read();
}

// ---------- account, backup, audit ----------
function accountSheet() {
  sheet(`<h3>تغيير كلمة السر</h3><label>كلمة السر الحالية</label><input id="po" type="password" autocomplete="current-password"><label>كلمة السر الجديدة (8 حروف على الأقل)</label><input id="pn" type="password" autocomplete="new-password">
  <div class="hint">بعد التغيير بيتم تسجيل خروجك من أي جهاز تاني.</div><div style="margin-top:14px"><button class="btn" id="sv">تغيير</button></div>`);
  $('#sv').onclick = () => act(async () => { const r = await api('POST', '/me/password', { old: val('po'), password: val('pn') }); state.token = r.token; localStorage.setItem('cd_token', r.token); closeSheet(); }, 'تم تغيير كلمة السر');
}
function backupSheet() {
  const T = [['transactions', 'العمليات'], ['machine_ops', 'عمليات الماكينات'], ['sales', 'المبيعات'], ['expenses', 'المصروفات'], ['debts', 'الديون'], ['repairs', 'الصيانة'], ['wallets', 'المحافظ'], ['products', 'المنتجات']];
  sheet(`<h3>نسخة احتياطية وتصدير</h3><div class="hint">حمّل نسخة كاملة من بياناتك واحتفظ بيها على جهازك أو Google Drive. الأفضل مرة في الأسبوع على الأقل. ملفات CSV بتفتح في Excel.</div>
  <div style="margin:12px 0"><button class="btn" id="bj">⬇️ نسخة كاملة (JSON)</button></div>
  <div class="grid2">${T.map(([k, l]) => `<button class="btn sec sm" data-csv="${k}">${l} (CSV)</button>`).join('')}</div>
  <h3 style="margin-top:22px">استعادة من نسخة</h3><div class="hint">اختار ملف JSON نزلته من هنا قبل كده. لو المحل فاضي هيتحمّل على طول. لو فيه بيانات هنطلب تأكيد لأن الاستعادة بتمسح البيانات الحالية وتحط النسخة مكانها. حسابات الموظفين مش بتتسترجع (اعملها من جديد).</div>
  <label for="rf">ملف النسخة</label><input id="rf" type="file" accept=".json,application/json"><div id="rr"></div>`);
  $('#rf').onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    if (f.size > 7.5 * 1048576) { toast('الملف كبير جدا', true); return; }
    let data; try { data = JSON.parse(await f.text()); } catch { toast('الملف مش JSON سليم', true); return; }
    act(async () => {
      try { const r = await api('POST', '/restore', data); closeSheet(); toast('تمت الاستعادة (' + Object.values(r.counts).reduce((x, n) => x + n, 0) + ' سجل)'); render(); }
      catch (e) {
        if (e.code !== 'confirm') throw e;
        $('#rr').innerHTML = `<div class="warnbox">المحل فيه بيانات دلوقتي. الاستعادة هتمسح كل بيانات المحل الحالية وتحط النسخة (${esc(data.shop && data.shop.name)}) مكانها. ملهاش رجوع إلا لو معاك نسخة تانية.</div><button class="btn red" id="rc">أيوه، امسح واستعيد</button>`;
        $('#rc').onclick = () => { busy = false; act(async () => { const r = await api('POST', '/restore?confirm=REPLACE', data); closeSheet(); toast('تمت الاستعادة (' + Object.values(r.counts).reduce((x, n) => x + n, 0) + ' سجل)'); render(); }); };
      }
    });
  };
  $('#bj').onclick = () => act(() => download('/export/full.json', `cashdesk-backup-${new Date().toISOString().slice(0, 10)}.json`), 'تم التنزيل');
  document.querySelectorAll('[data-csv]').forEach((b) => (b.onclick = () => act(() => download(`/export/${b.dataset.csv}.csv`, `${b.dataset.csv}.csv`), 'تم التنزيل')));
}
const AUD = { wallet_adjust: 'جرد رصيد محفظة', wallet_edit: 'تعديل محفظة', tx_void: 'إلغاء عملية', machine_op_void: 'إلغاء عملية ماكينة', sale_void: 'إلغاء بيع', product_edit: 'تعديل منتج', expense_delete: 'حذف مصروف', shop_update: 'تعديل إعدادات المحل', staff_add: 'إضافة موظف', staff_password: 'تغيير كلمة سر موظف', staff_active: 'إيقاف/تفعيل موظف', password_change: 'تغيير كلمة السر', export_json: 'تنزيل نسخة كاملة', restore: 'استعادة من نسخة', export_csv: 'تصدير CSV' };
async function statusSheet() {
  const s = await api('GET', '/status');
  const up = s.uptime_s < 3600 ? Math.round(s.uptime_s / 60) + ' دقيقة' : Math.round(s.uptime_s / 3600) + ' ساعة';
  sheet(`<h3>حالة النظام</h3><div class="${s.db_ok ? 'okbox' : 'warnbox'}">${s.db_ok ? 'قاعدة البيانات شغالة' : 'قاعدة البيانات مش بترد!'} (<span dir="ltr">${s.db_ms} ms</span>)</div>
  <div class="kv"><span>الإصدار</span><b dir="ltr">${esc(s.version)} · ${esc(s.commit)}</b></div>
  <div class="kv"><span>شغال من</span><b>${up}</b></div>
  <div class="kv"><span>حجم البيانات</span><b>${s.db_size_mb == null ? '؟' : s.db_size_mb + ' من ' + s.db_free_limit_mb + ' MB'}</b></div>
  <div class="kv"><span>أخطاء من آخر تشغيل</span><b class="${s.errors_since_start ? 'neg' : ''}">${s.errors_since_start}</b></div>
  ${s.recent_errors.map((e) => `<div class="hint" dir="ltr">${esc(e.t.slice(11, 19))} ${esc(e.event)} ${esc(e.code || '')} ${esc(e.msg)}</div>`).join('')}
  <div class="hint">الأرقام دي مبتتحفظش لما السيرفر ينام. السجل الكامل في Render ← Logs.</div>`);
}
async function auditSheet() {
  const l = await api('GET', '/audit');
  sheet(`<h3>سجل العمليات الحساسة</h3>${l.map((a) => `<div class="kv"><span>${esc(AUD[a.action] || a.action)} · ${esc(a.by || '')}<br><small style="color:var(--mut)">${esc(a.detail || '')}</small></span><small>${fdate(a.created_at)} ${ftime(a.created_at)}</small></div>`).join('') || '<div class="empty">مفيش سجل لسه.</div>'}`);
}
// accessibility: clickable divs/links become keyboard buttons; labels get linked to their inputs; dialog gets focus + Escape
let lid = 0;
function enhance(root) {
  root.querySelectorAll('a:not([href]),.item[data-m],.item[style*="cursor"],.shortcuts a,[data-nav]').forEach((el) => { if (!el.hasAttribute('role')) { el.setAttribute('role', 'button'); el.tabIndex = 0; } });
  root.querySelectorAll('label:not([for])').forEach((l) => { const n = l.nextElementSibling; if (n && /^(INPUT|SELECT|TEXTAREA)$/.test(n.tagName)) { if (!n.id) n.id = 'f' + ++lid; l.htmlFor = n.id; } });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#sheet').hidden) { closeSheet(); return; }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('role') === 'button' && !/^(BUTTON|INPUT)$/.test(e.target.tagName)) { e.preventDefault(); e.target.click(); }
});
new MutationObserver(() => { enhance(document); const s = $('#sheet'); if (!s.hidden && !s.contains(document.activeElement)) { const f = s.querySelector('input,textarea,select,button'); if (f) f.focus({ preventScroll: true }); } }).observe(document.body, { childList: true, subtree: true });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

render().then(() => { const t = new URLSearchParams(location.search).get('text'); if (t && state.token) { history.replaceState(null, '', '/'); smsSheet(t); } });
