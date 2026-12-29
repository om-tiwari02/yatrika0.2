// Research informs the travel brief. Counts, reports and map pins stay post-only.
const research=require('./travelResearch');
const updates=require('./destinationUpdates');

const INDIA_BOUNDS = { minLon: 68, maxLon: 97, minLat: 8, maxLat: 37 };

// Map a post's stored coordinates onto the India heatmap canvas.
function coordinatesToHeatmapPoint(post, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < INDIA_BOUNDS.minLat || lat > INDIA_BOUNDS.maxLat ||
      lon < INDIA_BOUNDS.minLon || lon > INDIA_BOUNDS.maxLon) return null;
  const x = ((lon - INDIA_BOUNDS.minLon) / (INDIA_BOUNDS.maxLon - INDIA_BOUNDS.minLon)) * 100;
  const y = ((INDIA_BOUNDS.maxLat - lat) / (INDIA_BOUNDS.maxLat - INDIA_BOUNDS.minLat)) * 100;
  if (!isFinite(x) || !isFinite(y)) return null;

  return {
    id: `post-${post.id}`,
    x: Math.max(2, Math.min(98, Number(x.toFixed(2)))),
    y: Math.max(2, Math.min(98, Number(y.toFixed(2)))),
    intensity: 0.5,
    type: 'community',
    title: `Community upload by @${post.username}`,
    detail: String(post.description || post.location).slice(0,140),
    username: post.username,
    created_at: post.created_at || null
  };
}


const trust=require('./trust');
const {topics,confirm}=require('./advisories');
async function generatePlaceAnalytics(location,db,request=fetch,env=process.env,advisory=()=>null,{overview=false,days=0}={}){
  const query=location.trim(), excluded={},flags=[],heatmapPoints=[],groups=new Map();
  const halfLife=+env.RECENCY_HALF_LIFE_DAYS>0?+env.RECENCY_HALF_LIFE_DAYS:7;
  const now=Date.now(), threshold=Number(env.TRUST_MIN_SCORE||60);
  const destinations=new Map(), uploads=[], lookups=new Set(), rates=new Map();
  let unknown=0;
  for(const p of db.posts){
    const place=trust.placeName(p.location);
    if(!place)continue;
    const key=place.toLowerCase();
    const reason=trust.reason(p,threshold);
    if(!reason&&!/^https?:\/\//i.test(place)){
      const option=destinations.get(key)||{name:place,count:0};
      option.count++;
      destinations.set(key,option);
    }
    if(!overview&&!trust.matches(p,query))continue;
    const age=(now-Date.parse(p.created_at))/86400000;
    if(days&&!(age>=0&&age<=days))continue;
    if(reason){excluded[reason]=(excluded[reason]||0)+1;continue;}
    if(!overview && age>=0) {
      const rate=String(p.hotel_price||'').match(/^(?:₹|INR|Rs\.?)?\s*([1-9][0-9,]*)\s*(?:\/|per\s+)night$/i);
      const amount=rate&&Number(rate[1].replaceAll(',',''));
      if(p.hotel_name?.trim()&&amount>0&&amount<10000000){
        const hotel=research.normalize(p.hotel_name)+'|'+key;
        if(!rates.has(hotel))rates.set(hotel,[]);
        rates.get(hotel).push({name:p.hotel_name,amount,at:Date.parse(p.created_at)});
      }
    }
    if(p.ai_trust_score==null)unknown++;
    const photo=[p.media,...(Array.isArray(p.carousel_media)?p.carousel_media:[])].find(
      url=>typeof url==='string'&&/^\/api\/media\/[a-f0-9]{64}\.(?:jpe?g|png|webp)$/i.test(url));
    uploads.push({id:p.id, place, username:p.username, created_at:p.created_at||null,
      excerpt:String(p.description||p.must_visit_name||p.route_desc||p.hotel_feedback||'').slice(0,240),
      photo:photo||null});
    const weight=Number.isFinite(age)&&age>=0?2**(-age/halfLife):null;
    const group=groups.get(key)||{place,count:0,weight:null};
    group.count++;if(weight!=null)group.weight=(group.weight||0)+weight;groups.set(key,group);
    const match=String(p.location).match(/(?:^|[^\d.])(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)(?=$|[^\d.])/);
    const coords=match?[Number(match[1]),Number(match[2])]:null;
    const point=coords&&coordinatesToHeatmapPoint(p,...coords);
    if(point)heatmapPoints.push({...point,intensity:weight});
    const text=[p.description,p.hotel_feedback,p.route_desc,p.food_feedback].filter(Boolean).join(' ');
    for(const [category,re] of Object.entries(topics)){
      const phrase=advisory(p,category);
      const sentence=[...(phrase&&text.includes(phrase)?[phrase]:[]),...text.split(/[.!?\n।]+/)].find(s=>re.test(s)&&!/\b(no|without|not|cleared|resolved|avoided)\b/i.test(s));
      if(!sentence)continue;
      const flag={id:'post-'+p.id+'-'+category,postId:p.id,category,title:category+' · @'+p.username,
        message:sentence.trim().slice(0,500),urgency:category==='safety'?'high':'warning',
        locationDetail:p.location,created_at:p.created_at||null,weight,source:'community_post',
        timestamp:Number.isFinite(age)?new Date(p.created_at).toLocaleDateString():'Date unknown'};
      if(lookups.size<8||lookups.has(key)){
        lookups.add(key);
        flags.push(confirm(flag,place.split(',')[0],point?coords:null,request).then(check=>({...flag,...check})));
      }else flags.push({...flag,status:'Unverified'});
    }
  }
  const byCount=(a,b)=>b.count-a.count;
  const places=[...groups.values()].sort(byCount);
  const focus=overview?places[0]?.place||'India':query;
  const [notifications,web,current]=await Promise.all([Promise.all(flags),research.search(focus,request),updates(focus,request)]);
  notifications.sort((a,b)=>(b.weight||0)-(a.weight||0));
  uploads.sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0));
  const brief=await travelBrief(focus,web,uploads,notifications,current,env,request);
  const comparisons=[];
  for(const history of rates.values()){
    history.sort((a,b)=>a.at-b.at);
    const first=history[0],last=history.at(-1);
    if(last.at-first.at>=86400000)comparisons.push({first,last});
  }
  return {brief,current,checkedAt:now,comparisons:comparisons.slice(0,5),locationName:overview?'All destinations':query,overview,days,
    destinations:[...destinations.values()].sort(byCount),uploads:uploads.slice(0,60),
    safetyIndex:null,trafficIndex:null,crowdIndex:null,infraRating:null,bestHours:null,
    avoidHours:null,heatmapPoints,notifications,userPostsCount:uploads.length,dataSource:brief.sources.join('+')||'none',
    excluded,unknown,places,halfLife};
}
async function travelBrief(focus,web,uploads,notifications,current,env,request){
  const posts=uploads.filter(p=>trust.matches({location:p.place},focus)).slice(0,8);
  if(!posts.length)posts.push(...uploads.slice(0,6));
  const sources=web.sources.slice(0,6);
  const data={destination:focus,
    date:new Date().toLocaleDateString('en-GB',{timeZone:current.weather?.timezone||'UTC',dateStyle:'full'}),
    guideSeasonality:web.seasons||[],weather:current.weather,
    recentHeadlines:current.news.map(({title,date},ref)=>({title,date,ref})),
    community:posts.map((p,i)=>({ref:i,place:p.place,excerpt:research.clean(p.excerpt),date:p.created_at})),
    reports:notifications.filter(n=>posts.some(p=>p.id===n.postId)).slice(0,4).map(n=>({
      topic:n.category,status:n.status,reported:n.created_at})),
    web:sources.map(({title,note},i)=>({ref:i,title,note})),
    highlights:web.items.filter(i=>i.kind==='Visit').slice(0,8).map(i=>i.title)};
  const prompt='Write one concise visitor briefing for the destination as JSON {"summary":"...","posts":[0],"web":[0],"crowd":"Moderate","reason":"...","visit":"...","newsRef":null}. '+
    'Combine relevant community experiences and guide research in 3 to 5 sentences. Give a realistic visiting sequence with named places and practical advice. '+
    'Use dated recent headlines for relevant context only, no claims beyond the titles. Only cite current weather supplied as weather. '+
    'Estimate typical sightseeing crowds for this date as Quiet, Moderate, Busy or Unknown. Use recent local tourism crowd reports first, then guide, season and weekday patterns. Never imply live measurement or give percentages. '+
    'Set newsRef to one relevant recentHeadlines index if it directly describes visitor numbers, otherwise null. Give a short reason specific to the location and date. '+
    'Use Unknown if evidence is insufficient. Give visit as one suggested time window with a named sight and a practical way to avoid a queue. Do not claim confirmed opening hours. '+
    'Cite the zero-based refs actually used in the two separate arrays, at least one per available group. Use [] for missing groups. '+
    'Do not invent posts, quotes, current conditions, prices, live alerts, safety judgments or opening hours. No URLs or markdown. '+
    'If no sources are available, suggest general ideas from your knowledge only for a known destination. Return an empty summary for unknown places.';
  const check=(refs,rows)=>Array.isArray(refs)&&(!rows.length||refs.length)&&refs.every(i=>Number.isInteger(i)&&rows[i]);
  const result=await research.generate(env,request,prompt,data,obj=>{
    if(typeof obj?.summary!=='string'||obj.summary.trim().length<30||obj.summary.length>1300||
      !check(obj.posts,posts)||!check(obj.web,sources))return null;
    return obj;
  });
  const select=(refs,rows)=>refs?[...new Set(refs)].map(i=>rows[i]).slice(0,5):rows.slice(0,3);
  const links=select(result?.web,sources).map(({url,title})=>({url,title}));
  const evidence=select(result?.posts,posts).map(({id,place})=>({id,place}));
  const stops=web.items.filter(a=>a.kind==='Visit').slice(0,4);
  if(!result)for(const stop of stops){
    const url=stop.url.split('#')[0];
    const s=web.sources.find(x=>x.url===url);
    if(s&&!links.some(x=>x.url===url))links.push({title:s.title,url});
  }
  const ideas=stops.length?'Places to explore around '+focus+' include '+stops.map(x=>x.title).join(', ')+'.':
    links.length?'Detailed visiting information for '+focus+' is temporarily unavailable.':'';
  const fallback=[ideas,evidence.length?'Review the traveler reports below for local context.':''].filter(Boolean).join(' ');
  const headline=Number.isInteger(result?.newsRef)?current.news[result.newsRef]:null;
  const relevant=headline&&/\b(?:footfall|rush|packed|crowd\w*|queues?|throng\w*|surge|influx|visitor numbers)\b/i.test(headline.title);
  const level=['Busy','Moderate','Quiet'].includes(result?.crowd)&&(sources.length||posts.length||relevant)?result.crowd:'Unknown';
  const crowd={level,newsRef:relevant?result.newsRef:null,
    reason:level!=='Unknown'&&typeof result.reason==='string'?research.clean(result.reason,210):'No reliable crowd estimate for this date.',
    visit:typeof result?.visit==='string'?research.clean(result.visit,230):''};
  return {focus,crowd,summary:result?.summary.trim()||fallback||'No reliable details found. Try a nearby city or add the state or country.',
    links,posts:evidence,web_status:web.status,
    sources:[...(result?['groq']:[]),...(links.length||current.news.length||current.weather?['web']:[]),...(evidence.length?['community_posts']:[])]};
}
module.exports={generatePlaceAnalytics};
