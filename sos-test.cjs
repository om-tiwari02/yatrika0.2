// Isolated browser test. No real contacts, network services, GPS or microphone input.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const phones=['+12025550101','+12025550102','+12025550103'];
async function run(){
  const sent=[],challenges=[];
  const f=await require('./smoke')({smsMock:async(url,body)=>{
    if(url.endsWith('/Verifications')){
      assert.equal(body.get('Channel'),'sms');
      const sid=String(challenges.push(body.get('To')));
      return Response.json({status:'pending',sid});
    }
    if(url.endsWith('/VerificationCheck'))return Response.json({
      status:body.get('Code')==='123456'?'approved':'pending',to:challenges[+body.get('VerificationSid')-1]});
    assert(url.endsWith('/Messages.json'));
    sent.push(Object.fromEntries(body.entries()));
    return Response.json({sid:'mock',status:'queued'});
  }});
  const browser=await chromium.launch({channel:'chrome',headless:true,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try{
    const user=await f.signup('traveler'),second=await f.signup('another');
    const p=await browser.newPage({viewport:{width:820,height:900}});
    p.setDefaultTimeout(5000);
    const errors=[];
    p.on('pageerror',err=>errors.push(err.message));
    p.on('dialog',dialog=>dialog.accept());
    const drafts=[];
    await p.context().route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===f.origin)return route.continue();
      if(url.origin==='https://web.whatsapp.com'&&url.pathname==='/send'){
        drafts.push(url);
        return route.fulfill({status:200,contentType:'text/html',body:'Fake WhatsApp draft'});
      }
      return route.abort();
    });
    await p.addInitScript(u=>{
      sessionStorage.currentUser=JSON.stringify(u);localStorage.knowASpotToken=u.token;
      window.SpeechRecognition=class{start(){this.onstart?.()}abort(){}};
      navigator.geolocation.watchPosition=success=>{
        setTimeout(()=>success({coords:{latitude:26.91,longitude:75.78,accuracy:15}}),30);
        return 5;
      };
      navigator.geolocation.clearWatch=()=>{};
    },user);
    await p.goto(f.origin+'/feed.html');
    const toggle=p.getByRole('switch',{name:'Safety Mode'});
    assert(await toggle.isVisible());
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    for(const [width,button] of [[1366,'#quickSosBtn'],[390,'#mobileSosBtn'],[820,'#mobileSosBtn']]){
      await p.setViewportSize({width,height:800});
      await p.waitForSelector(width>=1140?'.feed-right-sidebar #feedSafetySwitch':'#mobileSafetyDock #feedSafetySwitch');
      if(width>=1140)assert(await p.evaluate(()=>feedSafety.nextElementSibling===travelerSos&&travelerSos.nextElementSibling===manageSosContacts));
      await p.click(button);
      await p.waitForSelector('#cancelSOSBtn:visible');
      assert.match(await p.innerText('#sosHandoff'),/No contact saved/);
      assert(!await p.isVisible('#sosConfirmModal'));
      await p.click('#cancelSOSBtn');
    }
    assert.equal(sent.length,0);
    console.log('PASS desktop, phone and tablet SOS start countdown directly');
    await p.click('#manageSosContacts');
    assert(!await p.isVisible('#sosCountdownOverlay'));
    await p.check('#sosShareLocation');
    for(let i=0;i<3;i++)await p.fill('#emergencyPhone'+(i+1),phones[i]);
    await p.fill('#emergencyPhone3',phones[0]);
    await p.click('#sosContacts [type=submit]');
    assert((await p.innerText('#contactsStatus')).includes('different'));
    await p.fill('#emergencyPhone3',phones[2]);
    await p.click('#sosContacts [type=submit]');
    await p.click('#contactVerify0 button');
    await p.fill('#contactVerify0 input','123456');
    await p.click('#contactVerify0 button');
    await p.waitForFunction(()=>contactVerify0.textContent.includes('enabled'));
    await p.reload();await p.click('#manageSosContacts');
    assert.equal(await p.inputValue('#emergencyPhone3'),phones[2]);
    assert(await p.isChecked('#sosShareLocation'));
    const contact=await p.evaluate(()=>globalSOSEngineInstance.savedContacts()[0]);
    const fake={contacts:[contact],client_id:'untrusted-01'};
    await f.api('sos/trigger',fake,second.token);
    await f.api('sos/trigger',{...fake,contacts:[{...contact,phone:phones[1]}]},user.token);
    await f.api('sos/trigger',fake);
    assert.equal(sent.length,0);
    console.log('PASS three saved contacts, duplicate rejection, opt-in and account-bound verification');
    await p.click('#sosCancelBtn');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    assert((await p.innerText('#feedListening')).includes('Listening'));
    assert(await p.isChecked('#feedLocation'));
    assert((await p.innerText('#feedDelivery')).includes('WhatsApp draft'));
    assert(!await p.evaluate(()=>globalSOSEngineInstance.canAutoSend({channel:'whatsapp',proof:'old',expires:Date.now()+5000})));
    await p.evaluate(()=>globalSOSEngineInstance.triggerCountdown('Preview'));
    assert.match(await p.innerText('#sosHandoff'),/0101.*tap Send/);
    assert(!(await p.innerText('#sosHandoff')).includes(phones[0]));
    await p.click('#cancelSOSBtn');
    const speak=text=>p.evaluate(text=>{
      const e=globalSOSEngineInstance;
      e.recognition.onresult({resultIndex:0,results:[[{transcript:text}]]});
      return !!e.countdownTimer;
    },text);
    assert.equal(await speak('helpful information'),false);
    for(const phrase of ['Help me','बचाओ','madad','aaaa','police']){
      assert(await speak(phrase));
      await p.click('#cancelSOSBtn');
    }
    assert.equal(sent.length,0);
    assert.equal(drafts.length,0);
    const popup=p.waitForEvent('popup',{timeout:16000});
    assert(await speak('Bachao'));
    await speak('I am near the gate');
    const tab=await popup;
    await tab.waitForURL('https://web.whatsapp.com/send?**');
    await tab.close();
    await p.waitForFunction(()=>sosSmsStatus.textContent.includes('queued'));
    assert.equal(sent.length,1);
    assert.equal(sent[0].To,phones[0]);
    assert(sent[0].Body.includes('Bachao I am near the gate'));
    assert(sent[0].Body.includes('maps?q=26.91,75.78'));
    assert.equal(drafts.length,1);
    assert.equal(drafts[0].searchParams.get('phone'),phones[0].slice(1));
    assert(drafts[0].searchParams.get('text').includes('Bachao I am near the gate'));
    assert(drafts[0].searchParams.get('text').includes('maps?q=26.91000,75.78000'));
    assert.equal(await p.locator('#sosShares a:visible').count(),0);
    assert.equal(await p.locator('#sosShares details a').count(),5);
    const last=f.db().sos_alerts.at(-1);
    assert(!JSON.stringify(last).includes(phones[0])&&!last.transcript);
    await f.api('sos/trigger',{...fake,client_id:last.client_id},user.token);
    assert.equal(sent.length,1);
    await p.click('#deactivateSOSBtn');
    await p.evaluate(()=>{
      const e=globalSOSEngineInstance;
      const tracks=e.soundStream.getTracks();
      e.toggleSafetyMode();
      if(tracks.some(t=>t.readyState!=='ended'))throw Error('Sound sensor active');
    });
    console.log('PASS direct WhatsApp Web draft with GPS and transcript, cancellation, retry and sensor shutdown');
    await p.evaluate(async()=>{
      // A synthetic audio stream exercises the analyser, without access to a physical mic.
      const ctx=window.testAudio=new AudioContext();
      await ctx.resume();
      const oscillator=window.tone=ctx.createOscillator();
      const target=ctx.createMediaStreamDestination();
      oscillator.frequency.value=520;
      oscillator.connect(target);
      navigator.mediaDevices.getUserMedia=async()=>target.stream;
      const e=globalSOSEngineInstance;
      e.toggleSafetyMode();
      oscillator.start();
    });
    await p.waitForTimeout(500);
    assert(!await p.isVisible('#sosCountdownOverlay'));
    await p.waitForSelector('#cancelSOSBtn:visible');
    await p.click('#cancelSOSBtn');
    await p.evaluate(async()=>{
      tone.stop();
      globalSOSEngineInstance.toggleSafetyMode();
      await testAudio.close();
    });
    assert.equal(sent.length,1);
    console.log('PASS brief sound ignored, sustained sound starts a cancellable countdown');
    await p.evaluate(()=>{
      const engine=globalSOSEngineInstance;
      sosShareLocation.checked=false;
      engine.smsAvailable=false;
      window.open=()=>null;
      engine.launchWhatsAppApp=url=>{window.appDraft=url;};
      engine.triggerText='Help me';
      engine.startEmergencyWorkflow();
    });
    await p.waitForFunction(()=>sosBroadcastStatus.textContent.includes('SOS recorded'));
    const appDraft=new URL(await p.evaluate(()=>window.appDraft));
    assert.equal(appDraft.protocol,'whatsapp:');
    assert.equal(appDraft.searchParams.get('phone'),phones[0].slice(1));
    assert(appDraft.searchParams.get('text').includes('Help me'));
    assert(!appDraft.searchParams.get('text').includes('google.com/maps'));
    await p.waitForTimeout(2150);
    assert.equal(await p.locator('#sosDelivery').getByRole('link').count(),0);
    assert.equal(await p.getByRole('link',{name:/open whatsapp draft/i}).count(),0);
    assert.equal(drafts.length,1);
    assert.equal(sent.length,1);
    await p.click('#deactivateSOSBtn');
    console.log('PASS WhatsApp app handoff, private location and no extra draft prompt');
    await p.route('**/api/sos/trigger',r=>r.abort());
    await p.evaluate(()=>{
      navigator.geolocation.watchPosition=(_,denied)=>{setTimeout(()=>denied({code:1}),20);return 8;};
      sosShareLocation.checked=true;
      globalSOSEngineInstance.startEmergencyWorkflow();
    });
    await p.waitForFunction(()=>sosBroadcastStatus.textContent.includes('Alert not confirmed'));
    assert.match(await p.innerText('#sosGpsText'),/permission denied/);
    assert.equal(await p.locator('#sosShares a[href^="sms:"]').count(),3);
    assert(!(await p.evaluate(()=>window.appDraft)).includes('maps'));
    await p.click('#deactivateSOSBtn');
    console.log('PASS denied GPS and offline alert with SMS fallback');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();f.server.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
