const p=require('puppeteer-core');const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
(async()=>{const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage();await pg.setViewport({width:390,height:844,deviceScaleFactor:2});
await pg.goto('https://cashdesk-75c5.onrender.com',{waitUntil:'networkidle2'});
await pg.type('#u','demo2');await pg.type('#p','Zx93kqPmL42vt');await pg.click('#go');await pg.waitForSelector('.nav a');await sleep(3500);
await pg.screenshot({path:'/downloads/f-1.png'});
await pg.click('[data-go=machines]');await sleep(3000);await pg.screenshot({path:'/downloads/f-2.png'});
await pg.click('#bk');await sleep(2500);await pg.click('[data-go=sales]');await sleep(3000);await pg.screenshot({path:'/downloads/f-3.png'});
await b.close();})();
