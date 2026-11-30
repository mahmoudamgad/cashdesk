// Live check against the deployed site with real clicks. Owner is inserted straight into the DB (signup is gated by SETUP_CODE).
const p = require('puppeteer-core'); const { mkOwner } = require('./testutil'); const fs = require('fs');
const B = 'https://cashdesk-75c5.onrender.com'; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await mkOwner('محل النور', 'محمود', 'livecheck', 'Zx93kqPmL42vt');
  const b = await p.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
  const pg = await b.newPage(); await pg.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  const errs = [], csp = []; pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => { if (/Content Security Policy|Refused/i.test(m.text())) csp.push(m.text()); });
  const T = async (t, sel = 'button,a,.item,.card') => { for (let k = 0; k < 20; k++) { for (const h of await pg.$$(sel)) { const x = await h.evaluate((e) => e.innerText); if (x && x.includes(t)) { await h.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(150); await h.click(); await sleep(1000); return; } } await sleep(300); } throw new Error('no ' + t); };
  const ty = async (id, v) => { await pg.waitForSelector(id); await pg.$eval(id, (e) => { e.value = ''; }); await pg.type(id, String(v)); };
  const get = (path) => pg.evaluate(async (path) => { const r = await fetch('/api' + path, { headers: { authorization: 'Bearer ' + state.token } }); return r.headers.get('content-type').includes('json') ? r.json() : r.text(); }, path);
  await pg.goto(B, { waitUntil: 'networkidle2' }); await pg.waitForSelector('#u');
  console.log('signup tab hidden once an owner exists:', (await pg.$('#m2')) === null, '| signup api:', await pg.evaluate(async () => (await fetch('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop: 'x', name: 'x', username: 'hacker1', password: 'Passw0rd!!', setup_code: 'x' }) })).status));
  await ty('#u', 'livecheck'); await ty('#p', 'Zx93kqPmL42vt'); await pg.click('#go'); await pg.waitForSelector('.nav a', { timeout: 60000 }); await sleep(1500);
  // data: wallet + transaction
  await pg.click('.nav a[data-k=wallets]'); await pg.waitForSelector('#addw'); await pg.click('#addw'); await ty('#wn', 'فودافون 1'); await ty('#wb', '10000'); await pg.click('#sv'); await sleep(1800);
  await pg.click('.nav a[data-k=home]'); await sleep(1500); await pg.click('.nav a.plus'); await pg.waitForSelector('#a'); await ty('#a', '700'); await ty('#c', '5'); await pg.click('#save'); await sleep(2500);
  console.log('tx count:', (await get('/transactions')).length);
  // status page
  await pg.click('.nav a[data-k=more]'); await sleep(1200); await T('حالة النظام', '.item'); await sleep(1500);
  const st = await pg.$eval('#sheet', (e) => e.innerText.replace(/\s+/g, ' ')); console.log('status sheet:', st.slice(0, 200));
  await pg.screenshot({ path: '/downloads/live-status.png' }); await pg.evaluate(() => closeSheet());
  // backup -> restore round trip through the real file input
  const full = await get('/export/full.json'); fs.writeFileSync('/tmp/bk.json', typeof full === 'string' ? full : JSON.stringify(full));
  const before = { w: (await get('/wallets')).length, t: (await get('/transactions')).length };
  await pg.click('.nav a[data-k=more]'); await sleep(1000); await T('نسخة احتياطية', '.item'); await sleep(800);
  const fi = await pg.$('#rf'); await fi.uploadFile('/tmp/bk.json'); await sleep(2500);
  console.log('confirm box shown:', !!(await pg.$('#rc')));
  await pg.screenshot({ path: '/downloads/live-restore-confirm.png' });
  await pg.click('#rc'); await sleep(4000);
  const after = { w: (await get('/wallets')).length, t: (await get('/transactions')).length };
  console.log('restore before/after (replace, not doubled):', JSON.stringify(before), JSON.stringify(after), 'toast:', await pg.$eval('#toast', (e) => e.textContent));
  // SMS reader
  await pg.evaluate(() => { closeSheet(); }); await pg.click('.nav a[data-k=home]'); await sleep(1500); await T('رسالة SMS', '.shortcuts a'); await sleep(800);
  await pg.$eval('#smst', (e) => { e.value = 'تم استلام مبلغ ١٬٥٠٠٫٥٠ جنيه من ٠١٠١٢٣٤٥٦٧٨. رصيدك الحالي ٤٬٢٠٠ جنيه'; }); await pg.click('#rd'); await sleep(800);
  console.log('sms parsed:', (await pg.$eval('#smsr', (e) => e.innerText.replace(/\s+/g, ' '))).slice(0, 160)); await pg.evaluate(() => closeSheet());
  // accessibility: tap targets, labels, keyboard roles
  const a11y = await pg.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const small = [...document.querySelectorAll('button,a[role=button],select,input')].filter(vis).filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 60));
    const unl = [...document.querySelectorAll('input,select,textarea')].filter(vis).filter((e) => !e.labels.length && !e.getAttribute('aria-label')).length;
    const nonkb = [...document.querySelectorAll('a:not([href])')].filter((e) => e.tabIndex < 0).length;
    return { smallTargets: small.length, sample: small.slice(0, 3), unlabeledInputs: unl, nonKeyboardLinks: nonkb, lang: document.documentElement.lang, dir: document.documentElement.dir };
  }); console.log('a11y home:', JSON.stringify(a11y));
  // PWA
  const mf = await pg.evaluate(async () => { const m = await (await fetch('/manifest.json')).json(); const ic = await Promise.all(m.icons.map((i) => fetch(i.src).then((r) => r.status))); return { id: m.id, display: m.display, icons: ic, maskable: m.icons.some((i) => i.purpose === 'maskable'), sw: !!(await navigator.serviceWorker.getRegistration()) }; });
  console.log('pwa:', JSON.stringify(mf));
  const cdp = await pg.createCDPSession(); const ins = await cdp.send('Page.getInstallabilityErrors'); console.log('installability errors:', JSON.stringify(ins.installabilityErrors));
  await pg.screenshot({ path: '/downloads/live-home.png' });
  console.log('csp violations:', csp.length, 'page errors:', errs);
  await b.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
