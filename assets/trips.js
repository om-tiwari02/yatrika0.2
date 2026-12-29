const tripTools=(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$('tripDialog'),content=$('tripContent'),feedback=$('tripFeedback');
  const apiRoot=window.yatrikaApi;
  const params=new URLSearchParams(location.search);
  const node=(tag,value,cls)=>{
    const e=document.createElement(tag);
    if(value!=null)e.textContent=value;
    if(cls)e.className=cls;
    return e;
  };
  const button=(label,fn,primary=false)=>{
    const e=node('button',label,'tool'+(primary?' primary':''));
    e.type='button';
    e.onclick=async()=>{
      if(e.disabled)return;
      e.disabled=true;
      try {await fn();}
      catch(err){(dialog.open?feedback:$('planStatus')).textContent=err.message;}
      finally{e.disabled=false;}
    };
    return e;
  };
  const field=(parent,name,type,value='')=>{
    const label=node('label',name);
    const input=node(type==='textarea'?'textarea':'input');
    if(type!=='textarea')input.type=type;
    input.value=value;
    label.append(input);parent.append(label);return input;
  };
  function modal(name){
    $('tripDialogTitle').textContent=name;
    feedback.textContent='';content.replaceChildren();
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  dialog.querySelector('header button').onclick=()=>dialog.close();
  const money=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
  let selected=null,dayMap,mapVersion=0,weatherFor='',weatherPromise,libraryVersion=0;
  const offline=()=>JSON.parse(localStorage.getItem('yatrika-offline')||'[]');
  async function request(path='',body,method=body?'POST':'GET'){
    const response=await fetch(apiRoot+'/library'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Please try again.');
    return data;
  }
  function loggedIn(){
    if(getAuthToken())return true;
    modal('Your trip library');
    const link=node('a','Log in','tool primary');link.href='auth.html?mode=login&next=planner';
    content.append(node('p','Log in to save plans, make collections or work with other travelers.'),link);
    return false;
  }
  function loadTrip(trip){
    selected=trip;currentPlan=trip.plan;lastRequest=trip.preferences;
    for(const [id,key] of Object.entries({destInput:'destination',travelerCount:'travelers',daysInput:'days',budgetAmount:'budget',groupSizeSelect:'groupSize',budgetTierSelect:'budgetTier',travelStyleSelect:'travelStyle',interestsInput:'interests',startDate:'startDate'})){
      $(id).value=lastRequest[key]??'';
    }
    journeyPicker.restore(trip.plan.getting_there);
    syncDayPresets();dialog.close();
    $('plannerForm').classList.add('hidden');$('resultsArea').classList.remove('hidden');
    $('planStatus').textContent=trip.unavailable?.length?'Some source posts are unavailable. Confirm those stops before traveling.':'';
    renderItinerary(currentPlan);
    $('resultsArea').scrollIntoView({block:'start'});
  }
  function offlineCopy(trip,remove){
    const rows=offline().filter(t=>t.id!==trip.id);
    if(!remove)rows.push({id:trip.id,plan:trip.plan,date:trip.preferences.startDate,updated:trip.updated});
    localStorage.setItem('yatrika-offline',JSON.stringify(rows));
  }
  async function library(collections=false){
    if(!loggedIn())return;
    const version=++libraryVersion;
    modal(collections?'Collections':'My Trips');
    feedback.textContent='Loading…';
    let data;
    try{data=await request();}catch(err){feedback.textContent=err.message;return;}
    if(version!==libraryVersion||!dialog.open)return;
    feedback.textContent='';
    const rows=collections?data.collections:data.trips.sort((a,b)=>b.updated.localeCompare(a.updated));
    const remove=async row=>{
      if(!confirm('Delete this '+(collections?'collection':'trip and its journal entries')+'?'))return;
      await request('/'+(collections?'collections':'trips')+'/'+row.id,undefined,'DELETE');
      if(!collections){
        offlineCopy(row,true);
        if(selected?.id===row.id)selected=null;
      }
      await library(collections);
    };
    if(collections)content.append(button('New collection',createCollection,true));
    if(!rows.length)content.append(node('p',collections?'Make a collection from bookmarked feed posts.':'No trips yet. Generate an itinerary and choose Save trip.'));
    for(const row of rows){
      const card=node('article');
      content.append(card);
      if(collections){
        card.append(node('strong',row.name));
        const places=new Map();
        for(const p of row.spots){
          if(p.unavailable){card.append(node('p','Post no longer available'));continue;}
          const a=node('a',p.title);a.href='feed.html#post-'+encodeURIComponent(p.id);
          const line=node('p');line.append(a);card.append(line);
          const city=p.place.split(/[—,]/)[0].trim();
          if(city)places.set(city,[...(places.get(city)||[]),p.title]);
        }
        for(const [city,stops] of places)card.append(button('Plan '+city,()=>start(city,stops.join(', ')),true));
        card.append(button('Delete',()=>remove(row)));
        continue;
      }
      card.append(node('strong',row.plan.destination+' · '+row.plan.itinerary.length+' days'),
        node('p',(row.mine?'My trip':'Shared by @'+row.ownerName)+' · '+new Date(row.updated).toLocaleString()),
        button('Open itinerary',()=>loadTrip(row),true));
      const copy=offline().find(t=>t.id===row.id);
      if(row.mine){
        if(!copy||copy.updated!==row.updated)card.append(button(copy?'Update offline copy':'Save offline',async()=>{
          if(!('serviceWorker' in navigator))throw Error('Use HTTPS or localhost to save offline.');
          await navigator.serviceWorker.register('/sw.js');
          await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Offline setup failed. Retry online.')),9000))]);
          offlineCopy(row,false);await library();
        }));
        if(copy)card.append(button('Remove offline copy',async()=>{offlineCopy(row,true);await library();}));
        card.append(button('Delete',()=>remove(row)));
      }
      const log=node('details');
      log.append(node('summary','Private journal'));
      const note=field(log,'Only you can see this note','textarea',row.journal);note.maxLength=4000;
      log.append(button('Save journal',async()=>{
        await request('/trips/'+row.id+'/journal',{note:note.value});feedback.textContent='Journal saved.';
      }));
      card.append(log);
      if(row.mine){
        const access=node('details');
        access.append(node('summary','Manage editors'),node('p','Editors can view and change this itinerary and its trip preferences. They cannot see your journal.'));
        const member=field(access,'Traveler username','text');
        const change=async(name,invite)=>{
          await request('/trips/'+row.id+'/access',{member:name.trim().replace(/^@/,''),invite});
          await library();feedback.textContent=invite?'Editor added. They can open this trip under My Trips.':'Access removed.';
        };
        access.append(button('Add editor',()=>change(member.value,true)));
        for(const name of row.editors)access.append(button('Remove @'+name,()=>change(name,false)));
        card.append(access);
      }
    }
  }
  async function createCollection(){
    modal('New collection');
    const result=await fetch(apiRoot+'/posts/saved');
    if(!result.ok)throw Error('Could not load saved spots.');
    const spots=await result.json();
    if(!spots.length){
      const link=node('a','Explore the feed','tool');link.href='feed.html';
      content.append(node('p','Bookmark a spot in the feed to begin.'),link);return;
    }
    const name=field(content,'Collection name','text');name.maxLength=50;
    const checks=[];
    content.append(node('p','Use an existing name to add more places to that collection.'));
    for(const p of spots){
      const label=node('label'),check=node('input');check.type='checkbox';
      label.append(check,p.location+' · '+(p.must_visit_name||p.hotel_name||p.food_place||p.description||p.username).slice(0,95));
      checks.push([check,p.id]);content.append(label);
    }
    content.append(button('Save collection',async()=>{
      await request('/collections',{name:name.value,posts:checks.filter(([c])=>c.checked).map(([,id])=>id)});
      await library(true);
    },true));
  }
  function start(city,stop){
    dialog.close();$('editParamsBtn').click();
    $('destInput').value=city.slice(0,200);
    $('interestsInput').value=stop.slice(0,500);
    $('destInput').dispatchEvent(new Event('input'));
    $('destInput').focus({preventScroll:true});
    $('destInput').scrollIntoView({block:'center',behavior:'instant'});
  }
  function editStop(plan,index,i){
    const stops=plan.itinerary[index].activities,a=stops[i];
    modal(a?'Edit stop':'Add a stop');
    const form=node('form');content.append(form);
    const title=field(form,'Name','text',a?.title||'');title.maxLength=150;title.required=true;
    const place=field(form,'Area or address','text',a?.nearest_location||plan.destination);place.maxLength=180;
    const time=field(form,'Start time','time',a?.time||'10:00');time.required=true;
    const cost=field(form,'Group estimate in ₹ (optional)','number',a?.cost??a?.estimated_cost??'');
    cost.min='0';cost.step='0.01';cost.max='10000000';
    const kind=node('select');kind.setAttribute('aria-label','Type of stop');
    for(const k of ['Visit','Food','Stay','Transport'])kind.add(new Option(k,k));
    kind.value=a?.kind||'Visit';
    form.append(kind,node('button','Save stop','tool primary'));
    if(a)form.append(button('Remove stop',()=>{stops.splice(i,1);dialog.close();renderItinerary(plan,index);}));
    form.onsubmit=e=>{
      e.preventDefault();
      if(!title.value.trim())return;
      if(stops.some((s,j)=>s.time===time.value&&j!==i)){feedback.textContent='A stop already starts at this time.';return;}
      stops[i]={kind:kind.value,title:title.value.trim(),time:time.value,nearest_location:place.value.trim()||plan.destination,
        cost:null,estimated_cost:cost.value===''?null:Number(cost.value)};
      stops.sort((a,b)=>a.time.localeCompare(b.time));
      dialog.close();renderItinerary(plan,index);
    };
  }
  function split(plan){
    modal('Split expenses');
    const n=plan.travelers;
    content.append(node('p','Enter the actual amount each traveler paid. Everyone shares the total equally.'));
    const paid=Array.from({length:n},(_,i)=>field(content,'Traveler '+(i+1)+' · paid ₹','number'));
    const out=node('div');
    content.append(button('Calculate balances',()=>{
      const values=paid.map(el=>Math.round(Number(el.value)*100));
      if(values.some(v=>!Number.isSafeInteger(v)||v<0||v>1e10))throw Error('Enter valid amounts.');
      const sum=values.reduce((a,b)=>a+b,0);
      out.replaceChildren(node('strong','Total '+money(sum/100)));
      values.forEach((v,i)=>{
        const diff=v-Math.floor(sum/n)-(i<sum%n?1:0);
        out.append(node('p','Traveler '+(i+1)+(diff===0?' · settled':(diff>0?' receives ':' owes ')+money(Math.abs(diff)/100))));
      });
    },true),out);
  }

  function showWeather(plan,index,prefs){
    const target=$('dayWeather');target.replaceChildren();
    if(!prefs.startDate)return;
    const d=new Date(prefs.startDate+'T00:00:00Z');
    if(!Number.isFinite(d.getTime()))return;
    d.setUTCDate(d.getUTCDate()+index);
    const date=d.toISOString().slice(0,10);
    target.textContent=date+' · Checking weather…';
    if(weatherFor!==plan.destination){
      weatherFor=plan.destination;
      weatherPromise=fetch(apiRoot+'/trip-weather?city='+encodeURIComponent(weatherFor)).then(r=>r.json()).catch(()=>({days:[]}));
    }
    const version=mapVersion;
    weatherPromise.then(data=>{
      if(mapVersion!==version)return;
      const forecast=data.days?.find(row=>row.date===date);
      const link=node('a','Open-Meteo ↗');link.href='https://open-meteo.com/';link.target='_blank';link.rel='noopener';
      target.textContent=date+' · '+(forecast&&forecast.min!=null&&forecast.max!=null?forecast.min+'–'+forecast.max+' °C'+(forecast.rain!=null?' · '+forecast.rain+'% rain':''):'Forecast unavailable for this date')+' · ';
      target.append(link);
    });
  }
  async function route(plan,index){
    const version=mapVersion,caption=$('dayMapCaption');
    const stops=plan.itinerary[index].activities;
    caption.textContent='Locating stops…';
    const res=await fetch(apiRoot+'/explore?pinsOnly=1&city='+encodeURIComponent(plan.destination));
    const data=await res.json();
    if(version!==mapVersion)return;
    const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    const list=[];
    for(const [i,a] of stops.entries()){
      const match=data.places?.filter(p=>norm(p.name)===norm(a.title));
      if(match?.length===1)list.push({point:[match[0].lat,match[0].lng],number:i+1,name:a.title});
    }
    caption.textContent=list.length+' of '+stops.length+' mapped by name. Lines show stop order only. ';
    if(stops.length){
      const places=stops.map(a=>a.title+', '+(a.nearest_location||plan.destination));
      const url=new URL('https://www.google.com/maps/dir/');
      url.searchParams.set('api','1');url.searchParams.set('destination',places.at(-1));
      if(places.length>1)url.searchParams.set('origin',places[0]);
      if(places.length>2)url.searchParams.set('waypoints',places.slice(1,-1).join('|'));
      const link=node('a','Road directions ↗');link.href=url;link.target='_blank';link.rel='noopener noreferrer';caption.append(link);
    }
    if(!list.length||!window.L)return;
    $('dayMap').hidden=false;
    dayMap?.remove();
    dayMap=L.map('dayMap',{scrollWheelZoom:false});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}).addTo(dayMap);
    const line=L.polyline(list.map(s=>s.point),{color:'#222',dashArray:'7 6'}).addTo(dayMap);
    dayMap.fitBounds(line.getBounds(),{padding:[38,38],maxZoom:15});
    list.forEach(s=>L.marker(s.point,{icon:L.divIcon({className:'stop-dot',html:String(s.number),iconSize:[30,30]})}).bindPopup(node('strong',s.name)).addTo(dayMap));
  }
  function render(plan,index,prefs){
    mapVersion++;dayMap?.remove();dayMap=null;$('dayMap').hidden=true;$('dayMapCaption').replaceChildren();
    const stops=plan.itinerary[index].activities;
    $('saveTrip').textContent=selected?'Save changes':'Save trip';
    $('perPerson').textContent=plan.total==null?'':'Equal share · '+money(plan.total/plan.travelers)+' per person';
    $('tripActions').replaceChildren(button('Add stop',()=>editStop(plan,index,stops.length)),
      button('Day map',()=>route(plan,index)),button('Split expenses',()=>split(plan)));
    if(stops.length>=20)$('tripActions').firstChild.disabled=true;
    const explore=node('a','Explore city ↗','tool');explore.href='dashboard.html?place='+encodeURIComponent(plan.destination);
    $('tripActions').append(explore);
    const activeDay=plan.itinerary[index];
    if(activeDay.allowanceBasis==='tier')$('tripActions').append(button('Edit daily allowances',()=>{
      modal('Day '+activeDay.day+' · group allowances');
      const form=node('form');
      const fields=Object.entries({Food:'Meals',Transport:'Local rides',Stay:'Lodging'}).map(([kind,label])=>{
        const input=field(form,label+' for the group (₹)','number',String(activeDay.allowances[kind]??0));
        input.min='0';input.max='10000000';input.required=true;input.step='0.01';
        return [kind,input];
      });
      form.append(node('button','Apply allowances','tool primary'));
      form.onsubmit=e=>{
        e.preventDefault();
        for(const [key,el] of fields)activeDay.allowances[key]=Number(el.value);
        dialog.close();renderItinerary(plan,index);
      };
      content.append(node('p','Allowances are added to any prices entered for individual stops.'),form);
    }));
    if(plan.itinerary.length>1){
      const days=plan.itinerary;
      const moveDay=(to,from=index)=>{
        if(to===from||to<0||to>=days.length||$('regen').disabled)return;
        const last=days.at(-1);
        days.splice(to,0,days.splice(from,1)[0]);
        days.forEach((day,i)=>{
          day.day=i+1;
          day.title='Day '+day.day;
        });
        // Only an implicit final-night allowance moves. Keep explicit bookings intact.
        if(last!==days.at(-1)&&days.at(-1).allowances?.Stay!=null){
          last.allowances??={};
          last.allowances.Stay=days.at(-1).allowances.Stay;
          delete days.at(-1).allowances.Stay;
        }
        const review=days.at(-1).activities.some(a=>a.kind==='Stay');
        renderItinerary(plan,to);
        $('planStatus').textContent='Day '+(from+1)+' moved to day '+(to+1)+'.'+
          (review?' Check accommodation and prices. A stay is now scheduled on your last day.':'');
        $('dayTabsContainer').children[to]?.focus();
      };
      const earlier=button('Move day earlier',()=>moveDay(index-1));
      const later=button('Move day later',()=>moveDay(index+1));
      earlier.disabled=index===0;later.disabled=index===days.length-1;
      $('tripActions').append(earlier,later);
      for(const [i,tab] of [...$('dayTabsContainer').children].entries()){
        tab.draggable=true;
        tab.ondragstart=e=>e.dataTransfer.setData('application/x-yatrika-day',String(i));
        tab.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-yatrika-day'))e.preventDefault();};
        tab.ondrop=e=>{
          e.preventDefault();
          const from=e.dataTransfer.getData('application/x-yatrika-day');
          if(from!==''&&Number.isInteger(+from)&&+from>=0&&+from<days.length)moveDay(i,+from);
        };
      }
    }
    function move(from,to){
      if(from===to||to<0||from<0||from>=stops.length||to>=stops.length)return;
      const slots=stops.map(a=>({time:a.time,end_time:a.end_time}));
      stops.splice(to,0,stops.splice(from,1)[0]);
      stops.forEach((a,j)=>Object.assign(a,slots[j]));
      renderItinerary(plan,index);
      $('itineraryContainer').children[to]?.querySelector('button')?.focus();
    }
    let drag=null;
    [...$('itineraryContainer').children].forEach((card,i)=>{
      const controls=node('div',null,'stop-controls');
      if(selected?.unavailable?.includes(stops[i].post_id))controls.append(node('span','Source unavailable'));
      const up=button('↑',()=>move(i,i-1)),down=button('↓',()=>move(i,i+1));
      up.disabled=i===0;down.disabled=i===stops.length-1;
      for(const [btn,label] of [[up,'earlier'],[down,'later']])btn.setAttribute('aria-label','Move '+stops[i].title+' '+label);
      controls.append(button('Edit',()=>editStop(plan,index,i)),up,down);card.append(controls);
      card.draggable=true;card.ondragstart=()=>{drag=i;};card.ondragover=e=>e.preventDefault();
      card.ondrop=e=>{e.preventDefault();if(drag!=null)move(drag,i);drag=null;};card.ondragend=()=>{drag=null;};
    });
    showWeather(plan,index,prefs);
  }
  $('saveTrip').onclick=async()=>{
    if(!loggedIn())return;
    const btn=$('saveTrip'),plan=currentPlan;btn.disabled=true;
    try{
      const saved=await request('/trips',{tripId:selected?.id,version:selected?.version,plan,preferences:lastRequest});
      if(currentPlan!==plan)return;
      selected={...selected,...saved};
      btn.textContent='Save changes';
      $('planStatus').textContent='Saved to My Trips · '+new Date(saved.updated).toLocaleString();
    }catch(err){$('planStatus').textContent=err.message;}
    finally{btn.disabled=false;}
  };
  $('libraryButton').onclick=()=>library();
  $('collectionsButton').onclick=()=>library(true);
  window.addEventListener('DOMContentLoaded',()=>{
    if(params.get('place'))start(params.get('place'),params.get('stop')||'');
    if(params.has('collections'))library(true);
  });
  return {render,reset(){selected=null;$('planStatus').textContent='';}};
})();
