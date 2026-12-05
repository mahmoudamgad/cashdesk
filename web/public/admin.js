// Admin panel: shops first, then one shop's details. Search + status filter, add in a sheet,
// and the same actions as before (extend, suspend/resume, owner password) reachable from the shop screen.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = localStorage.getItem('cd_admin') || '';
let busy = false;
const state = { list: [], filter: 'all', q: '', open: null, dev: null, devPage: 1, devSend: null, section: 'shops' };

function toast(m, err) {
  const t = $('#msg'); t.textContent = m; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4000);
}
async function api(method, path, body) {
  const r = await fetch('/api/admin' + path, {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token) { token = ''; localStorage.removeItem('cd_admin'); show('login'); throw new Error(j.error || 'سجل دخول من جديد'); }
  if (!r.ok) throw Object.assign(new Error(j.error || 'حصل خطأ'), { code: j.code, status: r.status });
  return j;
}
async function act(fn, okMsg) {
  if (busy) return; busy = true;
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { toast(e.message, true); }
  finally { busy = false; }
}
function show(which) {
  ['boot', 'login', 'recover', 'panel'].forEach((k) => { $('#' + k).hidden = k !== which; });
  if (which !== 'panel') { closeSheet('#newbox'); closeSheet('#chpwbox'); closeSheet('#credsbox'); closeSheet('#notifybox'); closeSheet('#devbox'); closeMenu(); }
}

/* ---- account menu (avatar in the app bar) ---- */
function closeMenu() {
  const m = $('#acctmenu'), b = $('#acctbtn');
  if (m) m.hidden = true;
  if (b) b.setAttribute('aria-expanded', 'false');
}
function toggleMenu(open) {
  const m = $('#acctmenu'), b = $('#acctbtn');
  const want = open == null ? m.hidden : open;
  m.hidden = !want;
  b.setAttribute('aria-expanded', String(!!want));
  if (want) { const first = m.querySelector('.mi'); if (first) first.focus({ preventScroll: true }); }
}
// the signed-in admin's name, shown in the avatar button and the menu head
function setAdmin(username) {
  const u = String(username || '').trim() || 'الأدمن';
  state.admin = u;
  const letter = /^[a-z0-9]/i.test(u) ? u[0].toUpperCase() : u[0];
  ['#avinit', '#avinit2'].forEach((s) => { const el = $(s); if (el) el.textContent = letter; });
  ['#avname', '#avname2'].forEach((s) => { const el = $(s); if (el) el.textContent = u; });
}

/* ---- sheets ---- */
function openSheet(sel) { $(sel).hidden = false; }
function closeSheet(sel) { $(sel).hidden = true; }
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m) m.hidden = true; });
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelectorAll('.modal:not([hidden])').forEach((m) => (m.hidden = true));
  if ($('#acctmenu') && !$('#acctmenu').hidden) { closeMenu(); $('#acctbtn').focus({ preventScroll: true }); }
});

/* ---- shell: side menu + sections ---- */
// one place decides which section is visible and which menu item is lit, so the sidebar and the screens
// never disagree about where you are.
function setSection(k) {
  const map = { shops: '#listview', devices: '#devices', detail: '#detail' };
  if (k !== state.section) { try { window.Sting && window.Sting.play(); } catch (e) {} }
  state.section = k;
  Object.entries(map).forEach(([key, sel]) => { const el = $(sel); if (el) el.hidden = key !== k; });
  const lit = k === 'detail' ? 'shops' : k;
  document.querySelectorAll('.navitem[data-nav]').forEach((b) => b.classList.toggle('on', b.dataset.nav === lit));
  closeDrawer();
  window.scrollTo({ top: 0 });
}
function openDrawer() {
  $('#side').classList.add('open'); $('#overlay').hidden = false;
  $('#burger').setAttribute('aria-expanded', 'true');
}
function closeDrawer() {
  $('#side').classList.remove('open'); $('#overlay').hidden = true;
  const b = $('#burger'); if (b) b.setAttribute('aria-expanded', 'false');
}
$('#burger').onclick = () => ($('#side').classList.contains('open') ? closeDrawer() : openDrawer());
$('#overlay').onclick = closeDrawer;
$('#sidex').onclick = closeDrawer;
document.querySelectorAll('.navitem[data-nav]').forEach((b) => (b.onclick = () => {
  const k = b.dataset.nav;
  if (k === 'shops') { state.open = null; setSection('shops'); render(); }
  else if (k === 'devices') openDevices();
  else if (k === 'notify') { closeDrawer(); openNotify(); }
  else if (k === 'new') { closeDrawer(); openNew(); }
}));

/* ---- shops ---- */
const statusOf = (t) => (t.status === 'suspended' ? 'stopped' : t.days_left == null ? 'open' : t.days_left < 0 ? 'expired' : 'open');
const STATUS = {
  open: { cls: 'ok', label: 'مفتوح' },
  stopped: { cls: 'bad', label: 'موقوف' },
  expired: { cls: 'bad', label: 'منتهي' },
};
// dd/mm/yyyy, the way the shop owners read a date
function dmy(v) {
  if (!v) return 'بدون تاريخ';
  const p = String(v).slice(0, 10).split('-');
  return p.length === 3 ? `${+p[2]}/${+p[1]}/${p[0]}` : String(v);
}
function pill(t) {
  const s = STATUS[statusOf(t)];
  if (t.status === 'suspended') return `<span class="pill ${s.cls}">${s.label}</span>`;
  const d = t.days_left;
  if (d == null) return '<span class="pill ok">مفتوح</span>';
  if (d < 0) return `<span class="pill bad">منتهي من ${Math.abs(d)} يوم</span>`;
  if (d <= 7) return `<span class="pill amb">باقي ${d} يوم</span>`;
  return `<span class="pill ok">باقي ${d} يوم</span>`;
}
function bar(t) {
  if (!t.subscription_end) return '';
  const start = t.created_at ? new Date(t.created_at).getTime() : null;
  const end = new Date(String(t.subscription_end).slice(0, 10) + 'T23:59:59').getTime();
  if (!start || !(end > start)) return '';
  let pct = Math.max(0, Math.min(100, Math.round(((Date.now() - start) / (end - start)) * 100)));
  if (pct > 0 && pct < 4) pct = 4;
  const cls = t.status === 'suspended' || t.days_left < 0 ? 'bad' : t.days_left <= 7 ? 'amb' : '';
  return `<div class="bar-l"><i class="${cls}" style="width:${pct}%"></i></div>`;
}
function card(t) {
  return `<button class="shop" data-id="${t.id}" aria-label="فتح ${esc(t.name)}">
    <div class="top"><div><h3>${esc(t.name)}</h3>
      <div class="owner">${esc(t.owner_name || '—')} <span class="muted">· ${esc(t.owner_username || '—')}</span></div></div>
      ${pill(t)}</div>
    ${bar(t)}
    <div class="sub"><span>الاشتراك لحد ${esc(dmy(t.subscription_end))}</span></div>
    <div class="stats">
      <div><b>${t.users_n}</b><span>مستخدم</span></div>
      <div><b>${t.wallets_n}</b><span>محفظة</span></div>
      <div><b>${t.tx_month}</b><span>عملية الشهر ده</span></div>
      <div class="go">‹</div>
    </div></button>`;
}
function matches(t) {
  const q = state.q.trim().toLowerCase();
  if (!q) return true;
  return String(t.name || '').toLowerCase().includes(q) || String(t.owner_name || '').toLowerCase().includes(q);
}
function render() {
  const counts = { all: state.list.length, open: 0, stopped: 0, expired: 0 };
  state.list.forEach((t) => counts[statusOf(t)]++);
  ['all', 'open', 'stopped', 'expired'].forEach((k) => { const el = $('#c-' + k); if (el) el.textContent = counts[k]; });
  const sub = $('#subcount');
  if (sub) sub.textContent = state.list.length
    ? `${counts.all} محل · ${counts.open} مفتوح · ${counts.stopped} موقوف · ${counts.expired} منتهي`
    : 'كل المحلات المسجلة';
  const rows = state.list.filter((t) => (state.filter === 'all' || statusOf(t) === state.filter) && matches(t));
  $('#list').innerHTML = rows.map(card).join('');
  $('#list').querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => openShop(+b.dataset.id)));
  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  if (!state.list.length) {
    empty.innerHTML = '<b>مفيش محلات لسه</b>ضيف أول محل من زر «إضافة جديد» فوق.';
  } else if (!rows.length) {
    empty.innerHTML = '<b>مفيش نتائج</b>جرب اسم تاني أو غيّر الفلتر.';
  }
}
async function load() {
  state.list = await api('GET', '/tenants');
  render();
  if (state.open) {
    const t = state.list.find((x) => x.id === state.open);
    if (t) return openShop(t.id, true);
    closeShop();
  }
}

/* ---- one shop ---- */
function closeShop() {
  state.open = null;
  setSection('shops');
  if (location.hash) history.replaceState(null, '', location.pathname);
}
function openShop(id, keep) {
  const t = state.list.find((x) => x.id === id);
  if (!t) return;
  state.open = id;
  if (!keep && location.hash !== '#t=' + id) history.replaceState(null, '', '#t=' + id);
  setSection('detail');

  $('#dhead').innerHTML = `<div class="dhead"><div class="names"><h2>${esc(t.name)}</h2>
      <div class="sub">${esc(t.owner_name || '—')} · ${esc(t.owner_username || '—')}</div></div>${pill(t)}</div>
    ${bar(t)}`;

  const rows = [
    ['صاحب المحل', t.owner_name || '—'],
    ['اسم المستخدم', t.owner_username || '—'],
    ['الاشتراك لحد', dmy(t.subscription_end)],
    ['الحالة', STATUS[statusOf(t)].label],
    ['عدد المستخدمين', t.users_n],
    ['المحافظ', t.wallets_n],
    ['عمليات الشهر ده', t.tx_month],
    ['تاريخ الإنشاء', t.created_at ? dmy(String(t.created_at).slice(0, 10)) : '—'],
  ];
  $('#ddata').innerHTML = rows.map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');

  const plus = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  $('#dsub').innerHTML = [['1', 'شهر'], ['3', '3 شهور'], ['6', '6 شهور'], ['12', 'سنة']]
    .map(([m, l]) => `<button class="btn soft sm" data-ext="${t.id}" data-m="${m}">${plus}${l}</button>`).join('');
  $('#dsub').querySelectorAll('[data-ext]').forEach((b) => (b.onclick = () => extend(+b.dataset.ext, +b.dataset.m)));
  $('#dsubnote').textContent = t.subscription_end
    ? (t.days_left < 0 ? `الاشتراك منتهي من ${Math.abs(t.days_left)} يوم. التجديد بيبدأ من النهارده.`
      : `باقي ${t.days_left} يوم. التجديد بيزيد على آخر تاريخ، مش من النهارده.`)
    : 'المحل مفتوح بدون تاريخ انتهاء.';

  $('#dadmin').innerHTML = `
    <button class="btn ${t.status === 'suspended' ? 'soft' : 'danger'} sm" data-sus="${t.id}">${t.status === 'suspended' ? 'تفعيل المحل' : 'إيقاف المحل'}</button>
    <button class="btn ghost sm" data-pw="${t.id}">كلمة سر المالك</button>`;
  $('#dadmin').querySelector('[data-sus]').onclick = () => toggleStatus(t);
  $('#dadmin').querySelector('[data-pw]').onclick = () => ownerPw(t);
}
function extend(id, months) {
  return act(async () => {
    await api('POST', `/tenants/${id}/extend`, { months });
    await load(); toast('اتجدد');
  });
}
function toggleStatus(t) {
  const suspending = t.status !== 'suspended';
  if (suspending && !confirm(`إيقاف ${t.name}؟ المستخدمين مش هيقدروا يدخلوا لحد ما ترجعه.`)) return;
  return act(async () => {
    await api('POST', `/tenants/${t.id}/status`, { suspended: suspending });
    await load(); toast(suspending ? 'اتوقف' : 'اتفعّل');
  });
}
function ownerPw(t) {
  return act(async () => {
    const r = await api('POST', `/tenants/${t.id}/owner-password`);
    creds(t.name, r.username, r.password);
  });
}

/* ---- one-time credentials ---- */
function creds(title, username, password) {
  $('#credstitle').textContent = `بيانات دخول ${title}`;
  $('#credsval').innerHTML = `<div class="credrow"><span>المستخدم</span><b>${esc(username)}</b></div>
    <div class="credrow"><span>كلمة السر</span><b>${esc(password)}</b></div>`;
  $('#credsc').onclick = async () => {
    try { await navigator.clipboard.writeText(`المستخدم: ${username}\nكلمة السر: ${password}`); toast('اتنسخ'); }
    catch { toast('النسخ مش مسموح، انسخ بالإيد', true); }
  };
  openSheet('#credsbox');
}

/* ---- account menu wiring ---- */
$('#acctbtn').onclick = (e) => { e.stopPropagation(); toggleMenu(); };
document.addEventListener('click', (e) => {
  const a = $('#acctmenu');
  if (!a || a.hidden) return;
  if (e.target.closest('#acctmenu') || e.target.closest('#acctbtn')) return;
  closeMenu();
});
$('#acctmenu').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...$('#acctmenu').querySelectorAll('.mi')];
  const i = items.indexOf(document.activeElement);
  const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
  items[next].focus({ preventScroll: true });
});

/* ---- create ---- */
function openNew() {
  $('#tn').value = ''; $('#to').value = ''; $('#tu').value = ''; $('#tp').value = ''; $('#tm').value = '1';
  openSheet('#newbox');
  setTimeout(() => $('#tn').focus(), 60);
}
$('#add').onclick = openNew;
$('#newx').onclick = () => closeSheet('#newbox');
$('#tgo').onclick = () => act(async () => {
  const body = { name: $('#tn').value, owner_name: $('#to').value, owner_username: $('#tu').value, months: +$('#tm').value, password: $('#tp').value || undefined };
  const r = await api('POST', '/tenants', body);
  closeSheet('#newbox');
  await load();
  creds(body.name, r.username, r.password);
});

/* ---- notifications (super admin) ---- */
// composer: title + body, all shops or one shop, a preview of how many phones it will reach, then a confirm step
function openNotify() {
  $('#nform').hidden = false; $('#nconfirm').hidden = true; $('#nresult').textContent = '';
  $('#nt').value = ''; $('#nb').value = '';
  $('#nw').innerHTML = '<option value="0">كل المحلات</option>' +
    state.list.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  openSheet('#notifybox');
  setTimeout(() => $('#nt').focus(), 60);
  audience();
}
async function audience() {
  const id = +$('#nw').value || 0;
  const el = $('#naud');
  el.textContent = 'بحسب الأجهزة…';
  try {
    const r = await api('GET', '/push/audience?tenant_id=' + id);
    state.aud = r;
    let t = r.devices ? `هيوصل لـ ${r.devices} جهاز في ${r.shops} محل.` : 'مفيش أجهزة مسجلة للهدف ده لسه.';
    if (r.push && !r.push.on) t += ' الإشعارات مش متظبطة على السيرفر دلوقتي.';
    el.textContent = t;
  } catch (e) { el.textContent = e.message; }
}
$('#notifyx').onclick = () => closeSheet('#notifybox');
$('#nw').onchange = audience;
$('#nnext').onclick = () => {
  const title = $('#nt').value.trim(), body = $('#nb').value.trim();
  if (!title) return toast('العنوان مطلوب', true);
  if (!body) return toast('النص مطلوب', true);
  const target = +$('#nw').value || 0;
  const name = target ? ((state.list.find((t) => t.id === target) || {}).name || 'محل') : 'كل المحلات';
  const devices = state.aud && state.aud.devices != null ? state.aud.devices : '—';
  $('#nsum').innerHTML = [['العنوان', title], ['النص', body], ['المستلمين', name], ['الأجهزة', devices]]
    .map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  $('#nform').hidden = true; $('#nconfirm').hidden = false;
};
$('#nback').onclick = () => { $('#nconfirm').hidden = true; $('#nform').hidden = false; };
// the send is one call to the server; the result line stays so he can read what actually went out
$('#nsend').onclick = () => act(async () => {
  const r = await api('POST', '/push/send', { title: $('#nt').value.trim(), body: $('#nb').value.trim(), tenant_id: +$('#nw').value || 0 });
  const errs = r.errors && r.errors.length ? ` (${r.errors.join(', ')})` : '';
  $('#nresult').textContent = `اتبعت لـ ${r.sent} جهاز من ${r.devices}` + (r.failed ? ` · فشل ${r.failed}${errs}` : '') + '.';
  toast('اتبعت');
  audience();
});

/* ---- registered devices (super admin) ---- */
// every phone that registered an FCM token: which shop and user it belongs to, the platform and app version it
// reported, the IP it registered from, when it was first and last seen, and whether it is still active.
// same dd/mm/yyyy as the shop screen, plus the time, so the two screens read the same way
function seenAt(v) {
  if (!v) return 'مش متسجل';
  const d = new Date(v);
  const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
  return `${dmy(String(v).slice(0, 10))} · ${hh}:${mm}`;
}
const orDash = (v) => (v == null || v === '' ? 'مش متسجل' : v);
function devCard(d) {
  return `<div class="dcard">
    <div class="dhead"><div class="names"><h2>${esc(d.device || 'جهاز بدون اسم')}</h2>
      <div class="sub">${esc(d.shop)} · ${esc(d.user_name)} <span class="muted">(${esc(d.username)})</span> · #${d.id}</div></div>
      <span class="pill ${d.active ? 'ok' : 'bad'}">${d.active ? 'شغال' : 'متوقف'}</span></div>
    <div class="kvg">
      <div class="kv"><span>المنصة</span><b>${esc(orDash(d.platform))}</b></div>
      <div class="kv"><span>إصدار التطبيق</span><b>${esc(orDash(d.app_version))}</b></div>
      <div class="kv"><span>IP أول تسجيل</span><b>${esc(orDash(d.ip))}</b></div>
      <div class="kv"><span>آخر IP</span><b>${esc(orDash(d.last_ip))}</b></div>
      <div class="kv"><span>أول ظهور</span><b>${esc(seenAt(d.created_at))}</b></div>
      <div class="kv"><span>آخر ظهور</span><b>${esc(seenAt(d.last_seen_at))}</b></div>
      ${d.last_error ? `<div class="kv"><span>آخر خطأ من FCM</span><b>${esc(d.last_error)}</b></div>` : ''}
    </div>
    <div class="acts"><button class="btn soft sm" data-dev="${d.id}">إرسال إشعار للجهاز</button></div>
  </div>`;
}
function renderDevices() {
  const r = state.dev || { devices: [], total: 0, page: 1, pages: 1 };
  const off = r.push && !r.push.on ? 'الإشعارات مش متظبطة على السيرفر' : '';
  const dsel = $('#dshop');
  const shopLbl = dsel && dsel.value !== '0' && dsel.selectedIndex > 0 ? dsel.options[dsel.selectedIndex].textContent.trim() : '';
  const head = r.total ? `${r.total} جهاز مسجل${shopLbl ? ' في ' + shopLbl : ''}` : '';
  $('#devcount').textContent = [head, off].filter(Boolean).join(' · ');
  $('#devlist').innerHTML = r.devices.map(devCard).join('');
  $('#devlist').querySelectorAll('[data-dev]').forEach((b) => (b.onclick = () => openDevSend(+b.dataset.dev)));
  const empty = $('#dempty');
  empty.hidden = r.devices.length > 0;
  if (!r.devices.length) empty.innerHTML = `<b>مفيش أجهزة مسجلة${shopLbl ? ' في ' + esc(shopLbl) : ''}</b>التسجيل بيبدأ لما حد يفتح نسخة التطبيق اللي فيها الإشعارات ويدخل بحسابه.`;
  $('#dpager').hidden = r.pages <= 1;
  $('#dpageinfo').textContent = `صفحة ${r.page} من ${r.pages}`;
  $('#dprev').disabled = r.page <= 1;
  $('#dnext').disabled = r.page >= r.pages;
}
async function loadDevices() {
  const tenant = +$('#dshop').value || 0;
  state.dev = await api('GET', `/push/devices?tenant_id=${tenant}&page=${state.devPage || 1}&limit=20`);
  renderDevices();
}
function openDevices() {
  setSection('devices');
  $('#dshop').innerHTML = '<option value="0">كل المحلات</option>' +
    state.list.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  state.devPage = 1;
  return act(loadDevices);
}
function closeDevices() {
  if (state.open) openShop(state.open, true);
  else setSection('shops');
}
// one device: the same sender the composer uses, addressed by row id
function openDevSend(id) {
  const d = ((state.dev && state.dev.devices) || []).find((x) => x.id === id);
  if (!d) return;
  state.devSend = id;
  $('#devwho').textContent = `${d.shop} · ${d.user_name} · ${d.device || 'جهاز بدون اسم'} · #${d.id}`;
  $('#dvt').value = ''; $('#dvb').value = ''; $('#dvresult').textContent = '';
  openSheet('#devbox');
  setTimeout(() => $('#dvt').focus(), 60);
}
$('#dback').onclick = closeDevices;
$('#dshop').onchange = () => { state.devPage = 1; act(loadDevices); };
$('#dprev').onclick = () => { if (state.devPage > 1) { state.devPage--; act(loadDevices); } };
$('#dnext').onclick = () => { if (state.dev && state.devPage < state.dev.pages) { state.devPage++; act(loadDevices); } };
// a whole shop from the same screen: opens the composer already pointed at the chosen shop
$('#dshopnotify').onclick = () => {
  const id = +$('#dshop').value || 0;
  openNotify();
  if (id) { $('#nw').value = String(id); audience(); }
};
$('#devx').onclick = () => closeSheet('#devbox');
$('#dvsend').onclick = () => act(async () => {
  const title = $('#dvt').value.trim(), body = $('#dvb').value.trim();
  if (!title) throw new Error('العنوان مطلوب');
  if (!body) throw new Error('النص مطلوب');
  const r = await api('POST', '/push/send', { title, body, device_id: state.devSend });
  const one = (r.results || [])[0] || {};
  $('#dvresult').textContent = one.ok ? 'اتبعت للجهاز ده.' : `فشل الإرسال${one.code ? ': ' + one.code : ''}.`;
  toast(one.ok ? 'اتبعت' : 'فشل', !one.ok);
  await loadDevices();
});

/* ---- auth ---- */
async function start() {
  let st = { bootstrapped: true, needs_code: true };
  try { st = await (await fetch('/api/admin/status')).json(); } catch { }
  $('#bcl').hidden = !st.needs_code; $('#bc').hidden = !st.needs_code;
  if (!st.bootstrapped) return show('boot');
  if (!token) return show('login');
  try { const me = await api('GET', '/me'); setAdmin(me && me.admin && me.admin.username); show('panel'); await load(); } catch { show('login'); }
}
$('#bgo').onclick = () => act(async () => {
  const r = await fetch('/api/admin/bootstrap', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: $('#bu').value, password: $('#bp').value, setup_code: $('#bc').value }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'حصل خطأ');
  token = j.token; localStorage.setItem('cd_admin', token);
  setAdmin(j.admin && j.admin.username);
  show('panel'); await load(); toast('اتعمل حساب الأدمن');
});
$('#lgo').onclick = () => act(async () => {
  const r = await fetch('/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: $('#lu').value, password: $('#lp').value }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || 'بيانات الدخول غلط');
  token = b.token; localStorage.setItem('cd_admin', token);
  setAdmin(b.admin && b.admin.username);
  show('panel'); await load();
});
$('#out').onclick = () => { closeMenu(); token = ''; localStorage.removeItem('cd_admin'); closeShop(); show('login'); };
$('#forgot').onclick = () => show('recover');
$('#backlogin').onclick = () => show('login');
$('#back').onclick = closeShop;
$('#q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  state.filter = b.dataset.f;
  $('#chips').querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
  render();
});

/* ---- my password ---- */
$('#chpw').onclick = () => { closeMenu(); openSheet('#chpwbox'); $('#co').value = ''; $('#cn').value = ''; $('#cn2').value = ''; setTimeout(() => $('#co').focus(), 60); };
$('#chpwx').onclick = () => closeSheet('#chpwbox');
// the signed-in admin changes their own password; the server logs every other session out
$('#cgo').onclick = () => act(async () => {
  const pw = $('#cn').value;
  if (pw.length < 8) throw new Error('الباسورد الجديد 8 حروف على الأقل');
  if (pw !== $('#cn2').value) throw new Error('تأكيد الباسورد مش مطابق');
  const r = await api('POST', '/password', { old_password: $('#co').value, password: pw });
  token = r.token; localStorage.setItem('cd_admin', token);
  closeSheet('#chpwbox');
  toast('اتغير الباسورد');
});
// locked out: the server's SETUP_CODE sets a new password
$('#rgo').onclick = () => act(async () => {
  const pw = $('#rp').value;
  if (pw.length < 8) throw new Error('الباسورد الجديد 8 حروف على الأقل');
  if (pw !== $('#rp2').value) throw new Error('تأكيد الباسورد مش مطابق');
  const r = await fetch('/api/admin/recover', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: $('#ru').value, setup_code: $('#rc').value, password: pw }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || 'حصل خطأ');
  $('#lp').value = pw; $('#lu').value = b.username || $('#ru').value;
  $('#rp').value = ''; $('#rp2').value = ''; $('#rc').value = '';
  show('login');
  toast('اتغير الباسورد، ادخل بيه دلوقتي');
});
$('#lp').onkeydown = (e) => { if (e.key === 'Enter') $('#lgo').click(); };
$('#credsx').onclick = () => closeSheet('#credsbox');

start();
