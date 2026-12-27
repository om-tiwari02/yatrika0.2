// Only --live uses the configured Groq key. All data is generated for this test.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const local=require('./localModels');
async function run(){
  const online=process.argv.includes('--live');
  const groqKey=online?process.env.GROQ_API_KEY:null;
  if(online)assert(groqKey,'Configure GROQ_API_KEY before the live test.');
  const worker=local.start();
  let f;
  try{
    const testWorker=await worker.ready;
    f=await require('./smoke')({testWorker,groqKey});
    const {api}=f,author=await f.signup('modeltester');
    const health=()=>api('models/health');
    assert.deepEqual((await health()).configured.sort(),['clip','nlp','yolo']);
    const sample=process.argv.find(p=>p.endsWith('.jpg'))||'models/venv/Lib/site-packages/ultralytics/assets/bus.jpg';
    const photo='data:image/jpeg;base64,'+fs.readFileSync(sample).toString('base64');
    await api('models/warm',{},author.token);
    console.log('PASS worker connection and warm-up request');
    if(online){
      const audioFile=path.join(require('node:os').tmpdir(),'yatrika-voice-check.wav');
      if(fs.existsSync(audioFile)){
        const audio='data:audio/wav;base64,'+fs.readFileSync(audioFile).toString('base64');
        const response=await api('voice',{audio},author.token);
        assert.match(response.text,/bus/i);assert.match(response.text,/London/i);
        console.log('PASS live Whisper, synthetic speech');
      }
    }
    const caption='I visited London and Mumbai.';
    const before=Date.now();
    const first=await api('posts',{location:'London',description:caption,media:photo,hotel_name:'Test hotel',hotel_price:'800'},author.token);
    console.log('PASS publish while worker loads',Date.now()-before,'ms');
    const result=await api('suggest',{caption,photo},author.token);
    console.log('Worker status',await health());
    assert.match(result.Tags,/bus/);
    assert(result.Category);
    assert.match(result.Location,/London|Mumbai/);
    console.log('PASS editable YOLO tags, CLIP category and spaCy place',result);
    async function enriched(id){
      for(let n=0;n<300;n++){
        const p=f.db().posts.find(p=>p.id===id);
        if(Number.isFinite(p.clip_match))return p;
        await delay(100);
      }
      throw Error('Post enrichment did not complete');
    }
    const classification=await (await fetch(testWorker+'/analyze',{method:'POST',body:JSON.stringify({caption:'Road closed in London. Heavy rain in Paris.'}),signal:AbortSignal.timeout(6000)})).json();
    assert.match(classification.advisories.traffic,/Road closed/);
    assert.match(classification.advisories.weather,/Heavy rain/);
    const hindi=await api('suggest',{caption:'खजुराहो मंदिर, होटल आनंद, ₹800'},author.token);
    assert.equal(hindi.Location,'खजुराहो');assert.equal(hindi.HotelPrice,'₹800');
    console.log('PASS multilingual entities and spaCy advisory classification');
    const post=await enriched(first.id);
    assert(post.place_entities.includes('London'));
    const second=await api('posts',{location:'London',description:'A red bus on the road',media:photo},author.token);
    const reused=await enriched(second.id);
    assert.equal(reused.possible_reuse,true);
    console.log('PASS detached metadata, image-to-text match, reuse detection',reused.clip_match);
    if(online){
      const plan=await api('ai-planner',{destination:'London',days:1});
      assert.equal(plan.generation,'groq');
      assert(plan.itinerary[0].activities.every(a=>[first.id,second.id].includes(a.post_id)));
      console.log('PASS live Groq planner through HTTP with isolated posts');
      if(process.argv.includes('--browser')){
        const browser=await require('playwright-core').chromium.launch({channel:'chrome',headless:true});
        try{
          const p=await browser.newPage({viewport:{width:390,height:844}});
          await p.route('**/*',r=>r.request().url().startsWith(f.origin)?r.continue():r.fulfill({status:204,body:''}));
          await p.goto(f.origin+'/planner.html');
          await p.fill('#destInput','London');await p.fill('#daysInput','2');
          await p.click('#generateBtn');await p.waitForSelector('#planRows tbody tr',{timeout:35000});
          assert.equal(await p.evaluate(()=>currentPlan.generation),'groq');
          assert.equal(await p.locator('#dayTabsContainer button').count(),2);
          await p.locator('#dayTabsContainer button').last().click();
          await p.screenshot({path:path.join(require('node:os').tmpdir(),'yatrika-live-plan.jpg')});
          console.log('PASS two-day live Groq browser plan and tabs');
        }finally{await browser.close();}
      }
    }
  }finally{f?.server.close();worker.stop();}
}
run().catch(err=>{console.error(err.message);process.exitCode=1});
