// Shared browser and server lookup. The data file credits GeoNames, CC BY 4.0.
(function(){
  const fold=value=>String(value||'').trim().toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{M}\d]+/gu,' ').trim();
  const aliases=new Map(Object.entries({
    bangalore:'Bengaluru',bombay:'Mumbai',calcutta:'Kolkata',allahabad:'Prayagraj',
    gurgaon:'Gurugram',madras:'Chennai',banaras:'Varanasi',kashi:'Varanasi',
    khajuraho:'Khajuraho Group of Monuments',darjeeling:'Darjiling',dharamshala:'Dharamsala',
    panaji:'Panjim',goa:'Panjim',cochin:'Kochi','new delhi india':'New Delhi',
    'दिल्ली':'Delhi','जयपुर':'Jaipur','इंदौर':'Indore','मुंबई':'Mumbai','मनाली':'Manali',
    'वाराणसी':'Varanasi','आगरा':'Agra','बेंगलुरु':'Bengaluru','उज्जैन':'Ujjain'
  }));
  const regions={mp:'madhya pradesh',up:'uttar pradesh',hp:'himachal pradesh',ukd:'uttarakhand',
    mh:'maharashtra',rj:'rajasthan',ka:'karnataka',tn:'tamil nadu',wb:'west bengal'};
  function index({rows,countries}){
    const names=new Map(),qualified=new Map();
    const label=r=>[r[0],r[1]||countries[r[2]]].filter(Boolean).join(', ');
    for(const row of rows){
      const key=fold(row[0]);
      if(!names.has(key))names.set(key,[]);
      const list=names.get(key);
      if(key==='manali'&&row[1]==='Himachal Pradesh')list.unshift(row);
      else list.push(row);
      for(const suffix of [row[1],countries[row[2]],row[2]]){
        const full=key+' '+fold(suffix);
        if(suffix&&!qualified.has(full))qualified.set(full,row);
      }
    }
    function find(value){
      const [first,...parts]=String(value).split(/[,—]/).map(fold).filter(Boolean);
      if(!first)return null;
      const key=fold(aliases.get(first)||first);
      const matches=names.get(key)||[];
      const row=matches.find(r=>parts.every(p=>[r[1],countries[r[2]],r[2]].map(fold).includes(Object.hasOwn(regions,p)?regions[p]:p)))||
        (!parts.length&&qualified.get(key));
      if(!row)return null;
      const [name,state,country,lat,lng,timezone]=row;
      return {name,lat,lng,country,region:[state,countries[country]].filter(Boolean).join(', '),timezone};
    }
    function suggest(value){
      const s=fold(value);
      if(s.length<2)return [];
      const results=new Set();
      for(const [key,items] of names){
        if(!key.startsWith(s))continue;
        for(const item of items)results.add(label(item));
        if(results.size>=7)break;
      }
      return [...results].slice(0,7);
    }
    return {find,suggest};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports=index(require('./cities.json'));return;}
  const ready=fetch('assets/cities.json').then(r=>r.json()).then(index).catch(()=>null);
  const extra=new Set();
  function suggest(input){
    const list=input.list;
    if(!list)return;
    const value=fold(input.value);
    ready.then(data=>{
      if(fold(input.value)!==value)return;
      const options=new Set([...extra].filter(x=>fold(x).startsWith(value)).slice(0,4));
      for(const city of data?.suggest(input.value)||[])options.add(city);
      list.replaceChildren(...[...options].slice(0,10).map(s=>new Option(s,s)));
    });
  }
  const inputs=['placeSearchInput','destInput','originInput'].map(id=>document.getElementById(id)).filter(Boolean);
  inputs.forEach(input=>{
    input.addEventListener('input',()=>suggest(input));
    input.addEventListener('focus',()=>suggest(input));
  });
  window.citySearch={ready,add(places){
    for(const p of places)if(p.name)extra.add(p.name);
    inputs.forEach(suggest);
  }};
})();
