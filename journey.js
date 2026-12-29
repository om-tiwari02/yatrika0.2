// Planning ranges only. No service numbers, departures or seat inventory are inferred.
const {normalize}=require('./travelResearch');
const tables={
  train:[
    ['second','Second sitting',0.34,0.58,55,25],
    ['sleeper','Sleeper',0.49,0.87,130,45],
    ['third','AC 3 tier',1.25,1.98,510,110],
    ['secondAc','AC 2 tier',1.85,2.85,730,145]
  ],
  bus:[
    ['ordinary','Ordinary bus',1.05,1.85,55,20],
    ['ac','AC seater',1.55,2.7,150,70],
    ['coach','AC sleeper',2.05,3.8,360,115]
  ],
  car:[['own','Own car · fuel only',5,9,50,0]],
  flight:[]
};
const modes={train:'Train',bus:'Bus',car:'Car',flight:'Flight'};
const bad=message=>Object.assign(Error(message),{code:'JOURNEY'});
const price=n=>Number.isFinite(n)&&n>0&&n<=1e8;
const clean=s=>typeof s==='string'?s.trim().slice(0,100):'';
function distance(a,b){
  const rad=Math.PI/180;
  const d=Math.sin((b.lat-a.lat)*rad/2)**2+
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,d)));
}
function install(app,{resolve,createRateLimiter}){
  async function quote(input,destination,travelers,budget){
    if(input==null)return null;
    const origin=clean(input.origin),mode=input.mode,direction=input.direction;
    if(!origin||!clean(destination)||normalize(origin)===normalize(destination))throw bad('Enter two different cities, or clear the starting point for local costs only.');
    if(!Number.isInteger(travelers)||travelers<1||travelers>50||!Object.hasOwn(tables,mode)||
       typeof mode!=='string'||!['one','return'].includes(direction))throw bad('Choose a travel mode, direction and number of travelers.');
    if((input.limit!=null&&!price(input.limit))||(input.custom!=null&&(!price(input.custom)||input.custom<1||input.custom>1e6)))throw bad('Enter a positive fare or travel budget.');
    const legs=direction==='return'?2:1;
    const limit=Math.min(...[Number(budget),input.limit].filter(price),Infinity);
    const common={origin,mode,direction,limit:input.limit??null,custom:input.custom??null};
    const options=[];
    const add=(id,name,low,high)=>{
      const total=Math.round((low+high)*50)/100;
      options.push({id,name,low,high,total,fit:limit===Infinity?'estimate':low>limit?'over':high>limit?'close':'within'});
    };
    let km=null,reason='';
    if(input.custom!=null){
      const fare=Math.round(input.custom*100)*legs*(mode==='car'?1:travelers)/100;
      add('custom',modes[mode]+' · your fare',fare,fare);
    }else if(mode==='flight'){
      reason='Flight prices depend on the departure date. Enter a one-way fare from the airline.';
    }else{
      if(!/\p{L}/u.test(origin)||!/\p{L}/u.test(destination))throw bad('Enter city names for the journey.');
      const [a,b]=await Promise.all([resolve(origin),resolve(clean(destination))]).catch(()=>[]);
      if(!a||!b)reason='Could not locate both cities. Add a state or country, or enter a known fare.';
      else if(a.country!=='IN'||b.country!=='IN')reason='Automatic estimates cover trips within India. Enter a fare in rupees for this route.';
      else if(distance(a,b)<2)reason='These places resolve to the same area. Check the cities, or leave the start blank for local costs only.';
      else{
        km=Math.round(distance(a,b)*(mode==='train'?1.22:1.27));
        const units=legs*(mode==='car'?Math.ceil(travelers/4):travelers);
        for(const [id,label,min,max,floor,extra] of tables[mode]){
          const low=Math.ceil(Math.max(floor,min*km+extra)/5)*5;
          const high=Math.ceil(Math.max(floor*1.25,max*km+extra)/5)*5;
          add(id,label,low*units,high*units);
        }
      }
    }
    return {...common,options,km,reason};
  }
  app.post('/api/journey',createRateLimiter('journey',40,60000),async(req,res)=>{
    try{
      const {journey,destination,travelers,budget}=req.body||{};
      if(!journey)throw bad('Enter a starting city.');
      res.set('Cache-Control','no-store').json(await quote(journey,destination,travelers,budget));
    }catch(err){res.status(400).json({error:err.code==='JOURNEY'?err.message:'Unable to compare transport.'});}
  });
  return async function selected(input,destination,travelers,budget){
    const result=await quote(input,destination,travelers,budget);
    if(!result)return null;
    const {options,reason,...details}=result;
    const item=options.find(o=>o.id===input.id);
    if(!item)throw bad(reason||'Choose a travel option for this route.');
    if(item.fit==='over'||item.total>Math.min(input.limit||Infinity,Number(budget)||Infinity))
      throw bad('This travel estimate exceeds your budget. Choose another option or adjust your budget.');
    return {...details,...item};
  };
}
function saved(row,travelers){
  if(row==null)return null;
  const {origin,mode,direction,id,low,high,km,limit,custom}=row;
  const name=id==='custom'&&Object.hasOwn(modes,mode)?modes[mode]+' · your fare':tables[mode]?.find?.(option=>option[0]===id)?.[1];
  if(!name||!clean(origin)||!['one','return'].includes(direction)||!price(low)||!price(high)||high<low||
     (km!=null&&(!Number.isInteger(km)||km<1||km>30000))||(limit!=null&&!price(limit))||
     (id==='custom'&&(!price(custom)||low!==high||low!==Math.round(custom*100)*(direction==='return'?2:1)*(mode==='car'?1:travelers)/100)))throw Error();
  return {origin:clean(origin),mode,direction,id,name,low,high,total:Math.round((low+high)*50)/100,
    km:km??null,limit:limit??null,custom:id==='custom'?custom:null};
}
module.exports={install,saved};
