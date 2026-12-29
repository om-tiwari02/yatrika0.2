const {normalize} = require('./travelResearch');
const localCities=require('./assets/citySearch');
const minute=60000, hour=60*minute;
const layers=[
  ['sights','["tourism"~"^(attraction|museum|viewpoint|zoo|gallery|theme_park|aquarium)$"]',10000,65],
  ['sights','["historic"~"^(castle|fort|monument|archaeological_site|palace|ruins)$"]',12000,35],
  ['food','["amenity"~"^(cafe|restaurant|fast_food|food_court)$"]',4800,65],
  ['stay','["tourism"~"^(hotel|hostel|guest_house|resort|motel)$"]',6500,55],
  ['transport','["amenity"~"^(bus_station|taxi|car_rental|ferry_terminal)$"]',8000,30],
  ['transport','["railway"~"^(station|halt|tram_stop)$"]',10000,35],
  ['shops','["shop"~"^(mall|gift|convenience|supermarket|craft|clothes)$"]',4500,45]
];
const valid=(lat,lng)=>Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
function meters(a,b){
  return 111195*Math.hypot(a.lat-b.lat,(a.lng-b.lng)*Math.cos(a.lat*Math.PI/180));
}
function category(t){
  if(t.railway||['taxi','bus_station','car_rental','ferry_terminal'].includes(t.amenity))return 'transport';
  if(t.shop)return 'shops';
  if(['cafe','restaurant','fast_food','food_court'].includes(t.amenity))return 'food';
  return ['hotel','hostel','guest_house','resort','motel'].includes(t.tourism)?'stay':'sights';
}
function osmPlaces(rows,city){
  const seen=new Set(),places=[];
  for(const item of rows||[]){
    const t=item.tags||{},p=item.center||item;
    const name=String(t['name:en']||t.name||'').trim().slice(0,120);
    const point={id:item.type+'-'+item.id,lat:p.lat,lng:p.lon,name,kind:category(t)};
    if(!name||!valid(point.lat,point.lng)||meters(point,city)>13000||seen.has(point.id))continue;
    if(places.some(q=>normalize(q.name)===normalize(name)&&meters(q,point)<100))continue;
    seen.add(point.id);
    places.push({...point,detail:String(t.tourism||t.historic||t.railway||t.amenity||t.shop||'').replaceAll('_',' '),
      hours:String(t.opening_hours||'').slice(0,120)});
  }
  return places.sort((a,b)=>meters(a,city)-meters(b,city));
}

function estimate(rows,external){
  const sample=rows.length>=3?rows:[];
  const community=sample.length?Math.round(sample.reduce((s,r)=>s+r.value,0)/sample.length):null;
  const web=external?.score??null;
  const score=community==null?web:web==null?community:Math.round((community+web)/2);
  if(score==null)return null;
  return {score,level:score>=70?'Busy':score>=35?'Moderate':'Quiet',community,
    reports:sample.length,reportedAt:sample.length?Math.max(...sample.map(r=>r.time)):null,external};
}

module.exports=function installCityMap(app,{request,env,requireAuth,createRateLimiter,businesses=()=>[],now=Date.now}){
  const cache=new Map(),votes=new Map(),known=new Map();
  const ttl=hour;
  function prune(){
    for(const [key,v] of cache)if(v.until<=now())cache.delete(key);
    for(const [key,v] of votes)if(v.time<=now()-ttl)votes.delete(key);
    for(const [id,until] of known)if(until<=now())known.delete(id);
  }
  async function cached(key,age,fn){
    const old=cache.get(key);
    if(old&&old.until>now())return old.value;
    if(cache.size>=400)cache.delete(cache.keys().next().value);
    const entry={until:now()+age,value:fn()};
    cache.set(key,entry);
    try{return await entry.value;}catch(err){
      if(cache.get(key)===entry)cache.delete(key);
      throw err;
    }
  }
  async function json(url,timeout,options={}){
    const res=await request(url,{signal:AbortSignal.timeout(timeout),redirect:'error',
      headers:{'User-Agent':'YatrikaTravel/1.0 (https://github.com/om-tiwari02/bro-said-he-knows-a-spot-)'},...options});
    if(!res.ok)throw Error('Map source unavailable');
    return res.json();
  }
  async function resolve(city){
    const local=localCities.find(city);
    if(local)return local;
    return cached('city:'+normalize(city),24*hour,async()=>{
      const [raw,...parts]=city.split(/[,—]/).map(v=>v.trim()).filter(Boolean);
      if(!raw)return null;
      const aliases=new Map([['bangalore','Bengaluru'],['bombay','Mumbai'],['calcutta','Kolkata'],['allahabad','Prayagraj'],['gurgaon','Gurugram'],['madras','Chennai']]);
      const name=aliases.get(normalize(raw))||raw;
      const params=new URLSearchParams({name,count:12,language:'en',format:'json'});
      const data=await json('https://geocoding-api.open-meteo.com/v1/search?'+params,4500).catch(()=>null);
      const choices=(data?.results||[]).filter(p=>valid(p.latitude,p.longitude)&&
        !p.feature_code?.startsWith('PCL')&&parts.every(s=>[p.admin1,p.admin2,p.country,p.country_code].some(v=>v&&normalize(v)===normalize(s))));
      const exact=choices.filter(p=>[normalize(name),normalize(raw)].includes(normalize(p.name)));
      const place=exact.find(p=>p.country_code==='IN'&&p.feature_code?.startsWith('P'))||exact[0]||choices[0];
      if(!place){
        // A named attraction or park may have an article and no city entry.
        const params=new URLSearchParams({action:'query',format:'json',formatversion:2,redirects:1,
          prop:'coordinates',titles:raw.replaceAll('|',' ').replace(/(^|\s)\p{L}/gu,c=>c.toUpperCase())});
        const page=parts.length?null:await json('https://en.wikipedia.org/w/api.php?'+params,3200).then(d=>d.query?.pages?.[0]).catch(()=>null);
        const pin=page?.coordinates?.[0];
        if(pin&&valid(pin.lat,pin.lon)&&(!pin.globe||pin.globe==='earth')){
          return {lat:pin.lat,lng:pin.lon,name:page.title,region:'',country:'',timezone:'UTC'};
        }
        if(!data)throw Error('Lookup offline');
        return null;
      }
      return {lat:place.latitude,lng:place.longitude,name:place.name,country:place.country_code||(place.country==='India'?'IN':''),region:[place.admin1,place.country].filter(Boolean).join(', '),timezone:place.timezone||'UTC'};
    });
  }
  let running=0;
  async function nearby(city){
    return cached('poi:'+city.lat+','+city.lng,6*hour,async()=>{
      if(running>=2)throw Error('Busy');
      running++;
      try{
        const query='[out:json][timeout:12];'+layers.map(([,tags,radius,max])=>
          'nwr(around:'+radius+','+city.lat+','+city.lng+')["name"]'+tags+';out center '+max+';').join('');
        const data=await json('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(query),15500);
        if(data.remark&&!data.elements?.length)throw Error('Incomplete map');
        return {places:osmPlaces(data.elements,city),partial:!!data.remark,at:now()};
      }finally{running--;}
    });
  }

  // Optional provider. No paid calls unless explicitly enabled, with a hard
  // per-process daily request ceiling and hourly caching by city/venue.
  let budgetDay=0,calls=0;
  const enabled=!!env.BESTTIME_API_KEY&&env.BESTTIME_ENABLED==='true';
  async function best(endpoint,params){
    const day=Math.floor(now()/86400000);
    if(day!==budgetDay){calls=0;budgetDay=day;}
    const cap=Number(env.BESTTIME_DAILY_CALLS??30);
    if(!Number.isFinite(cap)||++calls>Math.min(500,cap))throw Error('Daily cap');
    const query=new URLSearchParams({api_key_private:env.BESTTIME_API_KEY,...params});
    const data=await json('https://besttime.app/api/v1/'+endpoint+'?'+query,5500,endpoint==='forecasts/live'?{method:'POST'}:{});
    if(data.status!=='OK')throw Error('Provider unavailable');
    return data;
  }
  async function forecasts(city){
    if(!enabled)return [];
    return cached('forecast:'+city.lat+','+city.lng+':'+Math.floor(now()/hour),hour,async()=>{
      const {venues}=await best('venues/filter',{lat:city.lat.toFixed(3),lng:city.lng.toFixed(3),radius:8000,
        types:'TOURIST_DESTINATION,MUSEUM,HISTORICAL,MONUMENT,PALACE,SCENIC_POINT',
        now:true,foot_traffic:'limited',limit:10});
      return (venues||[]).map(v=>({lat:v.venue_lat,lng:v.venue_lng,label:String(v.venue_name||'').trim().slice(0,120),name:normalize(v.venue_name||''),
        id:v.venue_id,score:v.day_raw?.length===1?v.day_raw[0]:null,at:now()})).filter(v=>v.name&&valid(v.lat,v.lng));
    });
  }
  function match(point,venues){
    return venues?.find(v=>meters(point,v)<180&&v.name===normalize(point.name));
  }
  const inRange=n=>Number.isFinite(n)&&n>=0&&n<=100;
  async function crowd(point,venues){
    const venue=match(point,venues);
    const observed=cache.get('live:'+point.id);
    const live=observed?.until>now()?await observed.value.catch(()=>null):null;
    const external=live||(inRange(venue?.score)?{score:venue.score,type:'Hourly forecast',at:venue.at}:null);
    return estimate([...votes.values()].filter(r=>r.id===point.id),external);
  }

  app.locals.plannerPlaces=async destination=>{
    const city=await resolve(destination);
    if(!city)return [];
    const points=await nearby(city);
    return points.places.filter(p=>p.kind==='sights'||p.kind==='food').slice(0,64);
  };
  app.locals.journey=require('./journey').install(app,{resolve,createRateLimiter});
  app.get('/api/trip-weather',createRateLimiter('trip-weather',15,minute),async(req,res)=>{
    const input=typeof req.query.city==='string'?req.query.city.trim():'';
    if(!input||input.length>100)return res.status(400).json({error:'Choose a city.'});
    try{
      const city=await resolve(input);
      if(!city)throw Error('City unavailable');
      const days=await cached('weather:'+city.lat+','+city.lng,30*minute,async()=>{
        const params=new URLSearchParams({latitude:city.lat,longitude:city.lng,timezone:'auto',forecast_days:16,
          daily:'temperature_2m_max,temperature_2m_min,precipitation_probability_max'});
        const {daily}=await json('https://api.open-meteo.com/v1/forecast?'+params,4500);
        return daily.time.map((date,i)=>({date,min:daily.temperature_2m_min[i],max:daily.temperature_2m_max[i],rain:daily.precipitation_probability_max[i]}));
      });
      res.json({days});
    }catch{res.json({days:[]});}
  });
  function withListings(points,city,venues){
    const rows=[...(points?.places||[])];
    for(const b of businesses()){
      if(b.verified!==true||b.owner_id==null||!valid(b.lat,b.lng)||meters(b,city)>13000)continue;
      const kind=({food:'food',cafe:'food',travel:'stay',hotel:'stay',shops:'shops',transport:'transport'})[b.category]||'sights';
      const i=rows.findIndex(p=>normalize(p.name)===normalize(b.name)&&meters(p,b)<150);
      const place=i===-1?{id:'listing-'+b.id,name:b.name,lat:b.lat,lng:b.lng,detail:b.category,kind}:rows[i];
      rows[i===-1?rows.length:i]={...place,listing:String(b.id),hours:b.hours||place.hours||''};
    }
    // Provider coverage can include attractions missing from the OSM sample.
    for(const venue of venues||[]){
      if(!venue.id||!venue.label||meters(venue,city)>13000||
          rows.some(p=>meters(p,venue)<180&&normalize(p.name)===venue.name))continue;
      rows.push({id:'venue-'+venue.id,name:venue.label,lat:venue.lat,lng:venue.lng,kind:'sights',detail:'Tourist attraction'});
    }
    return rows.sort((a,b)=>meters(a,city)-meters(b,city));
  }
  const base='/api/explore';
  const limit=createRateLimiter('citymap',30,minute,r=>r.authUser?.id||r.ip);
  app.get(base,limit,async(req,res)=>{
    res.set('Cache-Control','no-store');
    prune();
    const input=typeof req.query.city==='string'?req.query.city.trim():'';
    if(!input||input.length>100||!/\p{L}/u.test(input))return res.status(400).json({error:'Enter a city name.'});
    let city;
    try{city=await resolve(input);}catch{return res.status(503).json({error:'City lookup unavailable. Try again shortly.'});}
    if(!city)return res.status(404).json({error:'City not found. Try the city followed by its state or country.'});
    if(req.query.center==='1')return res.json({city});
    const [points,venues]=await Promise.all([nearby(city).catch(()=>null),req.query.pinsOnly==='1'?[]:forecasts(city).catch(()=>null)]);
    const places=await Promise.all(withListings(points,city,venues).map(async p=>{
      known.set(p.id,now()+6*hour);
      return {...p,crowd:await crowd(p,venues),liveAvailable:!!match(p,venues)?.id};
    }));
    res.json({city,places,partial:!points||points.partial,checkedAt:now(),provider:!enabled?'off':venues?'enabled':'unavailable'});
  });
  app.post(base+'/report',requireAuth,createRateLimiter('crowd-vote',10,hour,r=>r.authUser.id),async(req,res)=>{
    prune();
    const {spot,level}=req.body;
    const value=new Map([['Quiet',15],['Moderate',50],['Busy',90]]).get(level);
    if(!known.has(spot)||value==null)return res.status(400).json({error:'Refresh the map and choose a place.'});
    const uid=String(req.authUser.id);
    votes.set(spot+':'+uid,{uid,id:spot,time:now(),value});
    const rows=[...votes.values()].filter(r=>r.id===spot);
    res.json({status:'received',published:rows.length>=3});
  });
  app.post(base+'/live',requireAuth,createRateLimiter('venue-live',5,hour,r=>r.authUser.id),async(req,res)=>{
    prune();
    const {spot,city}=req.body;
    if(!enabled||!known.has(spot)||typeof city!=='string'||!city||city.length>100)return res.status(400).json({error:'Live readings unavailable.'});
    try{
      const center=await resolve(city);
      const venues=await forecasts(center);
      const point=withListings(await nearby(center).catch(()=>null),center,venues).find(p=>p.id===spot);
      const venue=point&&match(point,venues);
      if(!venue?.id)return res.status(404).json({error:'No matched venue.'});
      const live=await cached('live:'+spot,30*minute,async()=>{
        const {analysis}=await best('forecasts/live',{venue_id:venue.id});
        return analysis?.venue_live_busyness_available===true&&inRange(analysis.venue_live_busyness)
          ?{type:'Live reading',score:analysis.venue_live_busyness,at:now()}:null;
      });
      res.json({live:!!live,crowd:await crowd(point,venues)});
    }catch{res.status(503).json({error:'Live data unavailable. Try later.'});}
  });
  const cleanup=setInterval(prune,minute);
  cleanup.unref();
  return uid=>{ for(const [k,row] of votes)if(row.uid===String(uid))votes.delete(k); };
};
module.exports.estimate=estimate;
module.exports.osmPlaces=osmPlaces;
