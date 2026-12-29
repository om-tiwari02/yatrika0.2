const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const fixture=require('./smoke');
async function run(){
  const f=await fixture({moderator:'reviewer'});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const owner=await f.signup('author'),member=await f.signup('reader'),mod=await f.signup('reviewer');
    await f.api('posts',{media:'https://example.invalid/park.jpg',location:'Pune',description:'Park walk'},owner.token);
    const errors=[];
    async function visit(user){
      const p=await browser.newPage({viewport:{width:390,height:844}});
      p.setDefaultTimeout(7000);
      p.on('pageerror',err=>errors.push(err.message));
      await p.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.abort());
      await p.addInitScript(u=>{
        sessionStorage.currentUser=JSON.stringify({id:u.id,username:u.username});
        localStorage.knowASpotToken=u.token;
      },user);
      await p.goto(f.origin+'/feed.html');
      return p;
    }
    const p=await visit(member);
    const button=(page,name)=>page.locator('#communityDialog').getByRole('button',{name,exact:true});
    await p.click('.post-menu-btn');
    await p.click('#sheetReportBtn');
    await p.fill('#communityDialog textarea','Needs review');
    await button(p,'Submit report').click();
    await p.waitForSelector('#communityDialog',{state:'hidden'});
    await p.click('.post-author-avatar');
    await p.click('#profilePrivacy');
    await Promise.all([p.waitForEvent('load'),button(p,'Block traveler').click()]);
    await p.click('#mobNavProfile');
    await p.click('#profilePrivacy');
    await button(p,'Unblock').click();
    await p.getByText('No blocked travelers.',{exact:false}).waitFor();
    assert.equal(await button(p,'Review reports').count(),0);
    const m=await visit(mod);
    await m.click('#mobNavProfile');
    await m.click('#profilePrivacy');
    await button(m,'Review reports').click();
    await m.getByText('Needs review',{exact:false}).waitFor();
    assert(await m.locator('#communityDialog').evaluate(e=>e.scrollWidth<=e.clientWidth));
    await m.fill('#communityDialog textarea','Check');
    await button(m,'Hide post').click();
    await m.getByText('No pending reports.').waitFor();
    await button(m,'Review history').click();
    await m.fill('#communityDialog textarea','Reviewed');
    await button(m,'Restore post').click();
    await m.getByText('@author · restored',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS mobile report, block/unblock, private moderator queue and reversible decision');
  }finally{await browser.close();f.server.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
