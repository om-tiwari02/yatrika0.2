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
// The model only schedules evidence IDs. A new title is permitted when
// coverage is sparse, with no price, link or claim that a traveler posted it.
function decode(obj,days,items,destination,allowIdeas){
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
      return {...entry,time:a.time};
    }).sort((a,b)=>a.time.localeCompare(b.time));
    return {day:i+1,title:'Day '+(i+1),activities};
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
  const web=await research.search(destination,fetch);
  const local=choices(searchPlatformPosts(destination,db)).slice(0,36);
  // Avoid repeating a community stop as a separate web activity.
  const titles=new Set(local.map(a=>research.normalize(a.title)));
  const online=web.items.filter(a=>!titles.has(research.normalize(a.title))).map(a=>({
    ...a,source:'web',nearest_location:destination,cost:null
  }));
  const items=[...local,...online];
  items.forEach((a,i)=>a.ref=i);
  const allowIdeas=items.length<days*2;
  const system='Build a practical trip as JSON {"itinerary":[{"day":1,"activities":[{"ref":0,"time":"09:00"}]}]}. '+
    'Use exactly the requested days, consecutive from 1. Aim for 3 to 5 stops per day if possible. Use 1 to 8 distinct item IDs per day, in HH:MM order. '+
    'Combine community stops AND web stops in one trip, using at least one from EACH available group. Group nearby sights, avoid repeats, consider interests and budget in INR. '+
    'Prioritize specific sites over general city or region names. Never create prices, links, or IDs. '+
    (allowIdeas?'When details are limited, add distinct plausible sightseeing ideas with {"ref":null,"title":"attraction name","time":"10:00"}. If the destination is unknown return an empty itinerary.':'Only use available integer refs.');
  const payload={destination,days,budget:params.budget,budgetTier,groupSize,travelStyle,interests,regenerateDay,
    guides:web.sources.slice(0,4).map(({title,note})=>({title,note})),
    items:items.map(({ref,kind,title,nearest_location,cost,source,note})=>({ref,kind,title,place:nearest_location,cost,source,note}))};
  let itinerary=await research.generate(process.env,fetch,system,payload,
    obj=>decode(obj,days,items,destination,allowIdeas),regenerateDay?0.6:0.2);
  const generated=!!itinerary;
  if(!generated){
    if(!items.length)throw Object.assign(Error(),{code:'BAD_PLAN'});
    // Interleave sources so one group cannot fill a short trip on its own.
    const mixed=Array.from({length:Math.max(local.length,online.length)},(_,i)=>[local[i],online[i]]).flat().filter(Boolean);
    itinerary=sourceItinerary(mixed,days,(regenerateDay||1)-1);
  }
  const generation=generated?'groq':online.length?(local.length?'mixed':'web'):'community';
  for(const day of itinerary){
    day.generation=generation;
    day.web_status=web.status;
    day.guides=web.sources.slice(0,3).map(({title,url})=>({title,url}));
  }
  const all=itinerary.flatMap(d=>d.activities);
  const priced=all.filter(a=>a.cost!=null);
  const total=priced.length?priced.reduce((sum,a)=>sum+Math.round(a.cost*100),0)/100:null;
  const names=[...new Set(all.map(a=>a.influencer).filter(Boolean))],pros=[...new Set(all.filter(a=>a.verified).map(a=>a.influencer))];
  const sources=[...(generated?['groq']:[]),...all.map(a=>a.source),...(web.sources.length?['web']:[])];
  const summary=[generated?'Groq planned the route.':'AI unavailable. Times are suggested from the available sources.',
    web.sources.length?'Web guides consulted.':'No matching web guides available.',
    names.length?'Community prices may have changed.':'No eligible community posts.',
    all.some(a=>a.source==='ai_suggestion')?'Check AI-only suggestions before visiting.':''].filter(Boolean).join(' ');
  return {destination,itinerary,total,generation,unknown_costs:all.length-priced.length,has_platform_post:names.length>0,
    has_verified_pro_post:pros.length>0,influencer_names:names,pro_influencer_names:pros,
    sources_used:[...new Set(sources)],sources_summary:summary,
    stay_options:all.filter(a=>a.kind==='Stay').map(a=>({...a,name:a.title,price_per_night:a.cost})),
    food:all.filter(a=>a.kind==='Food').map(a=>({...a,name:a.title})),spots:all.filter(a=>a.kind==='Visit').map(a=>({...a,name:a.title})),
    snapshot:null,getting_there:null,local_transport:null,budget_estimate:{total},tips:[]};
}
module.exports={generateTravelPlan,saveGroqKey,getGroqKeyStatus,searchPlatformPosts};
