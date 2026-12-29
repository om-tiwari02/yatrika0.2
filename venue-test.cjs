const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
(async()=>{
  const f=await require('./smoke')({moderator:'reviewer',updatesMock:()=>Response.json({results:[
    {name:'Jaipur',country:'India',latitude:26.92,longitude:75.82}]}),mapMock:()=>Response.json({elements:[]})});
  const b=await chromium.launch({channel:'chrome',headless:true});
  try{
    const {api,signup}=f;
    const owner=await signup('keeper'),guest=await signup('visitor'),mod=await signup('reviewer');
    const place={name:'Test kitchen',category:'cafe',location:'Jaipur',lat:26.92,lng:75.821,
      gallery:['https://example.invalid/photo.jpg'],hours:'8 am to noon',availability:'By appointment'};
    await api('businesses',{...place,lng:190},owner.token,400);
    await api('businesses',{...place,gallery:['javascript:bad']},owner.token,400);
    const {id}=await api('businesses',place,owner.token),path='businesses/'+id,route=path+'/reviews';
    assert.equal((await api('explore?city=Jaipur')).places.length,0);
    await api(path+'/verification',{verified:true},mod.token,200,'PATCH');
    assert.equal((await api('explore?city=Jaipur')).places[0].listing,String(id));
    const review={stars:4,note:'Nice breakfast'};
    await api(route,review,owner.token,403);
    await api(route,{...review,stars:7},guest.token,400);
    const p=await b.newPage({viewport:{width:390,height:844}});
    const errors=[];
    p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.fulfill({status:204,body:''}));
    await p.addInitScript(t=>localStorage.knowASpotToken=t,guest.token);
    await p.goto(f.origin+'/businesses.html?listing='+id);
    await p.locator('#listingReviews select').selectOption('4');
    await p.fill('#listingReviews textarea',review.note);
    await p.click('#listingReviews button');
    await p.getByText('Your review is pending.').waitFor();
    assert.equal((await api(route)).entries.length,0);
    await api('admin/reviews',undefined,guest.token,403);
    const pending=await api('admin/reviews',undefined,mod.token);
    await api('admin/reviews/'+pending.rows[0].id,{status:'approved'},mod.token,200,'PATCH');
    const stats=await api(route,undefined,owner.token);
    assert.equal(stats.rating,4);
    assert(stats.stats.opens>0);
    assert.equal((await api(route)).stats,null);
    assert.deepEqual(errors,[]);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await api(path,place,owner.token,200,'PUT');
    assert.equal((await api('explore?city=Jaipur')).places.length,0);
    await api(path,undefined,owner.token,200,'DELETE');
    assert.equal(f.db().reviews.length,0);
    console.log('PASS verified map pins, listing edits, review submission, moderation, visibility and owner insights');
  }finally{await b.close();f.server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
