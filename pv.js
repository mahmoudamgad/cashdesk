const p=require('puppeteer-core');
(async()=>{const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:'new'});
const pg=await b.newPage();await pg.setViewport({width:390,height:844,deviceScaleFactor:2});
await pg.goto(require('fs').readFileSync('/tmp/pv.txt','utf8').trim(),{waitUntil:'networkidle2'});
await new Promise(r=>setTimeout(r,2500));await pg.screenshot({path:'/downloads/pv.png',fullPage:true});await b.close();})().catch(e=>{console.error(e);process.exit(1)});
