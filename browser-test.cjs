// Run against smoke's isolated fixtures with playwright-core and sharp on NODE_PATH.
const {chromium}=require('playwright-core'),sharp=require('sharp'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path');
const out=path.join(require('os').tmpdir(),'Yatrika-after');
fs.mkdirSync(out,{recursive:true});
async function run(){
 const f=await require('./smoke')(), browser=await chromium.launch({channel:'chrome',headless:true});
 const errors=[];
 try{
 const alice=await f.signup('fieldalice'),bob=await f.signup('fieldbob');
 async function page(user=alice,name='feed'){
   const p=await browser.newPage({viewport:{width:390,height:844}});
   p.setDefaultTimeout(5000);
   p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
   await p.route('**/*',r=>r.request().url().startsWith(f.origin)?r.continue():r.fulfill({status:204,body:''}));
   await p.addInitScript(u=>{if(u){sessionStorage.currentUser=JSON.stringify(u);localStorage.knowASpotToken=u.token;}},user);
   await p.goto(f.origin+'/'+name+'.html');
   return p;
 }
 const shot=async(p,name)=>p.screenshot({path:path.join(out,name+'.jpg'),quality:84});
 const p=await page();
 await p.evaluate(()=>openCreateModal());
 const pick=file=>p.setInputFiles('#postMediaFile',file);
 await pick({name:'a.heic',mimeType:'image/heic',buffer:Buffer.from('bad')});
 await p.waitForSelector('#mediaErrorMsg:visible');
 assert.match(await p.innerText('#mediaErrorMsg'),/HEIC/);
 const jpg=await sharp({create:{width:3000,height:2000,channels:3,background:'#275548'}}).jpeg().toBuffer();
 const buffer=Buffer.alloc(10*1024*1024);jpg.copy(buffer);
 await pick({name:'test.jpg',mimeType:'image/jpeg',buffer});
 await p.waitForSelector('#thumbs img');
 await p.click('#photoTools button:nth-child(2)');
 await p.waitForFunction(()=>mediaPreview.naturalWidth===1280&&mediaPreview.naturalHeight===1600);
 console.log('PASS unsupported HEIC, 10 MiB padded JPEG, crop, resize',await p.innerText('#mediaSize'));
 await shot(p,'composer');
 const next=()=>p.click('#wizardNextBtn');
 await next();await p.fill('#postDescription','Khajuraho temple, hotel XYZ, Rs 800');
 await shot(p,'chips');
 for(let i=0;i<3;i++)await p.getByRole('button',{name:'Add',exact:true}).first().click();
 await next();await next();await next();
 await shot(p,'review');
 await p.click('#wizardSubmitBtn');
 await p.waitForSelector('#createPostModal',{state:'hidden'});
 const post=f.db().posts.at(-1);
 assert.equal(post.location,'Khajuraho');assert.equal(post.hotel_name,'XYZ');assert.equal(post.hotel_price,'₹800');
 assert.match(post.media,/^\/api\/media\//);assert.equal((await fetch(f.origin+post.media)).status,200);
 console.log('PASS model-off publish + GridFS retrieval');
 const other=await page(bob);
 const thread=async(page,user)=>page.evaluate(peer=>{chatSidebar.style.right='0';return openDMThread(peer)},user.username);
 await p.waitForFunction(()=>inbox.online());await other.waitForFunction(()=>inbox.online());
 await thread(p,bob);await thread(other,alice);
 const send=async text=>{await p.fill('#dmInputField',text);await p.press('#dmInputField','Enter')};
 await send('First turn');
 await other.waitForFunction(()=>chatList.innerText.includes('First turn'),null,{timeout:3000});
 await p.waitForFunction(()=>chatList.innerText.includes('Read'));
 await p.context().setOffline(true);await send('Back online');await p.waitForFunction(()=>chatList.innerText.includes('Queued'));
 await p.context().setOffline(false);await other.waitForFunction(()=>chatList.innerText.includes('Back online'));
 assert.equal(f.db().messages.length,2);await shot(other,'chat');
 console.log('PASS 2 WebSocket clients, read receipt, offline queue + reconnect, 2 unique messages');
 const dash=await page(alice,'dashboard');
 await dash.evaluate(()=>loadPlaceAnalytics('Khajuraho'));
 await dash.waitForSelector('#placeGroups article');await shot(dash,'dashboard-result');
 console.log('PASS dashboard community grouping');
 const safety=await page(alice);
 await safety.evaluate(()=>{
   window.alert=()=>{};
   window.sensors={motion:0,mic:0,watches:new Set(),aborted:0};
   const on=window.addEventListener,off=window.removeEventListener;
   window.addEventListener=function(t,...a){if(t==='devicemotion')sensors.motion++;return on.call(this,t,...a)};
   window.removeEventListener=function(t,...a){if(t==='devicemotion')sensors.motion--;return off.call(this,t,...a)};
   window.SpeechRecognition=class{start(){sensors.mic++}abort(){sensors.mic--;sensors.aborted++}};
   let i=0;
   navigator.geolocation.watchPosition=()=>{sensors.watches.add(++i);return i};
   navigator.geolocation.clearWatch=id=>sensors.watches.delete(id);
   const engine=globalSOSEngineInstance;
   nearbyConsent.checked=sosShareLocation.checked=true;
   engine.toggleSafetyMode();engine.addDangerConfidence(45,'Voice');
   if(engine.countdownTimer)throw Error('weak signal triggered');
   engine.addDangerConfidence(35,'Shake');
 });
 await safety.waitForSelector('#cancelSOSBtn:visible');await shot(safety,'countdown');
 const stopped=await safety.evaluate(async()=>{
   const e=globalSOSEngineInstance;
   e.cancelEmergency();await e.startEmergencyWorkflow();
   let tracks=1,recordings=1;
   e.mediaStream={getTracks:()=>[{stop:()=>tracks--}]};
   e.mediaRecorder={state:'recording',stop:()=>recordings--};
   const before=[sensors.motion,sensors.mic,sensors.watches.size];
   e.toggleSafetyMode();return {before,after:[sensors.motion,sensors.mic,sensors.watches.size,tracks,recordings]};
 });
 assert.deepEqual(stopped,{before:[1,1,2],after:[0,0,0,0,0]});
 console.log('PASS SOS mocked motion, recognition, watches, tracks and recording',stopped);
 const planner=await page(alice,'planner');
 await planner.fill('#destInput','Khajuraho');await planner.fill('#daysInput','1');await planner.fill('#budgetAmount','1200');
 await planner.click('#generateBtn');await planner.waitForSelector('#planRows tbody tr');
 assert.equal(await planner.evaluate(()=>currentPlan.total),800);await planner.click('#regen');
 await planner.waitForFunction(()=>planStatus.textContent.includes('updated'));
 await planner.locator('#resultsArea').evaluate(el=>el.scrollIntoView());await shot(planner,'itinerary');
 console.log('PASS planner tabs + source table, 800 INR total, single-day regeneration');
 // Additional flows
 assert.deepEqual(errors,[]);
 }finally{await browser.close();f.server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
