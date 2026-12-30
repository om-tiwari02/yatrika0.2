// Local HTTP smoke test. Dependencies are injected only into these two modules.
// No project .env, real MongoDB, external API or mail delivery is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { once } = require('node:events');
const { Writable, Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { gunzipSync } = require('node:zlib');

async function fixture(options={}) {
  const env = { SESSION_SECRET: randomUUID(), MONGODB_URI: 'memory', GMAIL_USER: 'test@example.invalid',
    GMAIL_APP_PASSWORD: randomUUID(), GROQ_API_KEY: randomUUID() };
  if(options.crowdMock)Object.assign(env,{BESTTIME_API_KEY:randomUUID(),BESTTIME_ENABLED:'true'});
  if(options.production)Object.assign(env,{NODE_ENV:'production',PUBLIC_SITE_URL:'https://yatrika.example.invalid',SUPPORT_EMAIL:'support@example.invalid'});
  if(options.serverless)env.VERCEL='1';
  if(options.missingSecret)delete env.SESSION_SECRET;
  if(options.creatorMock)Object.assign(env,{AADHAAR_GATEWAY_URL:'https://creator.invalid',AADHAAR_GATEWAY_TOKEN:randomUUID()});
  if(options.testWorker)env.MODEL_SERVICE_URL=options.testWorker;
  if(options.smsMock)Object.assign(env,{TWILIO_ACCOUNT_SID:'mock',TWILIO_AUTH_TOKEN:'mock',
    TWILIO_FROM_NUMBER:'+12025550100',TWILIO_VERIFY_SERVICE_SID:'mock'});
  if(options.groqKey){env.GROQ_API_KEY=options.groqKey;env.ENABLE_WHISPER='true';}
  const mail = new Map(), files = new Map();
  let current, failWrite = false;
  const state = {
    findOne: async () => current,
    updateOne: async (_, update) => {
      if (failWrite) { failWrite = false; throw Error('Simulated failure'); }
      current = update.$set;
    }
  };
  class MongoClient {
    async connect() { await options.onConnect?.(); }
    async close() {}
    db() { return { command: async () => ({}), collection: () => state }; }
  }
  const buckets = new Map();
  class GridFSBucket {
    constructor(db,{bucketName}) {
      if (!buckets.has(bucketName)) buckets.set(bucketName,bucketName==='app_state_files' ? files : new Map());
      this.data=buckets.get(bucketName);
    }
    find({filename}) {
      const rows=[...this.data.values()].reverse().filter(f=>!filename||f.filename===filename);
      return {sort(){return this},limit(){return this},toArray:async()=>rows};
    }
    openDownloadStream(id,{start=0,end}={}) {return Readable.from([this.data.get(id).bytes.subarray(start,end)]);}
    openUploadStream(filename,{metadata}={}) {
      const id=randomUUID(), data=this.data;
      const stream=new Writable({write(bytes,_,done){data.set(id,{_id:id,filename,metadata,bytes,length:bytes.length});done();}});
      stream.id=id;
      return stream;
    }
    async delete(id){this.data.delete(id)}
  }
  const provider = {status:200,calls:0,plan:{itinerary:[{day:1,activities:[{ref:0,time:'09:00'}]}]}};
  async function mockFetch(url,optionsForFetch) {
    if(url.startsWith('https://overpass-api.de/'))return options.mapMock?options.mapMock(new URL(url)):Response.json({}, {status:503});
    if(url.startsWith('https://besttime.app/'))return options.crowdMock?options.crowdMock(new URL(url)):Response.json({}, {status:503});
    if(/^https:\/\/(?:news\.google\.com|(?:geocoding-api|api)\.open-meteo\.com)\//.test(url))
      return options.updatesMock?options.updatesMock(new URL(url)):Response.json({}, {status:503});
    if(/^https:\/\/en\.wiki(pedia|voyage)\.org\//.test(url))
      return options.searchMock?options.searchMock(new URL(url)):Response.json({query:{pages:[]}});
    if(options.creatorMock && url.startsWith('https://creator.invalid/')){
      assert.equal(optionsForFetch.headers.Authorization,'Bearer '+env.AADHAAR_GATEWAY_TOKEN);
      return options.creatorMock(new URL(url).pathname, JSON.parse(optionsForFetch.body));
    }
    if(options.smsMock&&new URL(url).host.endsWith('.twilio.com'))return options.smsMock(url,optionsForFetch.body);
    if(options.testWorker&&url.startsWith(options.testWorker+'/'))return fetch(url,optionsForFetch);
    if(env.ENABLE_WHISPER==='true'&&url.startsWith('https://api.groq.com/'))return fetch(url,optionsForFetch);
    provider.calls++;
    provider.last=optionsForFetch?.body;
    assert(url.startsWith('https://api.groq.com/'));
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'qwen/qwen3.8-27b' }] });
    return Response.json({ choices: [{ message: { content: JSON.stringify(provider.plan) } }] }, { status: provider.status });
  }
  function load(file) {
    const mod = {};
    const injected = name => {
      if (name === 'fs') return { existsSync: () => false };
      if (name === 'mongodb') return { MongoClient, GridFSBucket };
      if (name === 'nodemailer') return { createTransport: () => ({
        sendMail: async m => {
          if(options.mailError?.(m))throw Error('Mock email unavailable');
          const code=m.text.match(/\d{6}/)?.[0];
          if(code) mail.set(m.to,code);
        }
      }) };
      if (name === './cityMap' && options.now) return (app,deps)=>require(name)(app,{...deps,now:options.now});
      if (name === './accountRecovery' && options.now) {
        return (app, deps) => require(name)(app, {...deps, now:options.now});
      }
      if (name === './travelPlannerService') return load('travelPlannerService.js');
      return require(name);
    };
    compileFunction(fs.readFileSync(path.join(__dirname, file), 'utf8'),
      ['require','module','process','fetch','__dirname'], { filename: file })(injected, mod, { env }, mockFetch, __dirname);
    return mod.exports;
  }
  const handler = load('server.js');
  const { app, connectMongoStore, attachLive } = handler;
  assert.equal(typeof handler, 'function');
  if (!options.serverless) await connectMongoStore();
  const server = options.serverless
    ? require('node:http').createServer(handler).listen(0, '127.0.0.1')
    : app.listen(0, '127.0.0.1');
  if (!options.serverless) attachLive(server);
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let count = 0;
  async function api(route, body, token, status = 200, method = body ? 'POST' : 'GET') {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const result = await fetch(origin + '/api/' + route, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(options.testWorker?100000:5000) });
    assert.equal(result.status, status, method + ' ' + route + ' returned ' + result.status);
    count++;
    return result.json();
  }
  async function signup(username) {
    const email = username + '@example.invalid', password = randomUUID();
    const payload = { name: username, username, email, password };
    await api('auth/signup', payload);
    await api('auth/signup', payload, null, 429);
    const code = mail.get(email);
    assert(code);
    const user = await api('auth/signup/verify', { email, code });
    await api('auth/signup/verify', { email, code }, null, 400);
    const loggedIn = await api('auth/login', { username, password });
    assert.equal(user.id, loggedIn.id);
    if (username === options.moderator) env.ADMIN_USER_IDS=String(user.id);
    return loggedIn;
  }
  return { origin, server, signup, api, mail, provider,reconnect:connectMongoStore,
    backup:()=>JSON.parse(gunzipSync([...buckets.get('yatrika_backups').values()][0].bytes)),count: () => count,
    failNext: () => { failWrite = true; }, db: () => JSON.parse(gunzipSync(files.get(current.fileId).bytes)) };
}
module.exports = fixture;

async function smoke() {
  const f = await fixture();
  const { api, signup, db } = f;
  try {
    await api('health');
    const a = await signup('first'), b = await signup('second');
    await api('messages/threads', undefined, 'bad.token', 401);
    await api('posts/saved', undefined, null, 401);
    const media = 'https://example.invalid/photo.jpg';
    const post = await api('posts', { location: 'Jaipur — 26.9, 75.8', media, carousel_media: [media, media + '?2'] }, a.token);
    await f.reconnect();assert.deepEqual(f.backup(),db());await f.reconnect();
    console.log('PASS snapshot backup, reread + restart with isolated GridFS');
    const url = 'posts/' + post.id;
    const feed = await api('posts');
    assert.equal(feed[0].carousel_media.length, 2);
    await api(url, {}, b.token, 403, 'DELETE');
    await Promise.all([api(url + '/like', {}, b.token), api(url + '/comment', { text: 'hello' }, b.token), api(url + '/save', {}, b.token)]);
    assert.equal(db().comments.length, 1);
    assert.equal(db().posts[0].likes, 1);
    assert.equal((await api('posts/saved', undefined, b.token)).length, 1);
    await api('comments/' + db().comments[0].id + '/like', {}, a.token);
    await api('users/follow', {following_username:'first'}, b.token);
    assert((await api('notifications', undefined, a.token)).length);
    const story = await api('stories', { media }, a.token);
    await api('stories/' + story.id + '/view', {}, b.token);
    assert.equal((await api('stories')).length, 1);
    const storyPath='stories/'+story.id;
    assert.equal((await api(storyPath+'/viewers',undefined,a.token))[0].username,b.username);
    await api(storyPath+'/viewers',undefined,b.token,403);
    await api(storyPath,{},b.token,403,'DELETE');
    await api(storyPath,{},a.token,200,'DELETE');
    assert.equal(db().story_views.length,0);
    await Promise.all([1,2].map(()=>api('messages', { to_username:'second', text:'hello',client_id:'test-one' }, a.token)));
    assert.equal(db().messages.length,1);
    assert((await api('messages/threads', undefined, b.token))[0].unread);
    await api('messages/thread?peer=first', undefined, b.token);
    assert.equal(db().messages[0].read, true);
    const analytics = await api('dashboard/analyze-place', {location:'Jaipur'});
    assert.equal(analytics.trafficIndex, null);
    assert.equal(analytics.heatmapPoints.length, 1);
    const overview=await api('dashboard/analyze-place',{scope:'all',days:1});
    assert.deepEqual(overview.destinations,[{name:'Jaipur',count:1}]);
    assert.equal(overview.uploads[0].id,post.id);
    assert.equal(overview.uploads[0].photo,null);
    assert.equal(overview.crowdIndex,null);
    await api('dashboard/analyze-place',{scope:'all',days:-1},null,400);
    await api('dashboard/analyze-place',{},null,400);
    const dashboard=require('./dashboardService');
    const now=new Date().toISOString();
    const report={id:100,location:'Pune',description:'Road closed',created_at:now};
    const posts=[report,{...report,id:101,is_ai_altered:true},{...report,id:102,ai_trust_score:30},{...report,id:103,promotion_status:'Sponsored'}];
    const headlines=async()=>({ok:true,json:async()=>({articles:[{title:'Road closed in Pune',url:'https://example.invalid/news',seendate:now}]})});
    const checked=await dashboard.generatePlaceAnalytics('Pune',{posts},headlines);
    assert.equal(checked.userPostsCount,1);
    assert.deepEqual(checked.uploads.map(u=>u.id),[100]);
    const history=[report,{...report,id:104,description:'Museum',location:'Mumbai',created_at:new Date(Date.now()-8*86400000).toISOString()}];
    const recent=await dashboard.generatePlaceAnalytics('',{posts:history},headlines,{},()=>null,{overview:true,days:7});
    assert.equal(recent.destinations.length,2);
    assert.equal(recent.places.length,1);
    assert.equal(recent.uploads.length,1);
    assert.equal(recent.heatmapPoints.length,0);
    console.log('PASS dashboard overview, date range and source filtering');
    assert.equal(checked.notifications[0].status,'Confirmed by news');
    assert.equal(checked.notifications[0].news.time,now);
    const unmatched=await dashboard.generatePlaceAnalytics('Surat',{posts:[{...report,location:'Surat'}]},headlines);
    assert.equal(unmatched.notifications[0].status,'Community-reported only');
    console.log('PASS 3 trust exclusions, matched headline and unmatched advisory');
    const flagged=await api('posts',{location:'Jaipur',hotel_name:'FLAGGED-HOTEL',media:'data:image/jpeg;base64,'+Buffer.concat([Buffer.from([255,216,255]),Buffer.from('midjourney')]).toString('base64')},a.token);
    assert.equal(flagged.ai_audit.isAiAltered,true);
    assert.equal((await api('dashboard/analyze-place',{location:'Jaipur'})).userPostsCount,1);
    await api('ai-planner', {destination:'Jaipur',days:1});
    assert(!f.provider.last.includes('FLAGGED-HOTEL'));
    assert.equal(JSON.parse(f.provider.last).model,'qwen/qwen3.8-27b');
    assert.equal(JSON.parse(f.provider.last).reasoning_effort,'none');
    console.log('PASS altered photo excluded from planner prompt and dashboard');
    await api('ai-planner',{destination:'Unknown',days:1},null,503);
    f.provider.plan={itinerary:[]};
    const start=f.provider.calls;
    assert.equal((await api('ai-planner',{destination:'Jaipur',days:1})).generation,'community');
    assert.equal(f.provider.calls-start,2);
    f.provider.status = 429;
    const fallback=await api('ai-planner', {destination:'Jaipur'});
    assert.equal(fallback.generation,'community');assert.equal(fallback.itinerary.length,3);
    assert.equal(fallback.itinerary[0].activities[0].post_id,post.id);
    assert.equal(fallback.total,null);
    assert.equal((await api('destinations?planner=1'))[0].name,'jaipur');
    console.log('PASS invalid output retry and rate-limited community fallback');
    const directory=await api('businesses');
    assert(directory.length>=18);
    for(const category of ['travel','food','cafe','shops','transport','tours','packages']){
      const subset=await api('businesses?category='+category);
      assert(subset.length>=2 && subset.every(b=>b.category===category));
    }
    assert.equal(new Set(directory.map(row=>row.image)).size,directory.length);
    for(const row of directory){
      assert(row.source==='directory'&&!row.verified&&row.owner_id===null);
      assert(row.website.startsWith('https://')&&row.photo.author);
      assert.match(row.image,/^\/assets\/businesses\/[a-z-]+\.jpg$/);
      assert(fs.existsSync(path.join(__dirname,row.image)));
    }
    await api('businesses/'+directory[0].id,{},a.token,404,'DELETE');
    assert.equal((await api('businesses?category=food&location=Bengaluru'))[0].name,'Mavalli Tiffin Rooms');
    const listing = await api('businesses', {name:'Stay',location:'Jaipur',category:'hotel'}, a.token);
    const biz='businesses/'+listing.id;
    assert.equal(listing.owner_id,a.id);
    await api(biz,{},b.token,403,'DELETE');await api(biz,listing,b.token,403,'PUT');
    await api(biz+'/verification',{verified:true},b.token,403,'PATCH');
    await api(biz,{...listing,price_range:'2000-100'},a.token,400,'PUT');
    await api(biz,{...listing,phone:'xx'},a.token,400,'PUT');
    const edited=await api(biz,{...listing,owner_id:b.id,verified:true,price_range:'₹800 - ₹2,200/night'},a.token,200,'PUT');
    assert.equal(edited.owner_id,a.id);assert.equal(edited.verified,false);assert.equal(edited.price_max,2200);
    await api(biz,{},a.token,200,'DELETE');
    console.log('PASS business owner checks, verification, prices and phone validation');
    await api('sos/trigger', {coordinates:{lat:26,lng:75},dangerScore:80,username:'wrong'}, b.token);
    assert.equal(db().sos_alerts[0].username, 'second');
    const repeated={client_id:'offline-retry',dangerScore:90};
    await api('sos/trigger',repeated,a.token);await api('sos/trigger',repeated,a.token);
    assert.equal(db().sos_alerts.length,2);
    f.failNext();
    await api(url + '/like', {}, b.token, 503);
    assert.equal((await api('posts')).find(p=>p.id===post.id).likes, 1);
    await api(url, {}, a.token, 200, 'DELETE');
    assert.equal(db().comment_likes.length, 0);
    console.log('PASS', f.count(), 'HTTP requests against isolated fixtures');
  } finally { f.server.close(); }
}
async function researchSmoke(){
  const searched=[];
  let outage=false;
  const f=await fixture({updatesMock:url=>{
    const now=Date.now();
    if(url.hostname==='geocoding-api.open-meteo.com')return Response.json({results:[{name:'Jaipur',latitude:26.9,longitude:75.8}]});
    if(url.hostname==='api.open-meteo.com')return Response.json({current:{temperature_2m:22,time:Math.floor(now/1000),weather_code:1},timezone:'Asia/Kolkata'});
    const article=(name,age,url)=>'<item><title>'+name+' sees tourist crowds</title><pubDate>'+new Date(now-age*86400000).toUTCString()+'</pubDate><link>'+url+'</link></item>';
    const path='https://news.google.com/rss/articles/test';
    return new Response('<rss>'+article('Jaipur',9,path)+article('Mumbai',1,path)+
      article('Jaipur',0,'javascript:bad')+article('Jaipur',1,path)+'</rss>');
  },searchMock:url=>{
    searched.push(url.hostname);
    if(outage)throw Error('Simulated search outage');
    const page=url.hostname.includes('wikivoyage')
      ?{title:'Jaipur',extract:'Jaipur in India.\n== See ==\n1 Amber Fort. Historic site. Entry ₹100.\n2 City Palace. Palace in Jaipur.'}
      :{title:'Hawa Mahal',extract:'A palace in Jaipur.'};
    return Response.json({query:{pages:[page]}});
  }});
  try{
    const {api,provider}=f;
    const destination='Jaipur';
    for(const withPost of [false,true]){
      if(withPost){
        const user=await f.signup('researcher');
        await api('posts',{location:destination,description:'Garden walk',must_visit_name:'Central Park',media:'https://example.invalid/photo.jpg'},user.token);
      }
      provider.plan={summary:'Walk through the city and explore Amber Fort and the nearby sights.',posts:withPost?[0]:[],web:[0],crowd:'Busy',reason:'Recent visitor rush',visit:'Start at Amber Fort.',newsRef:0};
      const report=await api('dashboard/analyze-place',{location:destination});
      assert.equal(report.userPostsCount,Number(withPost));
      assert.equal(report.current.news.length,1);
      assert.equal(report.current.weather.temperature,22);
      assert.equal(report.brief.crowd.level,'Busy');
      assert.equal(report.brief.crowd.newsRef,0);
      assert(provider.last.includes('Jaipur sees tourist crowds'));
      assert.deepEqual(report.brief.sources,withPost?['groq','web','community_posts']:['groq','web']);
      assert.equal(report.brief.posts.length,Number(withPost));
      assert.equal(report.heatmapPoints.length,0);
      assert(provider.last.includes('Amber Fort'));
      assert.equal(provider.last.includes('Garden walk'),withPost);
      provider.plan={itinerary:[{day:1,extraMeals:500,extraLocalTravel:200,overnight:900,
        activities:[{ref:0,time:'09:00',minutes:90,inr:300},{ref:1,time:'11:00',minutes:60,inr:0}]}]};
      const plan=await api('ai-planner',{destination,travelers:2,days:1});
      assert.equal(plan.has_platform_post,withPost);
      assert.equal(plan.generation,'groq');
      assert.equal(plan.total,1000);
      assert.equal(plan.budget_estimate.estimated,1000);
      assert.equal(plan.budget_estimate.by_kind.Stay,0);
      assert.equal(plan.itinerary[0].activities[0].end_time,'10:30');
      assert.equal(plan.itinerary[0].activities[1].estimated_cost,0);
      assert(provider.last.includes('Entry ₹100'));
      assert.equal(JSON.parse(JSON.parse(provider.last).messages[1].content).travelers,2);
      assert.equal(plan.itinerary[0].activities[1].source,'web');
      assert.match(plan.itinerary[0].activities[1].url,/^https:\/\/en\.wikivoyage\.org\/wiki\/Jaipur/);
      assert(provider.last.includes('Hawa Mahal'));
      assert.equal(provider.last.includes('Central Park'),withPost);
    }
    assert.equal(searched.length,8);
    assert.equal(provider.calls,4);
    const firstDay=await api('ai-planner',{destination,days:1,travelers:2,tripDays:3,regenerateDay:1});
    assert.equal(firstDay.total,1900);
    await api('ai-planner',{destination,travelers:0},null,400);
    assert.deepEqual(require('./assets/tripBudget')([{activities:[{kind:'Food',cost:240,estimated_cost:300},{kind:'Visit',cost:null,estimated_cost:60}]}]).total,300);
    provider.status=429;
    const fallback=await api('ai-planner',{destination,days:1});
    assert.equal(fallback.generation,'mixed');
    assert(fallback.sources_used.includes('web')&&fallback.sources_used.includes('community_post'));
    provider.status=200;
    outage=true;
    provider.plan={itinerary:[{day:1,activities:[{ref:null,time:'09:00',title:'Museum walk',cost:500,post_id:1,url:'https://example.invalid'}]}]};
    const idea=await api('ai-planner',{destination:'Pune',days:1});
    const activity=idea.itinerary[0].activities[0];
    assert.equal(activity.source,'ai_suggestion');
    assert(!activity.url&&!activity.post_id);
    assert.equal(activity.cost,null);
    console.log('PASS two web searches and Groq for both pages with and without posts, source links and provider outages');
  }finally{f.server.close();}
}
if (require.main === module) smoke().then(researchSmoke).catch(err => { console.error(err); process.exitCode = 1; });
