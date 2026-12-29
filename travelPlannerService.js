const fs = require('fs');
const path = require('path');

const ENV_FILE = path.join(__dirname, '.env');

// Simple .env parser and writer without external dependency
function loadEnv() {
  if (fs.existsSync(ENV_FILE)) {
    try {
      const content = fs.readFileSync(ENV_FILE, 'utf8');
      content.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx !== -1) {
          const key = trimmed.substring(0, eqIdx).trim();
          let val = trimmed.substring(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if ((!process.env[key] || !process.env[key].trim()) && val) process.env[key] = val;
        }
      });
    } catch (e) {
      console.warn('Could not read .env file:', e.message);
    }
  }
}

loadEnv();

function saveGroqKey(apiKey) {
  let lines = [];
  if (fs.existsSync(ENV_FILE)) {
    lines = fs.readFileSync(ENV_FILE, 'utf8').split('\n');
  }
  let found = false;
  lines = lines.map(line => {
    if (line.trim().startsWith('GROQ_API_KEY=')) {
      found = true;
      return `GROQ_API_KEY="${apiKey}"`;
    }
    return line;
  });
  if (!found) {
    lines.push(`GROQ_API_KEY="${apiKey}"`);
  }
  fs.writeFileSync(ENV_FILE, lines.join('\n'), 'utf8');
  process.env.GROQ_API_KEY = apiKey;
}

function getGroqKeyStatus() {
  const key = process.env.GROQ_API_KEY || '';
  if (!key) return { configured: false, masked: null };
  const masked = key.length > 8 ? `${key.substring(0, 4)}...${key.substring(key.length - 4)}` : '****';
  return { configured: true, masked };
}

const trust=require('./trust');
const research=require('./travelResearch');
function searchPlatformPosts(destination,db){
  return db.posts.filter(p=>!trust.reason(p,Number(process.env.TRUST_MIN_SCORE||60))&&trust.matches(p,destination))
    .sort((a,b)=>Number(!!b.is_verified_pro)-Number(!!a.is_verified_pro)||Date.parse(b.created_at)-Date.parse(a.created_at));
}
function rupees(raw){
  const match=String(raw??'').trim().match(/^(?:₹|rs\.?|inr)?\s*(\d{1,8}|\d{1,3}(?:,\d{2})*,\d{3})(?:\.(\d{1,2}))?(?:\s*INR)?$/i);
  if(!match)return null;
  return Number(match[1].replaceAll(',','')+'.'+(match[2]||'00'));
}
function choices(posts){
  const list=[];
  for(const post of posts.slice(0,40)){
    const fields=[['Stay',post.hotel_name,post.hotel_price],['Food',post.food_place,post.food_price],
      ['Transport',post.transport_type,post.transport_price],['Visit',post.must_visit_name||post.location,null]];
    for(const [kind,title,price] of fields){
      if(typeof title!=='string'||!title.trim())continue;
      list.push({ref:list.length,post_id:post.id,title:title.trim().slice(0,160),kind,cost:rupees(price),nearest_location:trust.placeName(post.location),
        note:research.clean(post.description||post.route_desc||post.food_feedback||post.hotel_feedback,145),
        source:post.is_verified_pro?'verified_professional_post':'community_post',verified:!!post.is_verified_pro,influencer:post.username});
    }
  }
  return list;
}
const tripBudget=require('./assets/tripBudget');
const estimate=value=>Number.isFinite(value)&&value>=0&&value<=10000000?Math.round(value):null;
function minutes(time){
  const [h,m]=time.split(':').map(Number);
  return h*60+m;
}
function decode(obj,days,items,destination,allowIdeas,tripDays,regenerateDay){
  if(!Array.isArray(obj?.itinerary)||obj.itinerary.length!==days)return null;
  const selected=new Set();
  const itinerary=obj.itinerary.map((day,i)=>{
    if(day.day!==i+1||!Array.isArray(day.activities)||!day.activities.length||day.activities.length>8)throw Error();
    const seen=new Set();
    const activities=day.activities.map(a=>{
      if(typeof a.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time))throw Error();
      let item=Number.isInteger(a.ref)&&items[a.ref];
      if(!item&&allowIdeas&&a.ref===null&&typeof a.title==='string'){
        const title=research.clean(a.title,95);
        if(!title)throw Error();
        item={title,source:'ai_suggestion',kind:'Visit',nearest_location:destination,cost:null};
      }
      if(!item||seen.has(research.normalize(item.title)))throw Error();
      seen.add(research.normalize(item.title));
      selected.add(item.source==='web'?'web':item.post_id!=null?'community':'idea');
      const {note,...entry}=item;
      const duration=Number.isInteger(a.minutes)&&a.minutes>=10&&a.minutes<=720?a.minutes:null;
      return {...entry,time:a.time,duration_min:duration,estimated_cost:entry.cost==null?estimate(a.inr):null};
    }).sort((a,b)=>a.time.localeCompare(b.time));
    for(const [index,a] of activities.entries()){
      const next=activities[index+1];
      const start=minutes(a.time),gap=(next?minutes(next.time):1440)-start;
      if(gap<10)throw Error();
      if(a.duration_min){
        a.duration_min=Math.min(a.duration_min,gap);
        const end=start+a.duration_min;
        a.end_time=[Math.floor(end/60),end%60].map(n=>String(n).padStart(2,'0')).join(':');
      }
    }
    const allowances={Food:estimate(day.extraMeals),Transport:estimate(day.extraLocalTravel)};
    if((regenerateDay||i+1)<tripDays&&!activities.some(a=>a.kind==='Stay'))allowances.Stay=estimate(day.overnight);
    return {day:i+1,title:'Day '+(i+1),activities,allowances};
  });
  if(items.some(a=>a.source==='web')&&!selected.has('web')||
     items.some(a=>a.post_id!=null)&&!selected.has('community'))return null;
  return itinerary;
}

// If the provider cannot schedule a trip, keep the real choices usable.
// Distribute distinct entries across days without inventing missing stops.
function sourceItinerary(items,days,offset=0){
  const slots=Array.from({length:days},(_,i)=>({day:i+1,title:'Day '+(i+1),activities:[]}));
  const times={Transport:'08:00',Visit:'10:00',Food:'13:00',Stay:'17:00'};
  const seen=new Set();
  const choices=items.filter(item=>{
    const key=[item.kind,item.title,item.nearest_location].join('|').toLowerCase();
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
  const ordered=choices.slice(offset%choices.length).concat(choices.slice(0,offset%choices.length));
  for(const item of ordered){
    const slot=slots.filter(d=>d.activities.length<6&&(!d.activities.some(a=>a.kind===item.kind)||
      (item.kind==='Visit'&&d.activities.filter(a=>a.kind==='Visit').length<3)))
      .sort((a,b)=>a.activities.length-b.activities.length)[0];
    if(slot){
      const {note,...entry}=item;
      const time=item.kind==='Visit'?['10:00','14:00','16:00'][slot.activities.filter(a=>a.kind==='Visit').length]:times[item.kind];
      slot.activities.push({...entry,time});
    }
  }
  slots.forEach(d=>d.activities.sort((a,b)=>a.time.localeCompare(b.time)));
  return slots;
}

async function generateTravelPlan(params,db){
  const {destination,days,budgetTier,groupSize,travelStyle,interests,regenerateDay}=params;
  const travelers=params.travelers??({solo:1,couple:2,friends:4,family:4}[groupSize]||1);
  const tripDays=regenerateDay?(params.tripDays||regenerateDay):days;
  const web=await research.search(destination,fetch);
  // Both map selections and collections arrive in the editable interests field.
  // Rank only candidates already visible to this traveler for this destination.
  const requested=new Set(String(interests||'').split(',').map(s=>research.normalize(s)).filter(Boolean));
  const priority=title=>Number(requested.has(research.normalize(title||'')));
  const preference=post=>Math.max(...[post.must_visit_name,post.hotel_name,post.food_place,post.location].map(priority));
  const posts=[...searchPlatformPosts(destination,db)];
  if(requested.size)posts.sort((a,b)=>preference(b)-preference(a));
  const local=choices(posts).sort((a,b)=>priority(b.title)-priority(a.title)).slice(0,36);
  // Avoid repeating a community stop as a separate web activity.
  const titles=new Set(local.map(a=>research.normalize(a.title)));
  const online=web.items.filter(a=>!titles.has(research.normalize(a.title))).map(a=>({
    ...a,source:'web',nearest_location:destination,cost:null
  }));
  // Recover from empty guide searches using named places already on the city map.
  if(!online.length&&!local.length&&typeof params.plannerPlaces==='function'){
    const places=await Promise.race([params.plannerPlaces(destination).catch(()=>[]),
      new Promise(done=>setTimeout(()=>done([]),4200).unref())]);
    const sights=places.filter(p=>p.kind==='sights').slice(0,24);
    const food=places.filter(p=>p.kind==='food').slice(0,Math.min(days,6));
    for(const p of [...sights,...food])online.push({title:p.name,kind:p.kind==='sights'?'Visit':'Food',
      nearest_location:destination,source:'web',cost:null,note:p.detail});
    if(online.length)web.status='map';
  }
  online.sort((a,b)=>priority(b.title)-priority(a.title));
  const items=[...local,...online];
  items.forEach((a,i)=>a.ref=i);
  const allowIdeas=items.length<days*2;
  const system='Plan an efficient trip. Return JSON {"itinerary":[{"day":1,"activities":[{"ref":0,"time":"09:00","minutes":75,"inr":350}],"extraMeals":600,"extraLocalTravel":300,"overnight":2200}]}. '+
    'Return exactly days consecutive days numbered from 1. Use 1 to 8 different valid IDs daily. Aim for 3 to 5 stops with realistic starts HH:MM, durations in minutes and travel gaps. '+
    'Include at least one community AND one web stop in the trip when both exist. Prefer exact matches for places the traveler selected in interests, when feasible. Group nearby sights, avoid repeats, respect interests, pace and budget tier. '+
    'Use specific sights. Never invent source IDs or URLs. Guide rates may be old; use them as context, not confirmed quotes. '+
    'Prices are approximate whole INR for the entire group of travelers, never per person. Include numeric inr on EVERY activity for admission, meal, transport or lodging. Use 0 only when free. Existing cost counts once and will be preserved. '+
    'Each day give extraMeals and extraLocalTravel for meals and local rides NOT included at scheduled stops, and overnight for rooms if not already scheduled. No intercity travel to the destination. No overnight stay or Stay activity on the final day. '+
    'Budget covers only the stay and activities at the destination after intercity fares have been reserved. Aim within it without forcing unrealistic prices. When regenerating return one day numbered 1 representing regenerateDay of tripDays. '+
    (allowIdeas?'If needed, add plausible sightseeing ideas as {"ref":null,"title":"attraction name","time":"10:00","minutes":60,"inr":100}. If the destination is unknown return an empty itinerary.':'Use only integer refs from items.');
  const payload={destination,days,tripDays,travelers,budget:params.budget,budgetTier,groupSize,travelStyle,interests,regenerateDay,
    priceContext:web.prices||[],date:/^\d{4}-\d\d-\d\d$/.test(params.startDate)?params.startDate:new Date().toISOString().slice(0,10),
    guides:web.sources.slice(0,4).map(({title,note})=>({title,note})),
    items:items.map(({ref,kind,title,nearest_location,cost,source,note})=>({ref,kind,title,place:nearest_location,cost,source,note}))};
  let itinerary=await research.generate(process.env,fetch,system,payload,
    obj=>decode(obj,days,items,destination,allowIdeas,tripDays,regenerateDay),regenerateDay?0.6:0.2);
  const generated=!!itinerary;
  if(!generated){
    if(!items.length)throw Object.assign(Error(),{code:'BAD_PLAN'});
    // Interleave sources so one group cannot fill a short trip on its own.
    const mixed=Array.from({length:Math.max(local.length,online.length)},(_,i)=>[local[i],online[i]]).flat().filter(Boolean);
    itinerary=sourceItinerary(mixed,days,(regenerateDay||1)-1);
  }
  // For an unpriced India itinerary, offer an editable planning allowance.
  // Never replace a reported price or assign a ticket price to a specific venue.
  const tiers={budget:[450,200,950],mid:[850,400,2450],luxury:[1800,950,6200]};
  const allowance=Object.hasOwn(tiers,budgetTier)?tiers[budgetTier]:null;
  if(!generated&&allowance&&require('./assets/citySearch').find(destination)?.country==='IN'&&tripBudget(itinerary).total==null){
    const [meals,rides,room]=allowance;
    for(const [i,day] of itinerary.entries()){
      day.allowanceBasis='tier';
      day.allowances={Food:meals*travelers,Transport:rides*travelers};
      if((regenerateDay||i+1)<tripDays)day.allowances.Stay=room*Math.ceil(travelers/2);
    }
  }
  const generation=generated?'groq':online.length?(local.length?'mixed':'web'):'community';
  for(const day of itinerary){
    day.generation=generation;
    day.web_status=web.status;
    day.guides=web.sources.slice(0,3).map(({title,url})=>({title,url}));
  }
  const all=itinerary.flatMap(d=>d.activities);
  const budget=tripBudget(itinerary,params.journey);
  const total=budget.total;
  const names=[...new Set(all.map(a=>a.influencer).filter(Boolean))],pros=[...new Set(all.filter(a=>a.verified).map(a=>a.influencer))];
  const sources=[...(generated?['groq']:[]),...all.map(a=>a.source),...(web.sources.length?['web']:[])];
  const summary=[generated?'Groq planned the route.':'AI unavailable. Times are suggested from the available sources.',
    web.sources.length?'Web guides consulted.':'No matching web guides available.',
    names.length?'Community prices may have changed.':'No eligible community posts.',
    all.some(a=>a.source==='ai_suggestion')?'Check AI-only suggestions before visiting.':''].filter(Boolean).join(' ');
  return {destination,travelers,itinerary,total,generation,unknown_costs:budget.unknown,has_platform_post:names.length>0,
    has_verified_pro_post:pros.length>0,influencer_names:names,pro_influencer_names:pros,
    sources_used:[...new Set(sources)],sources_summary:summary,
    stay_options:all.filter(a=>a.kind==='Stay').map(a=>({...a,name:a.title,price_per_night:a.cost??a.estimated_cost})),
    food:all.filter(a=>a.kind==='Food').map(a=>({...a,name:a.title})),spots:all.filter(a=>a.kind==='Visit').map(a=>({...a,name:a.title})),
    snapshot:null,getting_there:params.journey||null,local_transport:null,budget_estimate:budget,tips:[]};
}
module.exports={generateTravelPlan,saveGroqKey,getGroqKeyStatus,searchPlatformPosts};
