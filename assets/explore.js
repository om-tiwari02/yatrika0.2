window.cityExplorer=(()=>{
  const $=id=>document.getElementById(id);
  const panel=$('cityExplorer'),base=window.yatrikaApi+'/explore';
  const categories={
    all:['All places'],sights:['Sights','#7b47ce','M3 9 12 3 21 9H3 M6 12v6m6-6v6m6-6v6M3 21h18'],
    food:['Food','#b94c17','M5 3v6q3 4 6 0V3M8 3v18M18 3q-5 5-4 11h4m0-11v18'],
    stay:['Stays','#1764be','M2 5v15m0-4h20v4m0-4v-5q0-2-2-2H11v7M6 10a1.5 1.5 0 1 1 0 .1'],
    transport:['Transit','#08785e','M5 5q7-3 14 0v13H5ZM5 12h14M7 15h1m8 0h1M7 18v3m10-3v3'],
    shops:['Shops','#ba3571','M5 8h14l2 13H3ZM9 10V6a3 3 0 0 1 6 0v4']
  };
  let map,clusters,heat,controller,city,query='',layer='all',points=[],markers=new Map(),news=[],origin,near,checked=0;
  let provider,partial,expiry,centerPin,streets;
  function node(tag,text,cls){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  }
  function button(text,click){
    const el=node('button',text);
    el.type='button';el.onclick=click;return el;
  }
  const clock=time=>new Date(time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  const folded=text=>text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
  function makeMap(){
    if(map)return;
    const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
    map=L.map('cityMap',{scrollWheelZoom:true,dragging:true,touchZoom:true,keyboard:true,zoomAnimation:motion,fadeAnimation:motion,markerZoomAnimation:motion,maxZoom:19,minZoom:2});
    streets=mountStreets(map);
    clusters=L.markerClusterGroup?L.markerClusterGroup({maxClusterRadius:39,disableClusteringAtZoom:17,animate:motion,
      iconCreateFunction:c=>L.divIcon({className:'map-group',iconSize:[38,38],html:'<span class="cluster-body">'+c.getChildCount()+'</span>'})}):L.layerGroup();
    map.addLayer(clusters);
    map.attributionControl.setPosition('bottomleft');
    if(window.ResizeObserver)new ResizeObserver(()=>map.invalidateSize({pan:false})).observe($('cityMap'));
    window.addEventListener('pageshow',()=>map.invalidateSize({pan:false}));
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)map.invalidateSize({pan:false});});
  }
  function status(msg){$('mapStatus').textContent=msg;}
  function active(){
    const q=folded($('mapFilter').value);
    return points.filter(p=>(layer==='all'||layer===p.kind)&&folded(p.name+' '+p.detail).includes(q));
  }
  // Only use recent, explicit, named-venue headlines as supplemental context.
  // A city-level summary is never painted onto every venue.
  function reading(p){
    const key=folded(p.name);
    const title=key.length>=7&&news.find(n=>Date.parse(n.date)>Date.now()-6*3600000&&
      (' '+folded(n.title)+' ').includes(' '+key+' ')&&
      !/\b(no|not|expect\w*|forecast|yesterday|tomorrow|likely|may|plans?|could|will)\b/i.test(n.title)&&
      /\b(overcrowded|heavy crowds|packed with tourists|tourist rush|long queues)\b/i.test(n.title));
    const local=p.crowd?.reportedAt>Date.now()-3600000?p.crowd.community:null;
    let web=p.crowd?.external;
    if(web && Date.now()-web.at>(web.type==='Live reading'?1800000:3600000))web=null;
    if(!web&&title)web={type:'Recent news',score:85,at:Date.parse(title.date),title:title.title};
    const score=local==null?web?.score:web?(local+web.score)/2:local;
    if(score==null)return null;
    const level=score>=70?'Busy':score>=35?'Moderate':'Quiet';
    const sources=[];
    if(local!=null)sources.push(p.crowd.reports+' traveler reports · latest '+clock(p.crowd.reportedAt));
    if(web)sources.push(web.type+' · '+clock(web.at));
    return {score,level,sources:sources.join(' + '),headline:web?.title};
  }
  function drawHeat(){
    if(heat){heat.remove();heat=null;}
    if($('heatToggle').getAttribute('aria-pressed')!=='true')return;
    const locations=[];
    for(const p of active()){
      const r=reading(p);
      if(r)locations.push([p.lat,p.lng,Math.max(.18,r.score/100)]);
    }
    if(locations.length&&L.heatLayer)heat=L.heatLayer(locations,{radius:32,blur:21,maxZoom:10,minOpacity:.17,
      gradient:{.12:'#23cd98',.5:'#ffc35c',.85:'#fa645b'}}).addTo(map);
  }
  function popup(p){
    const card=node('div'),r=reading(p);
    card.append(node('strong',p.name),node('p',p.detail+(p.hours?' · '+p.hours:'')),
      node('p',r?r.level+' · '+r.sources:'No recent crowd reading.'));
    if(r?.headline)card.append(node('p',r.headline));
    const links=node('div',null,'map-links');
    const directions=node('a','Directions ↗');
    directions.href='https://www.google.com/maps/dir/?api=1&destination='+p.lat+','+p.lng;
    directions.target='_blank';directions.rel='noopener noreferrer';
    const trip=node('a','Plan a trip');
    trip.href='planner.html?place='+encodeURIComponent(city.name)+'&stop='+encodeURIComponent(p.name);
    links.append(directions,trip);
    if(p.listing){
      const details=node('a','Business details');
      details.href='businesses.html?listing='+encodeURIComponent(p.listing);
      links.append(details);
    }
    const response=node('p');
    response.setAttribute('role','status');
    const votes=node('div',null,'map-links');
    async function submit(path,payload){
      if(!window.getAuthToken?.()){response.textContent='Log in to contribute or check live readings.';return;}
      response.textContent='Checking…';
      try{
        const result=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({spot:p.id,...payload})});
        const data=await result.json();
        if(!result.ok)throw Error(data.error);
        if(path==='/live'){
          p.crowd=data.crowd;
          response.textContent=data.live?'Latest reading · '+reading(p).level:'No live reading from this venue.';
          drawHeat();
        }else{
          response.textContent=data.published?'Saved. Refresh to see the new estimate.':'Saved. Shown only after three travelers report.';
          for(const btn of votes.children)btn.setAttribute('aria-pressed',String(btn.textContent===payload.level));
        }
      }catch(err){response.textContent=err.message||'Please retry.';}
    }
    if(p.liveAvailable)links.append(button('Check live',()=>submit('/live',{city:query})));
    for(const level of ['Quiet','Moderate','Busy'])votes.append(button(level,()=>submit('/report',{level})));
    card.append(links,node('p','Here now? Share the crowd level.'),votes,response);
    return card;
  }
  function select(p){
    const marker=markers.get(p.id);
    if(!marker)return;
    map.setView([p.lat,p.lng],17,{animate:false});
    marker.openPopup();
    if(innerWidth<821)$('cityMap').scrollIntoView({block:'center'});
  }
  function render(){
    if(!map||!city)return;
    clusters.clearLayers();markers.clear();map.closePopup();
    const entries=$('placeEntries');entries.replaceChildren();
    const shown=active();
    if(origin)shown.sort((a,b)=>map.distance(origin,a)-map.distance(origin,b));
    let measured=0;
    for(const p of shown){
      const [,color,path]=categories[p.kind];
      const icon=L.divIcon({className:'map-point',iconSize:[32,32],html:'<span class="pin-body" style="--pin:'+color+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg></span>'});
      const marker=L.marker([p.lat,p.lng],{title:p.name,icon}).bindPopup(()=>popup(p),{maxWidth:270,minWidth:184});
      markers.set(p.id,marker);
      const row=button('',()=>select(p));
      const r=reading(p);if(r)measured++;
      row.append(node('strong',p.name),node('small',[p.detail,r?.level||'No reading',
        origin?(map.distance(origin,p)/1000).toFixed(1)+' km':''].filter(Boolean).join(' · ')));
      marker.on('popupopen',()=>row.setAttribute('aria-current','true'));
      marker.on('popupclose',()=>row.removeAttribute('aria-current'));
      entries.append(row);
    }
    if(clusters.addLayers)clusters.addLayers([...markers.values()]);
    else for(const marker of markers.values())clusters.addLayer(marker);
    if(!shown.length)entries.append(node('p',partial?'Places unavailable. Try Refresh.':'No places match these filters.'));
    drawHeat();
    status(shown.length+' places · '+measured+' crowd estimates · Checked '+clock(checked)+
      (partial?' · Partial map results.':'')+(provider==='unavailable'?' · Crowd provider unavailable.':'')+
      (!measured?' · No current crowd data for these places.':''));
  }
  for(const [key,[name,color]] of Object.entries(categories)){
    const btn=button(name,()=>{
      layer=key;
      for(const b of $('placeLayers').children)b.setAttribute('aria-pressed',String(b===btn));
      render();
    });
    btn.className='tool';btn.setAttribute('aria-pressed',String(key==='all'));
    if(color){const dot=node('i');dot.style.setProperty('--pin',color);btn.prepend(dot);}
    $('placeLayers').append(btn);
  }
  const filters=Array.from($('placeLayers').children);
  function overview(){
    panel.classList.add('start-map');
    $('exploreName').textContent='Explore India';
    $('placeLayers').replaceChildren(...['Jaipur','Delhi','Mumbai','Manali','Udaipur','Kolkata'].map(name=>{
      const el=button(name,()=>window.loadPlaceAnalytics(name));el.className='tool';return el;
    }));
    map.setView([22.6,79],innerWidth<550?4:5,{animate:false});
    status('Choose a city above or search for any destination.');
  }
  $('mapFilter').oninput=()=>{
    if(!city)return;
    render();
    const term=$('mapFilter').value.trim();
    if(term&&!active().length){
      const search=button('Search for “'+term+'” on the map ↗',()=>window.loadPlaceAnalytics(term));
      $('placeEntries').replaceChildren(search);
    }
  };
  $('mapSearch').onsubmit=async e=>{
    e.preventDefault();
    const text=$('mapFilter').value.trim();
    if(!text)return;
    const matches=active();
    const place=matches.find(p=>folded(p.name)===folded(text));
    const local=await window.citySearch?.ready;
    if($('mapFilter').value.trim()!==text)return;
    if(!place&&(local?.find(text)||!matches.length))window.loadPlaceAnalytics(text);
    else select(place||matches[0]);
  };
  $('heatToggle').onclick=e=>{
    const b=e.currentTarget;b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
    if(map)drawHeat();
  };
  $('mapReset').onclick=()=>{
    if(!city)return;
    origin=null;near?.remove();$('mapNotice').textContent='';
    map.setView([city.lat,city.lng],12);render();
  };
  $('nearbyPlaces').onclick=()=>{
    if(!city)return;
    const current=controller;
    const notice=$('mapNotice');
    const deny=()=>{if(controller===current)notice.textContent='Location unavailable. You can still explore by city.';};
    if(!navigator.geolocation)return deny();
    notice.textContent='Locating you on this device…';
    navigator.geolocation.getCurrentPosition(pos=>{
      if(controller!==current)return;
      const here=[pos.coords.latitude,pos.coords.longitude];
      if(map.distance(here,city)>18000){notice.textContent='You are outside this city. Search a closer city to see nearby places.';return;}
      origin=here;near?.remove();
      near=L.circleMarker(here,{radius:8,color:'#fff',weight:3,fillColor:'#126beb',fillOpacity:1}).addTo(map);
      map.setView(here,14);render();notice.textContent='Sorted by straight-line distance. Recenter to clear your position.';
    },deny,{timeout:8500});
  };
  $('refreshCity').onclick=()=>{streets?.retry();open(query,true);};
  async function open(name,refresh=false,preview=false){
    controller?.abort();clearInterval(expiry);
    panel.hidden=false;panel.classList.remove('is-loading','locating');
    const same=name===query;
    query=name;
    if(!same)news=[];
    if(location.protocol==='file:'){
      const link=node('a','Open the dashboard on the local server ↗','tool');
      link.href='http://localhost:3000/dashboard.html?place='+encodeURIComponent(name);
      $('cityStage').hidden=true;
      $('mapStatus').replaceChildren(link);
      return;
    }
    if(!window.L){
      $('tileStatus').textContent='The map library could not load.';
      $('openStreetLink').href='https://www.openstreetmap.org/search?query='+encodeURIComponent(name||'India');
      $('cityStage').hidden=true;status('Use the full map link or reload this page.');return;
    }
    const task=controller=new AbortController();
    function reset(){
      points=[];city=null;origin=null;near?.remove();heat?.remove();heat=null;
      centerPin?.remove();centerPin=null;
      clusters?.clearLayers();map?.closePopup();markers.clear();
      $('placeEntries').replaceChildren();
      $('mapFilter').value='';layer='all';
      for(const [i,b] of Array.from($('placeLayers').children).entries())b.setAttribute('aria-pressed',String(i===0));
    }
    if(!same||!refresh)reset();
    $('cityStage').hidden=false;
    try{
      makeMap();
      if(!name){controller=null;overview();map.invalidateSize();return;}
      panel.classList.remove('start-map');
      $('placeLayers').replaceChildren(...filters);
      if(!map.getZoom())map.setView([22.6,79],4,{animate:false});
      map.invalidateSize();
    }catch{
      $('cityStage').hidden=true;
      $('tileStatus').textContent='Could not start the map.';
      status('Use the full map link or reload this page.');
      return;
    }
    $('exploreName').textContent=name;
    $('mapNotice').textContent='';
    panel.classList.add('is-loading');
    panel.classList.toggle('locating',!city);
    status('Opening the street map…');
    const url=base+'?city='+encodeURIComponent(name);
    async function get(link){
      const r=await fetch(link,{signal:task.signal});
      const data=await r.json().catch(()=>({error:'Map service unavailable. Open the app using the Node server.'}));
      if(!r.ok||!data.city)throw Error(data.error||'Map lookup unavailable.');
      return data;
    }
    try{
      // Get the center independently of network-only POI and crowd requests.
      const cities=await Promise.race([window.citySearch?.ready,new Promise(done=>setTimeout(done,1200))]);
      const local=cities?.find(name);
      const center=local?{city:local}:await get(url+'&center=1');
      if(controller!==task)return;
      city=center.city;
      panel.classList.remove('locating');
      map.invalidateSize();
      $('exploreName').textContent=[city.name,city.region].filter(Boolean).join(' · ');
      if(!same||!refresh||!map.getZoom()||map.getZoom()<6)map.setView([city.lat,city.lng],12,{animate:false});
      centerPin?.remove();
      centerPin=L.circleMarker([city.lat,city.lng],{radius:7,fillOpacity:1,fillColor:'#242424',color:'#fff',weight:3})
        .bindTooltip(node('span',city.name),{permanent:true,direction:'top',offset:[0,-5]}).addTo(map);
      if(preview){
        const show=button('Show places & insights',()=>window.loadPlaceAnalytics(name));
        show.className='tool';
        status('City preview · Press Enter to load places and crowd estimates.');
        $('placeEntries').append(show);
        return;
      }
      status('Finding attractions, food, stays and transport…');
      const data=await get(url);
      if(controller!==task)return;
      points=data.places;partial=data.partial;provider=data.provider;checked=data.checkedAt;
      if(points.length){centerPin?.remove();centerPin=null;}
      render();
      expiry=setInterval(()=>{if(!document.hidden&&!map._popup&&!$('placeEntries').contains(document.activeElement)){
        const top=$('placeEntries').scrollTop;
        render();
        $('placeEntries').scrollTop=top;
      }},60000);
    }catch(e){
      if(controller!==task)return;
      panel.classList.remove('locating');
      if(!city){
        $('placeEntries').replaceChildren(node('p','Try a city with its state or country.'));
        map.invalidateSize({pan:false});
      }
      status((e.name==='TypeError'?'Could not connect to the map service.':e.message)+' Use Refresh to retry.');
      if(!city&&location.port!=='3000'&&['localhost','127.0.0.1'].includes(location.hostname)){
        const link=node('a','Open dashboard on port 3000','tool');
        link.href=location.protocol+'//'+location.hostname+':3000/dashboard.html?place='+encodeURIComponent(name);
        $('mapNotice').replaceChildren(link);
      }
    }finally{if(controller===task)panel.classList.remove('is-loading');}
  }
  return {open, preview:name=>open(name,false,true), news(name,rows){if(name===query&&name){news=rows||[];if(points.length)render();}}};
})();
