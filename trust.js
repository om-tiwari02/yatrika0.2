function reason(post,threshold=Number(process.env.TRUST_MIN_SCORE||60)){
  if(post.is_ai_altered===true||post.is_ai_altered===1||post.is_ai_altered==='true')return 'AI alteration flagged';
  if(post.promotion_status&&!/^(?:no promotion pattern detected|organic\b|none\b|clean\b)/i.test(post.promotion_status))return 'Promotion flagged';
  const score=post.ai_trust_score;
  if(score!=null&&score!==''&&Number.isFinite(+score)&&+score<(threshold>=0&&threshold<=100?threshold:60))return 'Below trust threshold';
  return null;
}
function placeName(value){
  return String(value??'').replace(/^📍\s*/u,'').replace(/\s*—\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/,'')
    .replace(/\s+/g,' ').trim();
}
function matches(p,location){
  const normalize=v=>placeName(v).normalize('NFKC').toLowerCase().replace(/[\s,|/:—–-]+/gu,' ').trim();
  const q=normalize(location);
  if(!q)return false;
  return [p.location,...(Array.isArray(p.place_entities)?p.place_entities:[])].some(s=>{
    const name=normalize(s);
    return name&&(' '+name+' ').includes(' '+q+' ');
  });
}
module.exports={reason,matches,placeName};
