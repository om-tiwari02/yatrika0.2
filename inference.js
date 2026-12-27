const crypto=require('node:crypto');
const entities=require('./entities');
module.exports=function inference(env,request){
  let url=env.MODEL_SERVICE_URL?.replace(/\/$/,'');
  const cache=new Map(),pending=new Map();
  function configure(origin){url=origin;cache.clear();}
  async function health(){
    if(!url)return {available:false,loaded:[],configured:[]};
    try{
      const res=await request(url+'/health',{signal:AbortSignal.timeout(2000)});
      if(!res.ok)throw Error();
      const {configured,loaded,failures}=await res.json();
      return {available:!!configured?.length,configured,loaded,failures};
    }catch{return {available:false,loaded:[],configured:[]};}
  }
  async function warm(){
    if(!url)return;
    try{await request(url+'/warm',{method:'POST',signal:AbortSignal.timeout(2500)});}catch{}
  }
  async function analyze(data,timeout){
    if(!url)return {};
    const body=JSON.stringify(data),key=crypto.createHash('sha256').update(body).digest('hex');
    if(cache.has(key))return cache.get(key);
    if(pending.has(key))return pending.get(key);
    if(pending.size>=6)return {};
    const work=async()=>{
      try{
        const res=await request(url+'/analyze',{method:'POST',headers:{'content-type':'application/json'},body,signal:AbortSignal.timeout(timeout)});
        if(!res.ok)return {};
        const result=await res.json();
        if(!result||typeof result!=='object')return {};
        if(!Object.keys(result).some(k=>k.endsWith('_unavailable'))){
          if(cache.size>=100)cache.delete(cache.keys().next().value);
          cache.set(key,result);
        }
        return result;
      }catch{return {};}
    };
    const job=work();pending.set(key,job);
    try{return await job;}finally{pending.delete(key);}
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
  const vectors=new Map(),reports=new Map(),mentions=new Map();
  function remember(map,key,value){
    if(map.size>=2000)map.delete(map.keys().next().value);
    map.set(key,value);
  }
  function advisory(post,category){
    const report=reports.get(post.id);
    if(report?.description===post.description)return report.values[category];
  }
  function commentSignal(comment,data,db){
    const promo=/book now|discount|promo code|buy now|छूट/i;
    const author=comment.user_id;
    if(!promo.test(comment.text))return [];
    const result=suggestions(data,comment.text);
    const names=[result.HotelName,result.FoodPlace,...(data.venues||[])]
      .filter(v=>typeof v==='string'&&v.trim().length>=3).map(v=>v.trim().toLowerCase());
    if(!names.length)return [];
    remember(mentions,comment.id,names);
    const matching=db.comments.filter(c=>c.user_id===author&&promo.test(c.text)&&
      mentions.get(c.id)?.some(v=>names.includes(v)));
    return new Set(matching.map(c=>c.post_id)).size>=3?matching:[];
  }
  function signals(post,data,db){
    if(data.advisories)remember(reports,post.id,{description:post.description,values:data.advisories});
    if(Array.isArray(data.places))post.place_entities=data.places.slice(0,6);
    const vector=data.embedding;
    if(!Array.isArray(vector)||!vector.length||!vector.every(Number.isFinite))return;
    const duplicates=[];
    for(const [id,prev] of vectors){
      if(id!==post.id&&prev.length===vector.length&&prev.reduce((n,v,i)=>n+v*vector[i],0)>0.995)duplicates.push(id);
    }
    const previousPenalty=(post.possible_reuse?10:0)+(post.clip_match!=null&&post.clip_match<0.15?10:0);
    remember(vectors,post.id,vector);
    post.possible_reuse=db.posts.some(p=>p.id!==post.id&&(p.media===post.media||duplicates.includes(p.id))&&
      (Date.parse(p.created_at)<Date.parse(post.created_at)||Number(p.id)<Number(post.id)));
    post.clip_match=Number.isFinite(data.match)?data.match:null;
    const penalty=(post.possible_reuse?10:0)+(post.clip_match!=null&&post.clip_match<0.15?10:0);
    if(Number.isFinite(post.ai_trust_score))post.ai_trust_score=Math.max(0,post.ai_trust_score+previousPenalty-penalty);
  }
  return {analyze,suggestions,signals,advisory,commentSignal,configure,health,warm,get enabled(){return !!url}};
};
