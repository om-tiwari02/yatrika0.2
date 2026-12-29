// Local test only. The injected provider never contacts an Aadhaar service.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const fixture = require('./smoke');
const route = 'auth/verify-professional';
const number = '2'.repeat(11)+'7';
const start = {aadhaar_no:number,consent:true};

async function run(){
  const hosted = await fixture({production:true});
  try {
    assert.equal((await hosted.api('capabilities')).creatorPreview, false);
  } finally { hosted.server.close(); }
  const off = await fixture();
  try {
    const member = await off.signup('unverified');
    assert.deepEqual(await off.api(route,undefined,member.token),{enabled:false,verified:false});
    await off.api(route+'/otp',start,null,401);
    await off.api(route+'/otp',start,member.token,503);
    await off.api(route,{...start,face_scan_verified:true},member.token,503);
    assert.equal(off.db().users.find(u=>u.id===member.id).is_verified_pro,false);
  } finally { off.server.close(); }

  let requests=0;
  const f = await fixture({creatorMock:(path,body)=>{
    if(path==='/otp'){
      assert.equal(body.aadhaar_no,number);
      assert.equal(body.consent,true);
      return Response.json({sent:true,reference:'test-'+(++requests)});
    }
    assert.equal(path,'/verify');
    if(body.otp==='999999')return Response.json({verified:true,reference:'unrelated'});
    return Response.json({verified:body.otp==='012345',reference:body.reference});
  }});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const user=await f.signup('traveler'),other=await f.signup('another');
    await f.api(route,{...start,face_scan_verified:true},user.token,400);
    await f.api(route+'/otp',{...start,consent:false},user.token,400);
    await f.api(route+'/otp',{...start,aadhaar_no:'1'.repeat(12)},user.token,400);
    assert.equal(requests,0);
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.context().route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.abort());
    await p.addInitScript(u=>{
      sessionStorage.currentUser=JSON.stringify({id:u.id,username:u.username});
      localStorage.knowASpotToken=u.token;
    },user);
    const url=f.origin+'/feed.html';
    await p.goto(url);
    await p.route('**/api/'+route,r=>r.fulfill({json:{enabled:false,verified:false}}),{times:1});
    await p.click('#feedUpgradeProWidget button');
    await p.waitForSelector('#demoCode');
    assert.equal(await p.isVisible('#aadhaarInput'),false);
    const firstCode=await p.textContent('#demoCode');
    assert.match(firstCode,/^\d{6}$/);
    await p.click('.pro-restart');
    const newCode=await p.textContent('#demoCode');
    assert.notEqual(newCode,firstCode);
    await p.fill('#demoOtp',firstCode);
    await p.click('.pro-submit');
    await p.waitForSelector('#demoError:not(:empty)');
    await p.fill('#demoOtp',newCode);
    await p.click('.pro-submit');
    await p.getByText('Demo complete').waitFor();
    assert.equal(requests,0);
    assert.equal(f.db().users.find(u=>u.id===user.id).is_verified_pro,false);
    assert.equal(await p.isVisible('#feedUpgradeProWidget'),true);
    console.log('PASS local demo OTP, code replacement and preview without profile changes');
    await p.click('.pro-close');
    await p.waitForSelector('#proVerifyModal',{state:'detached'});
    await p.click('#feedUpgradeProWidget button');
    await p.waitForSelector('#aadhaarInput:enabled');
    assert.equal(p.url(),url);
    await p.keyboard.press('Escape');
    await p.waitForSelector('#proVerifyModal',{state:'detached'});
    await p.setViewportSize({width:375,height:740});
    await p.click('#mobNavProfile');
    await p.click('#modalProfileUpgradeBtn');
    await p.waitForSelector('#aadhaarInput:enabled');
    assert(await p.locator('#proVerifyModal').evaluate(d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth));
    assert.equal(p.url(),url);
    async function pasteGrouped(value){
      await p.locator('#aadhaarInput').evaluate((input,text)=>{
        const clipboardData=new DataTransfer();
        clipboardData.setData('text',text);
        input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true}));
      },value);
      assert.equal(await p.inputValue('#aadhaarInput'),value.replaceAll(' ',''));
    }
    await pasteGrouped(number.match(/.{4}/g).join(' '));
    const response=p.waitForResponse(r=>r.url().endsWith(route+'/otp'));
    await p.click('.pro-submit');
    const {challenge}=await (await response).json();
    assert(challenge);
    await p.waitForSelector('#aadhaarInput[maxlength="6"]');
    assert.equal(await p.inputValue('#aadhaarInput'),'');
    await f.api(route,{challenge,otp:'012345'},other.token,410);
    await f.api(route,{challenge,otp:'999999'},user.token,503);
    await p.fill('#aadhaarInput','111111');
    await p.click('.pro-submit');
    await p.waitForSelector('#aadhaarError:not(:empty)');
    assert.equal(f.db().users.find(u=>u.id===user.id).is_verified_pro,false);
    await pasteGrouped('012 345');
    await p.click('.pro-submit');
    await p.waitForSelector('#proForm[hidden]',{state:'attached'});
    await p.click('.pro-close');
    await p.waitForSelector('#modalProfileBadge:not(.hidden)');
    assert.equal(p.url(),url);
    assert.equal(p.context().pages().length,1);
    assert.equal(await p.locator('#modalProfileUpgradeBtn').isVisible(),false);
    assert.equal(await p.evaluate(n=>(JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).includes(n),number),false);
    await f.api(route,{challenge,otp:'012345'},user.token,410);
    const duplicate=await f.api(route+'/otp',start,other.token);
    await f.api(route,{challenge:duplicate.challenge,otp:'012345'},other.token,409);
    const saved=f.db().users.find(u=>u.id===user.id);
    assert.equal(saved.is_verified_pro,true);
    assert.equal(saved.aadhaar_hash.length,64);
    assert(!JSON.stringify(saved).includes(number));
    assert(!JSON.stringify(saved).includes('012345'));
    assert.deepEqual(errors,[]);
    console.log('PASS in-page desktop and mobile Pro verification, provider failure, wrong OTP, replay and duplicate checks');
  }finally{await browser.close();f.server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
