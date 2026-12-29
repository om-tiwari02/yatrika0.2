// Keep the Leaflet instance, search state and overlays when a tile host fails.
function mountStreets(map){
  const status=document.getElementById('tileStatus');
  const button=document.getElementById('switchStreets');
  const link=document.getElementById('openStreetLink');
  const copyright='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';
  let layer,timer,alternate=false,failed=false;
  function mount(backup,automatic=false){
    clearTimeout(timer);
    failed=false;
    alternate=backup;
    layer?.remove();
    button.hidden=false;
    const label=backup?'Use standard map':'Switch map';
    button.textContent=label;
    status.textContent=automatic?'Switching street maps…':'Loading streets…';
    const url=backup?window.yatrikaApi+'/streets/{z}/{x}/{y}.svg':'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const next=L.tileLayer(url,{
      maxZoom:19,maxNativeZoom:backup?17:19,
      attribution:backup?'<a href="https://openfreemap.org/">OpenFreeMap</a> © <a href="https://openmaptiles.org/">OpenMapTiles</a>':''
    });
    layer=next;
    let errors=0,loaded=0,canSwitch=!automatic;
    function recover(){
      if(layer!==next||failed)return;
      clearTimeout(timer);
      if(canSwitch)mount(!backup,true);
      else{
        failed=true;
        status.textContent='Street images unavailable. Retry or use the place list.';
        button.textContent='Retry map';
      }
    }
    next.on('loading',()=>{
      if(layer!==next)return;
      errors=loaded=0;
      clearTimeout(timer);
      timer=setTimeout(()=>{if(!loaded)recover();},backup?14000:5500);
    });
    next.on('tileload',e=>{
      if(layer!==next||!e.tile.naturalWidth)return;
      loaded++;
      clearTimeout(timer);
      if(!failed)status.textContent=backup?'Alternate street map active':'';
    });
    next.on('tileerror',()=>{
      if(layer===next&&++errors===2)queueMicrotask(recover);
    });
    next.on('load',()=>{
      if(layer!==next)return;
      if(!loaded&&errors)queueMicrotask(recover);
      else if(!errors&&loaded){
        canSwitch=true;
        failed=false;
        button.textContent=label;
        status.textContent=backup?'Alternate street map active':'';
      }
    });
    next.addTo(map);
  }
  map.on('moveend',()=>{
    const center=map.getCenter();
    link.href='https://www.openstreetmap.org/#map='+map.getZoom()+'/'+center.lat.toFixed(5)+'/'+center.lng.toFixed(5);
  });
  button.onclick=()=>mount(!alternate);
  map.attributionControl.addAttribution(copyright);
  mount(new URLSearchParams(location.search).get('map')==='alternate');
  return {retry(){if(failed)mount(false);}};
}
