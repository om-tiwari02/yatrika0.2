const {clean,normalize}=require('./travelResearch');
const day=86400000;

async function get(url,request,timeout){
  const response=await request(url,{signal:AbortSignal.timeout(timeout),redirect:'error',
    headers:{'User-Agent':'YatrikaTravel/1.0 (https://github.com/om-tiwari02/bro-said-he-knows-a-spot-)'}});
  if(!response.ok)throw Error('Destination update unavailable');
  return response;
}

function text(value){
  return clean(value.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&nbsp;/g,' '),200);
}
async function headlines(name,request,now){
  const params=new URLSearchParams({q:'"'+name+'" (tourists OR tourism OR visitors OR crowds OR footfall OR sightseeing) when:7d',
    hl:'en-IN',gl:'IN',ceid:'IN:en'});
  const response=await get('https://news.google.com/rss/search?'+params,request,5000);
  const xml=(await response.text()).slice(0,750000);
  const rows=[],seen=new Set();
  for(const [,item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)){
    const field=tag=>item.match(new RegExp('<'+tag+'(?: [^>]*)?>([^<]*)</'+tag+'>'))?.[1]||'';
    const time=Date.parse(field('pubDate'));
    if(!Number.isFinite(time)||time>now||now-time>7*day)continue;
    const publisher=text(field('source'));
    let title=text(field('title'));
    if(publisher&&title.endsWith(' - '+publisher))title=title.slice(0,-publisher.length-3);
    const key=normalize(title);
    if(!(' '+key+' ').includes(' '+normalize(name)+' ')||seen.has(key))continue;
    const url=field('link').replace(/&amp;/g,'&');
    if(!/^https:\/\/news\.google\.com\/(?:rss\/)?articles\/[a-z0-9_?&=%.-]+$/i.test(url))continue;
    if(!/\b(?:visitors?|tourists?|travell?ers?|tourism|tourist rush|crowds?|crowded|footfall|heritage|sightseeing|attractions?|festival|traffic|closures?|flights?)\b/i.test(title))continue;
    seen.add(key);
    rows.push({title,publisher,url,date:new Date(time).toISOString()});
  }
  return rows.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
}

async function weather(name,region,request,now){
  const query=new URLSearchParams({name,count:'8',language:'en',format:'json'});
  const lookup=await get('https://geocoding-api.open-meteo.com/v1/search?'+query,request,3100);
  const places=(await lookup.json()).results||[];
  const place=places.find(p=>normalize(p.name)===normalize(name)&&region.every(part=>
    [p.admin1,p.admin2,p.country,p.country_code].some(v=>v&&normalize(v)===normalize(part))));
  if(!place||!Number.isFinite(place.latitude)||!Number.isFinite(place.longitude)||place.feature_code?.startsWith('PCL'))return null;
  const args=new URLSearchParams({latitude:place.latitude,longitude:place.longitude,
    current:'temperature_2m,precipitation,weather_code',timezone:'auto',timeformat:'unixtime'});
  const forecast=await get('https://api.open-meteo.com/v1/forecast?'+args,request,3100);
  const {current,timezone}=await forecast.json();
  const at=current?.time*1000;
  if(!Number.isFinite(at)||now-at>3*3600000||at-now>900000||!Number.isFinite(current.temperature_2m))return null;
  const code=current.weather_code;
  const sky=({0:'Clear',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Fog'})[code]||
    (code>=95?'Thunderstorms':code>=85?'Snow showers':code>=80?'Showers':code>=71?'Snow':code>=61?'Rain':code>=51?'Drizzle':'');
  return {place:[place.name,place.admin1,place.country].filter(Boolean).join(', '),
    time:new Date(at).toISOString(),timezone:timezone||'UTC',temperature:current.temperature_2m,sky};
}

async function updates(focus,request){
  const [name,...region]=clean(focus,100).replace(/[^\p{L}\p{M} ,'-]/gu,' ').split(',').map(s=>s.trim()).filter(Boolean);
  const now=Date.now();
  if(!name||name.length<2)return {news:[],weather:null};
  const [news,conditions]=await Promise.all([headlines(name,request,now).catch(()=>null),
    weather(name,region,request,now).catch(()=>null)]);
  return {news:news||[],newsUnavailable:!news,weather:conditions};
}
module.exports=updates;
