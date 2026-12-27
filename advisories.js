const topics={
  safety:/\b(?:theft|robbery|unsafe|assault|scam|landslide|evacuation|mugging)\b|चोरी|खतरा/i,
  traffic:/\b(?:traffic jam|congestion|gridlock|road closure|road closed|traffic diversion|traffic disruption|road blocked)\b|जाम|सड़क बंद/i,
  weather:/\b(?:flood(?:s|ing)?|storm|cyclone|heavy rain(?:fall)?|heatwave|snowfall|fog)\b|बाढ़|तूफान|भारी बारिश/i,
  construction:/\b(?:construction|roadworks?|bridge repairs?|road repairs?)\b|निर्माण/i
};
const cache=new Map();
async function cached(key,load){
  const existing=cache.get(key);
  if(existing?.until>Date.now())return existing.task;
  if(cache.size>=250)cache.delete(cache.keys().next().value);
  const task=load().catch(()=>null);
  cache.set(key,{task,until:Date.now()+45*60000});return task;
}
async function get(url,request){
  const response=await request(url,{signal:AbortSignal.timeout(4000)});
  if(!response.ok)throw Error();
  return response.json();
}
function timestamp(value){
  const d=Date.parse(String(value).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,'$1-$2-$3T$4:$5:$6Z'));
  return Number.isFinite(d)?d:null;
}
async function confirm(flag,place,coords,request=fetch){
  const now=Date.now();
  if(!flag.created_at||!Number.isFinite(Date.parse(flag.created_at)))return {status:'Unverified'};
  if(now-Date.parse(flag.created_at)>7*86400000)return {status:'Expired'};
  place=place.replace(/[^\p{L}\p{M} -]/gu,'').trim().slice(0,80);
  if(place.length<2)return {status:'Unverified'};
  const articles=cached('news'+place,async()=>{
    const result=await get('https://api.gdeltproject.org/api/v2/doc/doc?mode=artlist&format=json&timespan=7d&maxrecords=75&sort=datedesc&query='+encodeURIComponent('"'+place+'"'),request);
    if(!Array.isArray(result.articles))throw Error();
    return result.articles;
  });
  const weather=flag.category==='weather'&&coords?cached('wx'+coords,async()=>{
    const data=await get('https://api.open-meteo.com/v1/forecast?latitude='+coords[0].toFixed(2)+'&longitude='+coords[1].toFixed(2)+'&current=precipitation,weather_code',request);
    return data.current&&Number.isFinite(data.current.precipitation)?{rain:data.current.precipitation,time:data.current.time}:null;
  }):null;
  const [news,conditions]=await Promise.all([articles,weather]);
  const found=[];
  for(const item of news||[]){
    const time=timestamp(item.seendate);
    if(!time||time>now||Math.abs(time-Date.parse(flag.created_at))>72*3600000||
      !/^https?:\/\/\S+$/i.test(item.url)||!String(item.title).toLowerCase().includes(place.toLowerCase()))continue;
    const title=String(item.title);
    const event=flag.message.match(topics[flag.category])?.[0].toLowerCase();
    const conflict=/reopened|cleared|lifted|false alarm|denies|ruled out|no disruption/i.test(title);
    if(!event||(!title.toLowerCase().includes(event)&&!(conflict&&flag.category==='traffic'&&/\broad\b/i.test(title))))continue;
    found.push({headline:title.slice(0,240),url:item.url,time:new Date(time).toISOString(),conflict});
  }
  const source=found.find(i=>i.conflict)||found[0]||null;
  return {status:source?(source.conflict?'Conflicting':'Confirmed by news'):news?'Community-reported only':'Unverified',
    news:source,weather:conditions,weatherUnavailable:flag.category==='weather'&&!conditions};
}
module.exports={topics,confirm};
