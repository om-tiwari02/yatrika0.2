(() => {
  const list=document.getElementById('offlinePlans');
  function render(){
    list.replaceChildren();
    if(!localStorage.getItem('knowASpotToken'))return;
    let trips;
    try{trips=JSON.parse(localStorage.getItem('yatrika-offline')||'[]');}catch{return;}
    const node=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
    for(const item of trips){
      const box=document.createElement('section');
      box.append(node('h2',item.plan.destination),node('p','Saved version · '+new Date(item.updated).toLocaleString()));
      if(item.date)box.append(node('p','Departure · '+item.date));
      const route=item.plan.getting_there;
      if(route)box.append(node('p',route.origin+' → '+item.plan.destination+' · '+route.name+' · '+
        (route.direction==='return'?'Round trip':'One way')+' · ₹'+route.total.toLocaleString('en-IN')+' for the group'));
      if(item.plan.total!=null)box.append(node('p','Trip estimate · ₹'+item.plan.total.toLocaleString('en-IN')));
      for(const day of item.plan.itinerary){
        box.append(node('h3','Day '+day.day));
        for(const a of day.activities){
          const price=a.cost??a.estimated_cost;
          box.append(node('p',[a.time,a.title,a.nearest_location,price!=null?'₹'+price:''].filter(Boolean).join(' · ')));
        }
      }
      list.append(box);
    }
  }
  render();
  window.addEventListener('storage',render);
  window.addEventListener('pageshow',render);
})();
