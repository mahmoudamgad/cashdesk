const p=require('puppeteer-core');const B='https://cashdesk-75c5.onrender.com';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
(async()=>{const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage();await pg.setViewport({width:390,height:844});
await pg.goto(B,{waitUntil:'networkidle2'});
await pg.click('#m2');await pg.waitForSelector('#shop');
for(const [s,t] of [['#shop','abc'],['#u','livecheck'],['#p','livecheck123']]){await pg.type(s,t);console.log(s,await pg.$eval(s,e=>e.value));}
await sleep(1000);console.log('later',await pg.$eval('#p',e=>e.value.length),await pg.$eval('#u',e=>e.value));
await b.close();})();
