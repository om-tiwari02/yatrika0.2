// Place analytics derived exclusively from real traveler posts stored in MongoDB.
// Nothing here is curated, hardcoded or simulated: every notification and heatmap
// point below originates from a post a traveler actually uploaded.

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
  const destinations=new Map(), uploads=[], lookups=new Set();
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
  const notifications=await Promise.all(flags);
  notifications.sort((a,b)=>(b.weight||0)-(a.weight||0));
  const byCount=(a,b)=>b.count-a.count;
  uploads.sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0));
  return {locationName:overview?'All destinations':query,overview,days,
    destinations:[...destinations.values()].sort(byCount),uploads:uploads.slice(0,60),
    safetyIndex:null,trafficIndex:null,crowdIndex:null,infraRating:null,bestHours:null,
    avoidHours:null,heatmapPoints,notifications,userPostsCount:uploads.length,dataSource:'community_posts',
    excluded,unknown,places:[...groups.values()].sort(byCount),halfLife};
}
module.exports={generatePlaceAnalytics};
