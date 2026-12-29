// Compute from line items on both server and client, including after replacing a day.
function tripBudget(days,journey) {
  let reported=0,estimated=0,priced=0,unknown=0;
  const byKind={Visit:0,Food:0,Stay:0,Transport:0};
  const daily=days.map(day=>{
    let subtotal=0,hasPrice=false;
    function add(kind,value,estimate) {
      if(!Number.isFinite(value)){unknown++;return;}
      const cents=Math.round(value*100);
      if(estimate)estimated+=cents;
      else reported+=cents;
      byKind[kind]+=cents;
      subtotal+=cents;
      priced++;
      hasPrice=true;
    }
    for(const a of day.activities)add(a.kind,a.cost??a.estimated_cost,a.cost==null);
    for(const [kind,value] of Object.entries(day.allowances||{}))add(kind,value,true);
    return hasPrice?subtotal/100:null;
  });
  if(journey&&Number.isFinite(journey.total)){
    const cents=Math.round(journey.total*100);
    estimated+=cents;priced++;
    byKind.Intercity=cents;
  }
  return {total:priced?(reported+estimated)/100:null,reported:reported/100,estimated:estimated/100,unknown,daily,
    by_kind:Object.fromEntries(Object.entries(byKind).map(([k,v])=>[k,v/100]))};
}
if(typeof module!=='undefined')module.exports=tripBudget;
