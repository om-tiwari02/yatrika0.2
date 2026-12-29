const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const fixture=require('./smoke');

async function run(){
  let now=Date.now(),lookups=0;
  const f=await fixture({now:()=>now,updatesMock:u=>Response.json(u.host.includes('geocoding')?{results:[
    {name:'Jaipur',country:'India',latitude:26.92,longitude:75.82}]}:{}),
    mapMock:()=>{lookups++;return Response.json({elements:[{type:'way',id:1,center:{lat:26.921,lon:75.82},tags:{name:'City Museum',tourism:'museum'}},
      {type:'node',id:2,lat:26.921,lon:75.824,tags:{name:'Coffee Shop',amenity:'cafe'}}]});},
    crowdMock:u=>Response.json(u.pathname.endsWith('live')?{status:'OK',analysis:{venue_live_busyness_available:true,venue_live_busyness:94}}:
      {status:'OK',venues:[{venue_name:'City Museum',venue_id:'fixture',venue_lat:26.921,venue_lng:75.82,day_raw:[20]}]})});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const {api,signup}=f;
    const members=await Promise.all(['first','second','third'].map(signup));
    const path='explore?city=Jaipur',vote={spot:'way-1',level:'Busy'};
    const result=await api(path);
    assert.equal(result.places.length,2);
    assert.equal(result.places[0].crowd.level,'Quiet');
    assert.equal(result.places[1].crowd,null);
    await api('explore/report',vote,null,401);
    for(const u of [...members.slice(0,2),members[0]]){
      const r=await api('explore/report',vote,u.token);
      assert.equal(r.published,false);
    }
    assert.equal((await api(path)).places[0].crowd.community,null);
    await api('explore/report',vote,members[2].token);
    const {places}=await api(path);
    assert.equal(places[0].crowd.score,55);
    assert.equal(places[0].crowd.reports,3);
    assert(!JSON.stringify(places).includes(members[0].username));
    assert.equal(lookups,1);
    const p=await browser.newPage({viewport:{width:390,height:844}});
    p.setDefaultTimeout(6000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>r.request().url().startsWith(f.origin+'/')?r.continue():r.fulfill({status:204,body:''}));
    let denied=0,backup=0;
    await p.route('https://tile.openstreetmap.org/**',r=>{denied++;return r.abort('failed');});
    await p.route('**/api/streets/**',r=>{
      backup++;
      return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path d="M0 0 L256 256" stroke="black"/></svg>'});
    });
    await p.addInitScript(t=>localStorage.knowASpotToken=t,members[0].token);
    await p.goto(f.origin+'/dashboard.html');
    await p.waitForSelector('#cityMap img.leaflet-tile-loaded[src*="/api/streets/"]');
    assert(denied&&backup,'failed standard tiles must switch to alternate streets');
    await p.fill('#placeSearchInput','Manali');
    await p.waitForFunction(()=>document.getElementById('exploreName').innerText.includes('Himachal Pradesh'));
    assert.equal(lookups,1,'preview does not request places');
    await p.fill('#placeSearchInput','Jaipur');
    await p.press('#placeSearchInput','Enter');
    await p.waitForSelector('#cityMap canvas');
    await p.click('#heatToggle');
    assert.equal(await p.locator('#cityMap canvas').count(),0);
    await p.getByRole('button',{name:'Sights',exact:true}).click();
    assert.equal(await p.locator('#placeEntries button').count(),1);
    await p.click('#placeEntries button');
    await p.getByRole('button',{name:'Check live'}).click();
    await p.getByText('Latest reading · Busy').waitFor();
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const firstTile=await p.locator('#cityMap .leaflet-tile').first().getAttribute('src');
    await p.fill('#placeSearchInput','Mumbai');
    await p.click('#searchPlaceBtn');
    await p.waitForFunction(()=>document.querySelector('#exploreName').textContent.includes('Maharashtra'));
    await p.waitForFunction(src=>[...document.querySelectorAll('#cityMap .leaflet-tile')].some(t=>t.src!==src),firstTile);
    await p.fill('#mapFilter','Jaipur');
    await p.press('#mapFilter','Enter');
    await p.waitForFunction(()=>document.querySelector('#exploreName').textContent.includes('Rajasthan'));
    await p.waitForSelector('#placeEntries button');
    await p.fill('#mapFilter','City Museum');
    await p.press('#mapFilter','Enter');
    await p.waitForSelector('.leaflet-popup');
    assert.match(await p.innerText('.leaflet-popup'),/City Museum/);
    assert.equal((await fetch(f.origin+'/api/streets/5/90/14.svg')).status,400);
    assert.deepEqual(errors,[]);
    now+=3601000;
    assert.equal((await api(path)).places[0].crowd.reports,0);
    console.log('PASS blocked tile recovery, map search, place selection, aggregation, report expiry and live readings');
  }finally{await browser.close(); f.server.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
