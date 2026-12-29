const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
(async()=>{
  const f=await require('./smoke')({mapMock:()=>Response.json({elements:[
    {type:'node',id:1,lat:19.073,lon:72.88,tags:{name:'Test Museum',tourism:'museum'}}
  ]}),updatesMock:url=>{
    const name=url.searchParams.get('name');
    const [latitude,longitude]=name==='Jaipur'?[26.92,75.82]:[28.61,77.21];
    return Response.json({results:[{name,latitude,longitude,country_code:'IN'}]});
  }});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const u=await f.signup('journeytest');
    await f.api('posts',{location:'Jaipur',must_visit_name:'Museum',media:'https://example.invalid/test.jpg'},u.token);
    const journey={origin:'Delhi',mode:'train',direction:'one'};
    const params={journey,destination:'Jaipur',travelers:2,days:1,budget:'5000'};
    const preview=await f.api('journey',params);
    assert(preview.options.length>=3&&preview.km>200);
    const one=preview.options[0];
    const round=await f.api('journey',{...params,journey:{...journey,direction:'return'}});
    assert.equal(round.options[0].total,one.total*2);
    const plan=await f.api('ai-planner',{...params,journey:{...journey,id:one.id}});
    assert.equal(plan.total,plan.budget_estimate.daily[0]+one.total);
    await f.api('ai-planner',{...params,journey:{...journey,id:one.id,limit:1}},null,400);
    await f.api('library/trips',{plan,preferences:params},u.token);
    const saved=(await f.api('library',undefined,u.token)).trips[0].plan;
    assert.equal(saved.total,plan.total);
    assert.equal(saved.getting_there.name,one.name);
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(7000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.fulfill({status:204,body:''}));
    await page.goto(f.origin+'/planner.html');
    await page.fill('#originInput','Delhi');await page.fill('#destInput','Jaipur');
    await page.fill('#travelerCount','2');await page.fill('#budgetAmount','5000');
    await page.selectOption('#travelMode','bus');
    await page.fill('#journeyLimit','100');
    await page.click('#refreshFares');
    await page.getByText(/No estimate fits/).waitFor();
    assert.equal(await page.locator('#fareChoices input:enabled').count(),0);
    await page.fill('#journeyLimit','2600');
    await page.selectOption('#journeyDirection','one');
    await page.click('#refreshFares');
    await page.locator('#fareChoices input:enabled').first().waitFor();
    await page.fill('#knownFare','450');
    await page.press('#destInput','Enter');
    await page.waitForSelector('#selectedJourney:visible');
    assert.match(await page.innerText('#selectedJourney'),/900/);
    assert.match(await page.innerText('#budgetNote'),/Delhi.*Jaipur.*Bus/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    f.provider.status=429;
    await page.goto(f.origin+'/planner.html');
    await page.fill('#destInput','Mumbai');
    await page.press('#destInput','Enter');
    await page.waitForSelector('#resultsArea:visible');
    assert.match(await page.innerText('#planRows'),/Test Museum/);
    assert.match(await page.innerText('#budgetNote'),/editable daily allowances/);
    const before=await page.innerText('#budgetLabel');
    await page.getByRole('button',{name:'Edit daily allowances'}).click();
    await page.fill('#tripDialog input:first-of-type','0',{strict:false});
    await page.getByText('Apply allowances').click();
    assert.notEqual(await page.innerText('#budgetLabel'),before);
    assert.deepEqual(errors,[]);
    console.log('PASS train & bus comparisons, group limits, round trip, override, saved totals and mobile itinerary');
  }finally{await browser.close();f.server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
