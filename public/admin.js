// Admin panel logic: bootstrap the super admin once, then create tenants, extend subscriptions, suspend, reset passwords.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = localStorage.getItem('cd_admin') || '';
let busy = false;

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
  $('#out').hidden = which !== 'panel';
  $('#chpw').hidden = which !== 'panel';
  if (which !== 'panel') $('#chpwbox').hidden = true;
}

function creds(title, username, password) {
  const box = document.createElement('div');
  box.className = 'card';
  box.id = 'creds';
  box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b>بيانات دخول ${esc(title)}</b>
      <a style="color:#d64550;cursor:pointer" id="credsx">إغلاق</a></div>
    <div class="muted" style="margin:6px 0 10px">تظهر مرة واحدة بس. ابعتهم لصاحب المحل، وهو يقدر يغيرها بعدين من "حسابي".</div>
    <div class="cred">المستخدم: ${esc(username)}<br>كلمة السر: ${esc(password)}</div>
    <div style="margin-top:10px"><button class="btn sec sm" id="credsc">نسخ</button></div>`;
  const old = $('#creds'); if (old) old.remove();
  $('#list').prepend(box);
  $('#credsx').onclick = () => box.remove();
  $('#credsc').onclick = () => act(async () => {
    const text = `المستخدم: ${username}\nكلمة السر: ${password}`;
    try { await navigator.clipboard.writeText(text); toast('اتنسخ'); }
    catch { toast('النسخ مش مسموح، انسخ بالإيد', true); }
  });
}

async function load() {
  const ts = await api('GET', '/tenants');
  $('#list').innerHTML = ts.length
    ? ts.map(card).join('')
    : '<div class="card muted">مفيش محلات لسه. ضيف أول محل من الفورم اللي فوق.</div>';
  ts.forEach((t) => {
    document.querySelectorAll(`[data-ext="${t.id}"]`).forEach((b) => (b.onclick = () => act(async () => {
      await api('POST', `/tenants/${t.id}/extend`, { months: +b.dataset.m });
      await load(); toast('اتجدد');
    })));
    const sb = document.querySelector(`[data-sus="${t.id}"]`);
    if (sb) sb.onclick = () => act(async () => {
      await api('POST', `/tenants/${t.id}/status`, { suspended: t.status !== 'suspended' });
      await load(); toast('اتغيرت الحالة');
    });
    const pw = document.querySelector(`[data-pw="${t.id}"]`);
    if (pw) pw.onclick = () => act(async () => {
      const r = await api('POST', `/tenants/${t.id}/owner-password`);
      creds(t.name, r.username, r.password);
    });
  });
}

// dd/mm/yyyy, the way the shop owners read a date
function dmy(v) {
  if (!v) return 'بدون تاريخ';
  const p = String(v).slice(0, 10).split('-');
  return p.length === 3 ? `${+p[2]}/${+p[1]}/${p[0]}` : String(v);
}
function card(t) {
  const d = t.days_left;
  const pill = t.status === 'suspended' ? '<span class="pill bad">موقوف</span>'
    : d == null ? '<span class="pill ok">مفتوح</span>'
      : d < 0 ? '<span class="pill bad">منتهي</span>'
        : d <= 7 ? `<span class="pill amb">باقي ${d} يوم</span>` : `<span class="pill ok">باقي ${d} يوم</span>`;
  const until = dmy(t.subscription_end);
  return `<div class="tcard"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h3>${esc(t.name)}</h3>${pill}</div>
    <div class="meta">صاحب المحل: ${esc(t.owner_name || '—')} <span class="muted">(${esc(t.owner_username || '—')})</span><br>
      الاشتراك لحد: ${esc(until)}<br>
      ${t.users_n} مستخدم · ${t.wallets_n} محفظة · ${t.tx_month} عملية الشهر ده</div>
    <div class="acts">
      <button class="btn sec sm" data-ext="${t.id}" data-m="1">+شهر</button>
      <button class="btn sec sm" data-ext="${t.id}" data-m="3">+3 شهور</button>
      <button class="btn sec sm" data-ext="${t.id}" data-m="6">+6 شهور</button>
      <button class="btn sec sm" data-ext="${t.id}" data-m="12">+سنة</button>
      <button class="btn ${t.status === 'suspended' ? 'sec' : 'red'} sm" data-sus="${t.id}">${t.status === 'suspended' ? 'تفعيل' : 'إيقاف'}</button>
      <button class="btn sec sm" data-pw="${t.id}">كلمة سر المالك</button>
    </div></div>`;
}

async function start() {
  let st = { bootstrapped: true, needs_code: true };
  try { st = await (await fetch('/api/admin/status')).json(); } catch { }
  $('#bcl').hidden = !st.needs_code; $('#bc').hidden = !st.needs_code;
  if (!st.bootstrapped) return show('boot');
  if (!token) return show('login');
  try { await api('GET', '/me'); show('panel'); await load(); } catch { show('login'); }
}

$('#bgo').onclick = () => act(async () => {
  const r = await fetch('/api/admin/bootstrap', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: $('#bu').value, password: $('#bp').value, setup_code: $('#bc').value }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'حصل خطأ');
  token = j.token; localStorage.setItem('cd_admin', token);
  show('panel'); await load(); toast('اتعمل حساب الأدمن');
});
$('#lgo').onclick = () => act(async () => {
  const j = await (async () => {
    const r = await fetch('/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: $('#lu').value, password: $('#lp').value }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || 'بيانات الدخول غلط');
    return b;
  })();
  token = j.token; localStorage.setItem('cd_admin', token);
  show('panel'); await load();
});
$('#tgo').onclick = () => act(async () => {
  const body = { name: $('#tn').value, owner_name: $('#to').value, owner_username: $('#tu').value, months: +$('#tm').value, password: $('#tp').value || undefined };
  const r = await api('POST', '/tenants', body);
  $('#tn').value = ''; $('#to').value = ''; $('#tu').value = ''; $('#tp').value = '';
  await load();
  creds(body.name, r.username, r.password);
});
$('#out').onclick = () => { token = ''; localStorage.removeItem('cd_admin'); show('login'); };
$('#forgot').onclick = () => show('recover');
$('#backlogin').onclick = () => show('login');
$('#chpw').onclick = () => { $('#chpwbox').hidden = false; $('#co').focus(); };
$('#chpwx').onclick = () => { $('#chpwbox').hidden = true; $('#co').value = ''; $('#cn').value = ''; $('#cn2').value = ''; };
// the signed-in admin changes their own password; the server logs every other session out
$('#cgo').onclick = () => act(async () => {
  const pw = $('#cn').value;
  if (pw.length < 8) throw new Error('الباسورد الجديد 8 حروف على الأقل');
  if (pw !== $('#cn2').value) throw new Error('تأكيد الباسورد مش مطابق');
  const r = await api('POST', '/password', { old_password: $('#co').value, password: pw });
  token = r.token; localStorage.setItem('cd_admin', token);
  $('#co').value = ''; $('#cn').value = ''; $('#cn2').value = '';
  $('#chpwbox').hidden = true;
  toast('اتغير الباسورد');
});
// locked out: the server's SETUP_CODE sets a new password
$('#rgo').onclick = () => act(async () => {
  const pw = $('#rp').value;
  if (pw.length < 8) throw new Error('الباسورد الجديد 8 حروف على الأقل');
  if (pw !== $('#rp2').value) throw new Error('تأكيد الباسورد مش مطابق');
  const j = await (async () => {
    const r = await fetch('/api/admin/recover', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: $('#ru').value, setup_code: $('#rc').value, password: pw }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || 'حصل خطأ');
    return b;
  })();
  $('#lp').value = pw; $('#lu').value = j.username || $('#ru').value;
  $('#rp').value = ''; $('#rp2').value = ''; $('#rc').value = '';
  show('login');
  toast('اتغير الباسورد، ادخل بيه دلوقتي');
});
$('#lp').onkeydown = (e) => { if (e.key === 'Enter') $('#lgo').click(); };
start();
