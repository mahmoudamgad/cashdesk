const p=require('puppeteer-core');const B='https://cashdesk-75c5.onrender.com';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
(async()=>{const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage();await pg.setViewport({width:390,height:844,deviceScaleFactor:2});
pg.on('dialog',d=>d.accept());
const errs=[];pg.on('pageerror',e=>errs.push(e.message));
const T=async(t,sel='button,a,.item,.card')=>{const hs=await pg.$$(sel);for(const h of hs){const x=await h.evaluate(e=>e.innerText);if(x&&x.includes(t)&&await h.isIntersectingViewport().catch(()=>false)){await h.click();await sleep(700);return}}
 for(const h of hs){const x=await h.evaluate(e=>e.innerText);if(x&&x.includes(t)){await h.evaluate(e=>e.scrollIntoView({block:'center'}));await sleep(200);await h.click();await sleep(700);return}}throw new Error('no '+t)};
const ty=async(id,v)=>{await pg.click(id,{clickCount:3});await pg.type(id,String(v))};
await pg.goto(B,{waitUntil:'networkidle2'});
await pg.click('#m2');await pg.waitForSelector('#shop');
await ty('#shop','محل النور');await ty('#name','محمود');await ty('#u','demo2');await ty('#p','demo12345');await pg.click('#go');await pg.waitForSelector('.nav a',{timeout:30000});await sleep(1000);
// wallet
await pg.click('.nav a[data-k=wallets]');await sleep(2500);await pg.screenshot({path:'/downloads/dbg.png'});console.log(await pg.$eval('#view',e=>e.innerText.slice(0,200)));await pg.waitForSelector('#addw',{timeout:5000});await pg.click('#addw');await sleep(400);await ty('#wn','فودافون كاش 1');await ty('#wb','30000');await pg.click('#sv');await sleep(1200);
// machine
await pg.click('.nav a[data-k=more]');await sleep(800);await T('ماكينات الدفع','.item');await T('إضافة ماكينة','button');await ty('#mn','فوري 1');await ty('#mb','2000');await pg.click('#sv');await sleep(1200);
await T('خدمة / فاتورة','button');await ty('#ma','350');await ty('#mf','7');await pg.click('#sv');await sleep(1200);
await pg.screenshot({path:'/downloads/m-1.png'});
// product + sale
await pg.click('.nav a[data-k=more]');await sleep(700);await T('المنتجات والمبيعات','.item');await T('منتج جديد','button');await ty('#pn','كفر موبايل');await ty('#pp2','60');await ty('#pc2','35');await ty('#ps2','20');await ty('#pm2','5');await pg.click('#sv');await sleep(1200);
await T('بيع','button');await ty('#sq','3');await pg.click('#sv');await sleep(1200);
await pg.screenshot({path:'/downloads/m-2.png'});
// repair
await pg.click('.nav a[data-k=more]');await sleep(700);await T('الصيانة','.item');await T('جهاز جديد','button');await ty('#rd','سامسونج A12');await ty('#rn','علي');await ty('#ri','الشاشة مكسورة');await ty('#rpr','800');await ty('#rdp','200');await pg.click('#sv');await sleep(1200);
await T('سامسونج A12','.item');await ty('#xc','300');await pg.click('#nx');await sleep(1000);
await pg.screenshot({path:'/downloads/m-3.png'});
// shortage
await pg.click('.nav a[data-k=more]');await sleep(700);await T('النواقص والطلبيات','.item');await T('صنف ناقص','button');await ty('#si','شاحن تايب سي');await ty('#sqn','10');await ty('#ssu','الأمل');await pg.click('#sv');await sleep(1200);
await T('اتطلب','a');await pg.screenshot({path:'/downloads/m-4.png'});
// SMS
await pg.click('.nav a[data-k=more]');await sleep(700);await T('قراءة رسالة SMS','.item');await pg.type('#smst','تم استلام مبلغ 1,500.00 جنيه من 01012345678 بنجاح. رصيدك الحالي 4,200.50 جنيه');await pg.click('#rd');await sleep(600);
await pg.screenshot({path:'/downloads/m-5.png'});
await T('تجهيز العملية','button');await ty('#c','15');await pg.screenshot({path:'/downloads/m-6.png'});await pg.click('#save');await sleep(1500);
// home
await pg.click('.nav a[data-k=home]');await sleep(1500);await pg.screenshot({path:'/downloads/m-7.png'});
console.log('errors',errs);await b.close();})().catch(e=>{console.error('FAIL',e.message);process.exit(1)});
