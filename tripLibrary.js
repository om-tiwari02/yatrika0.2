const {randomUUID}=require('node:crypto');
const {blocked}=require('./community');
const budget=require('./assets/tripBudget');
const text=(s,max=200)=>typeof s==='string'?s.trim().slice(0,max):'';
const amount=n=>Number.isFinite(n)&&n>=0&&n<=10000000?Math.round(n*100)/100:null;
const kinds=['Visit','Food','Stay','Transport'];
function itinerary(input){
  if(!input||!text(input.destination)||!Number.isInteger(input.travelers)||input.travelers<1||input.travelers>50||
    !Array.isArray(input.itinerary)||!input.itinerary.length||input.itinerary.length>14)throw Error();
  const days=input.itinerary.map((d,i)=>{
    if(!Array.isArray(d.activities)||d.activities.length>20)throw Error();
    const activities=d.activities.map(a=>{
      if(!text(a.title)||!kinds.includes(a.kind)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time))throw Error();
      const stop={title:text(a.title),kind:a.kind,time:text(a.time,5),nearest_location:text(a.nearest_location),
        cost:amount(a.cost),estimated_cost:amount(a.estimated_cost)};
      if(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(a.end_time))stop.end_time=text(a.end_time,5);
      if(Number.isSafeInteger(a.post_id))stop.post_id=a.post_id;
      return stop;
    });
    const allowances={};
    for(const kind of kinds)if(amount(d.allowances?.[kind])!==null)allowances[kind]=amount(d.allowances[kind]);
    return {day:i+1,generation:text(d.generation,30),activities,allowances,
      ...(d.allowanceBasis==='tier'?{allowanceBasis:'tier'}:{})};
  });
  const getting_there=require('./journey').saved(input.getting_there,input.travelers);
  return {destination:text(input.destination),travelers:input.travelers,itinerary:days,getting_there,total:budget(days,getting_there).total};
}

module.exports=function install(app,{readDB,writeDB,requireAuth,findUserByUsername,findUserById,createRateLimiter}){
  const path='/api/library';
  const owns=(row,u)=>row.owner===u.id;
  function allowed(db,row,u){
    const owner=findUserById(db,row.owner);
    return owns(row,u)||!!(owner&&row.editors.includes(u.id)&&!blocked(db,u.username,owner.username));
  }
  function present(db,trip,user,posts){
    const {owner,editors,...result}=trip;
    const mine=owns(trip,user);
    return {...result,mine,ownerName:findUserById(db,owner)?.username,
      editors:mine?editors.map(id=>findUserById(db,id)?.username).filter(Boolean):[],
      journal:(db.journals||[]).find(j=>j.uid===user.id&&j.trip===trip.id)?.note||'',
      unavailable:trip.plan.itinerary.flatMap(d=>d.activities).filter(a=>a.post_id&&!posts.has(a.post_id)).map(a=>a.post_id)};
  }
  app.use(path,requireAuth,createRateLimiter('library',90,60000,r=>r.authUser.id),(req,res,next)=>{
    res.set('Cache-Control','no-store');next();
  });
  app.get(path,(req,res)=>{
    const db=readDB(),u=req.authUser;
    const posts=new Map(db.posts.filter(p=>!p.moderated&&!blocked(db,u.username,p.username)).map(p=>[p.id,p]));
    const trips=(db.trips||[]).filter(t=>allowed(db,t,u)).map(t=>present(db,t,u,posts));
    const collections=(db.collections||[]).filter(c=>owns(c,u)).map(c=>({
      id:c.id,name:c.name,spots:c.posts.map(id=>{
        const p=posts.get(id);
        return p?{id,place:p.location,title:p.must_visit_name||p.hotel_name||p.food_place||p.location}:{id,unavailable:true};
      })
    }));
    res.json({trips,collections});
  });
  app.post(path+'/collections',(req,res)=>{
    const db=readDB(),u=req.authUser;
    db.collections ||= [];
    const name=text(req.body.name,50);
    const posts=[...new Set(Array.isArray(req.body.posts)?req.body.posts:[])];
    const saved=db.saves.filter(s=>String(s.user_id)===String(u.id)).map(s=>s.post_id);
    if(!name||!posts.length||posts.length>50||posts.some(id=>!saved.includes(id)||
      !db.posts.some(p=>p.id===id&&!p.moderated&&!blocked(db,u.username,p.username)))){
      return res.status(400).json({error:'Name your collection and select up to 50 available saved spots.'});
    }
    let row=db.collections.find(c=>owns(c,u)&&c.name.toLowerCase()===name.toLowerCase());
    if(!row){
      if(db.collections.filter(c=>owns(c,u)).length>=40)return res.status(409).json({error:'Collection limit reached.'});
      row={id:randomUUID(),name,posts:[],owner:u.id};db.collections.push(row);
    }
    row.posts=[...new Set(row.posts.concat(posts))];
    if(row.posts.length>50)return res.status(400).json({error:'Choose a smaller collection.'});
    writeDB(db);res.json({id:row.id});
  });
  app.post(path+'/trips',(req,res)=>{
    const db=readDB(),u=req.authUser;
    db.trips ||= [];
    let trip;
    if(req.body.tripId){
      trip=db.trips.find(t=>t.id===req.body.tripId&&allowed(db,t,u));
      if(!trip)return res.status(404).json({error:'Trip unavailable.'});
      if(trip.version!==req.body.version)return res.status(409).json({error:'This trip changed. Reopen it before saving.'});
    }else{
      if(db.trips.filter(t=>owns(t,u)).length>=50)return res.status(409).json({error:'Trip limit reached.'});
      trip={id:randomUUID(),owner:u.id,editors:[],version:0};db.trips.push(trip);
    }
    try{trip.plan=itinerary(req.body.plan);}catch{return res.status(400).json({error:'Check your trip days, times and places.'});}
    const options=req.body.preferences||{};
    trip.preferences={journey:trip.plan.getting_there,destination:trip.plan.destination,travelers:trip.plan.travelers,days:trip.plan.itinerary.length,
      interests:text(options.interests,500),budget:String(amount(Number(options.budget))||''),
      startDate:/^\d{4}-\d\d-\d\d$/.test(options.startDate)&&Number.isFinite(Date.parse(options.startDate))?options.startDate:'',
      budgetTier:text(options.budgetTier,50),groupSize:text(options.groupSize,50),travelStyle:text(options.travelStyle,50)};
    trip.updated=new Date().toISOString();
    trip.version++;
    writeDB(db);res.json({id:trip.id,version:trip.version,updated:trip.updated});
  });
  app.post(path+'/trips/:id/access',(req,res)=>{
    const db=readDB(),u=req.authUser,peer=findUserByUsername(db,text(req.body.member,50));
    const trip=db.trips?.find(t=>t.id===req.params.id&&owns(t,u));
    if(!trip||!peer||peer.id===u.id||typeof req.body.invite!=='boolean'||(req.body.invite&&blocked(db,u.username,peer.username)))
      return res.status(400).json({error:'Check the trip and traveler username.'});
    trip.editors=trip.editors.filter(id=>id!==peer.id);
    if(req.body.invite)trip.editors.push(peer.id);
    if(trip.editors.length>10)return res.status(400).json({error:'Up to 10 editors per trip.'});
    writeDB(db);res.json({ok:true});
  });
  app.post(path+'/trips/:id/journal',(req,res)=>{
    const db=readDB(),u=req.authUser;
    const trip=db.trips?.find(t=>t.id===req.params.id&&allowed(db,t,u));
    if(!trip)return res.status(404).json({error:'Trip unavailable.'});
    db.journals=(db.journals||[]).filter(j=>!(j.uid===u.id&&j.trip===trip.id));
    const note=text(req.body.note,4000);
    if(note)db.journals.push({uid:u.id,trip:trip.id,note});
    writeDB(db);res.json({ok:true});
  });
  app.delete(path+'/:kind/:id',(req,res)=>{
    const db=readDB(),kind=req.params.kind;
    if(!['trips','collections'].includes(kind))return res.status(404).json({error:'Unknown item.'});
    const row=db[kind]?.find(t=>t.id===req.params.id&&owns(t,req.authUser));
    if(!row)return res.status(404).json({error:'Item unavailable.'});
    db[kind]=db[kind].filter(t=>t!==row);
    if(kind==='trips')db.journals=(db.journals||[]).filter(j=>j.trip!==row.id);
    writeDB(db);res.json({ok:true});
  });
};
