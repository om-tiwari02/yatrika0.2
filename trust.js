function reason(post,threshold=Number(process.env.TRUST_MIN_SCORE||60)){
  if(post.is_ai_altered===true||post.is_ai_altered===1||post.is_ai_altered==='true')return 'AI alteration flagged';
  if(post.promotion_status&&!/^(?:no promotion pattern detected|organic\b|none\b|clean\b)/i.test(post.promotion_status))return 'Promotion flagged';
  const score=post.ai_trust_score;
  if(score!=null&&score!==''&&Number.isFinite(+score)&&+score<(threshold>=0&&threshold<=100?threshold:60))return 'Below trust threshold';
  return null;
}
function matches(p,location){
  const q=location.trim().toLowerCase();
  if(!q)return false;
  return [p.location,...(Array.isArray(p.place_entities)?p.place_entities:[])].some(s=>
    String(s||'').toLowerCase().split(/\s*(?:,|—|\||\/)\s*/).some(v=>v===q||v.split(/\s+/).includes(q))||
    String(s||'').trim().toLowerCase()===q);
}
module.exports={reason,matches};
