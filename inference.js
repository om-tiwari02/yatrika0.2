const crypto=require('node:crypto');
const entities=require('./entities');
module.exports=function inference(env,request){
  const url=env.MODEL_SERVICE_URL?.replace(/\/$/,'');
  const cache=new Map();
  async function analyze(data,timeout){
    if(!url)return {};
    const body=JSON.stringify(data),key=crypto.createHash('sha256').update(body).digest('hex');
    if(cache.has(key))return cache.get(key);
    try{
      const res=await request(url+'/analyze',{method:'POST',headers:{'content-type':'application/json'},body,signal:AbortSignal.timeout(timeout)});
      if(!res.ok)return {};
      const result=await res.json();
      if(cache.size>=100)cache.delete(cache.keys().next().value);
      cache.set(key,result);
      return result;
    }catch{return {};}
  }
  function suggestions(data,caption){
    const fields=entities(caption);
    if(data.tags?.length)fields.Tags=data.tags.join(', ').slice(0,300);
    if(data.category&&data.category!=='other')fields.Category=data.category;
    fields.Location ||= data.places?.[0];
    for(const text of data.venues||[]){
      if(/hotel|होटल/i.test(text))fields.HotelName ||= text;
      if(/restaurant|cafe|ढाबा/i.test(text))fields.FoodPlace ||= text;
    }
    return fields;
  }
  const vectors=new Map();
  function signals(post,data,db){
    post.place_entities=(data.places||[]).slice(0,6);
    const vector=data.embedding;
    if(!Array.isArray(vector)||!vector.length||!vector.every(Number.isFinite))return;
    const duplicates=[];
    for(const [id,prev] of vectors){
      if(id!==post.id&&prev.length===vector.length&&prev.reduce((n,v,i)=>n+v*vector[i],0)>0.995)duplicates.push(id);
    }
    if(vectors.size>=2000)vectors.delete(vectors.keys().next().value);
    vectors.set(post.id,vector);
    post.possible_reuse=duplicates.some(id=>db.posts.some(p=>p.id===id));
    post.clip_match=Number.isFinite(data.match)?data.match:null;
    const penalty=(post.possible_reuse?10:0)+(post.clip_match!=null&&post.clip_match<0.15?10:0);
    if(Number.isFinite(post.ai_trust_score))post.ai_trust_score=Math.max(0,post.ai_trust_score-penalty);
  }
  return {analyze,suggestions,signals,enabled:!!url};
};
