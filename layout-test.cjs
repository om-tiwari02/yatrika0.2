const {chromium}=require('playwright-core'),sharp=require('sharp'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.join(require('os').tmpdir(),'Yatrika-after');
fs.mkdirSync(out,{recursive:true});
async function run(){
 const f=await require('./smoke')(),browser=await chromium.launch({channel:'chrome',headless:true});
 const errors=[],result=[],tiles=[];
 try{
 const pages=['index','auth','feed','planner','dashboard','businesses'];
 for(const [row,[width,height]] of [[360,740],[390,844],[768,1024],[1024,768],[1440,900]].entries()){
   const context=await browser.newContext({viewport:{width,height}});
   await context.route('**/*',r=>r.request().url().startsWith(f.origin)?r.continue():r.fulfill({status:204,body:''}));
   await Promise.all(pages.map(async(name,col)=>{
     const p=await context.newPage();p.setDefaultTimeout(8000);
     p.on('pageerror',e=>errors.push([name,width,e.message]));
     await p.goto(f.origin+'/'+name+'.html');await p.waitForTimeout(550);
     const size=await p.evaluate(()=>document.documentElement.scrollWidth);
     const buffer=await p.screenshot({path:path.join(out,name+'-'+width+'.jpg'),quality:82});
     tiles.push({input:await sharp(buffer).resize(240,335,{fit:'contain',background:'#202525'}).jpeg().toBuffer(),left:col*242,top:row*337});
     result.push({name,width,height,size});
     if(name==='index'&&[390,1440].includes(width)){
       await p.mouse.wheel(0,1100);
       await p.waitForFunction(()=>+document.documentElement.style.getPropertyValue('--panel2-opacity')>.8);
       await p.locator('.language-switcher').click();
       assert(!await p.evaluate(()=>document.body.innerText.includes('undefined')));
       await p.locator('.language-switcher').click();
       for(const [pos,css] of [[1100,'--panel2-opacity'],[2340,'--panel3-opacity'],[3700,'--sights-opacity']]){
         await p.evaluate(y=>window.lenis?lenis.scrollTo(y,{immediate:true}):scrollTo(0,y),pos);
         await p.waitForFunction(v=>+document.documentElement.style.getPropertyValue(v)>.9,css);
         await p.screenshot({path:path.join(out,'scroll-'+width+'-'+pos+'.jpg')});
       }
       const before=await p.locator('.sight-card.is-active h3').innerText();
       await p.click('.sight-next');await p.waitForTimeout(300);
       assert.notEqual(before,await p.locator('.sight-card.is-active h3').innerText());
       console.log('PASS scroll transitions & slide change',width);
     }
   }));
   await context.close();
 }
 const overflow=result.filter(r=>r.size>r.width);
 await sharp({create:{width:1452,height:1685,channels:3,background:'#000'}}).composite(tiles).jpeg().toFile(path.join(out,'overview.jpg'));
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({result,errors,overflow},null,2));
 console.log('Layouts',result.length,'Errors',errors,'Overflow',overflow);
 assert.deepEqual([...errors,...overflow],[]);
 }finally{await browser.close();f.server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
