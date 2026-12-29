const journeyPicker=(()=>{
  const $=id=>document.getElementById(id);
  const form=$('journeyPicker'),choices=$('fareChoices'),status=$('journeyStatus'),balance=$('fareBalance');
  const money=value=>'₹'+value.toLocaleString('en-IN',{maximumFractionDigits:2});
  const direction=j=>j.direction==='return'?'Round trip':'One way';
  const band=j=>money(j.low)+(j.high!==j.low?' – '+money(j.high):'');
  function text(tag,value){const el=document.createElement(tag);el.textContent=value;return el;}
  let timer,pending,active,quote,choice='',key='',version=0;
  function read(){
    const journey={origin:$('originInput').value.trim(),mode:$('travelMode').value,direction:$('journeyDirection').value,
      limit:$('journeyLimit').value?Number($('journeyLimit').value):null,
      custom:$('knownFare').value?Number($('knownFare').value):null};
    return {journey,destination:$('destInput').value.trim(),travelers:Number($('travelerCount').value),budget:Number($('budgetAmount').value)||null};
  }
  function routeLink(link,j,destination){
    const rail=j.mode==='train';
    const params=new URLSearchParams({api:'1',origin:j.origin,destination,travelmode:j.mode==='car'?'driving':'transit'});
    link.textContent=rail?'Check rail fares & seats ↗':j.mode==='flight'?'Check flights ↗':j.mode==='car'?'View driving route ↗':'Check transit routes ↗';
    link.href=rail?'https://www.irctc.co.in/nget/train-search':j.mode==='flight'?'https://www.google.com/travel/flights?q='+encodeURIComponent(j.origin+' to '+destination):'https://www.google.com/maps/dir/?'+params;
  }
  function affordable(row){
    const {journey,budget}=read();
    return row.total<=Math.min(journey.limit||Infinity,budget||Infinity);
  }
  function pick(row){
    choice=row.id;
    const {budget}=read();
    const left=budget!=null?' · '+money(budget-row.total)+' left for your stay and local expenses':'';
    balance.textContent='Group travel estimate '+money(row.total)+left;
  }
  function render(data){
    choices.replaceChildren();balance.textContent='';
    const {travelers,journey,budget}=read();
    const canPick=data.options.filter(affordable);
    const cap=Math.min(journey.limit||Infinity,budget||Infinity);
    status.textContent=data.reason||[direction(data),travelers+(travelers===1?' traveler':' travelers'),
      data.km?'Approx. '+data.km+' km each way':'Entered fare',cap!==Infinity?'Group limit '+money(cap):''].filter(Boolean).join(' · ');
    const selected=canPick.find(r=>r.id===choice)||canPick.find(r=>r.fit==='within')||canPick[0];
    choice='';
    for(const row of data.options){
      const card=document.createElement('label');
      const control=document.createElement('input');control.type='radio';control.name='intercityFare';control.value=row.id;
      const eligible=affordable(row);
      control.checked=row===selected;control.disabled=!eligible;
      control.onchange=()=>pick(row);
      const label=!eligible?'Over budget':row.fit==='close'?'Upper estimate exceeds limit':row.fit==='within'?'Within budget':'Group total';
      card.append(control,text('strong',row.name),text('span',band(row)),text('small',label));
      choices.append(card);
    }
    if(selected)pick(selected);
    else if(data.options.length)balance.textContent='No estimate fits this limit. Try a different mode, increase the budget or enter a confirmed fare.';
    $('fareDisclaimer').textContent=data.custom?'Calculated using your one-way fare.':data.km?
      'Planning ranges use approximate city-to-city distances. The midpoint goes into your budget. '+
      (data.mode==='car'?'Assumes four people per car. Tolls and parking are extra.':'Check operators for services, seats and actual fares.'):'';
  }
  async function compare(){
    clearTimeout(timer);
    const payload=read();
    if(!payload.journey.origin||!payload.destination)return;
    const signature=JSON.stringify(payload);
    if(pending&&active===signature)return pending;
    active=signature;
    const ticket=++version;
    status.textContent='Comparing transport options…';
    pending=(async()=>{
      try{
        const response=await fetch(window.yatrikaApi+'/journey',{method:'POST',headers:{'Content-Type':'application/json'},
          body:signature,signal:AbortSignal.timeout(12000)});
        const data=await response.json();
        if(!response.ok)throw Error(data.error||'Please check your route.');
        if(ticket!==version||signature!==JSON.stringify(read()))return;
        quote=data;key=signature;render(data);
      }catch(e){
        if(ticket===version){key='';quote=null;choices.replaceChildren();balance.textContent='';
          status.textContent=e.name==='Error'?e.message:'Unable to compare fares. Try again.';}
      }finally{if(ticket===version)pending=null;}
    })();
    return pending;
  }
  function changed(event){
    clearTimeout(timer);version++;pending=null;quote=null;key='';
    const source=event?.target?.id;
    if(source==='originInput'){
      if(!$('originInput').value.trim())$('travelMode').value='local';
      else if($('travelMode').value==='local')$('travelMode').value='train';
    }
    if(source==='travelMode'&&$('travelMode').value==='local')$('originInput').value='';
    $('originInput').required=$('travelMode').value!=='local';
    $('originInput').setCustomValidity('');
    if(['originInput','destInput','travelMode'].includes(source)){
      choice='';$('knownFare').value='';
    }
    const {journey,destination}=read();
    form.hidden=!journey.origin;
    choices.replaceChildren();balance.textContent='';$('fareDisclaimer').textContent='';
    $('fareUnit').textContent=journey.mode==='car'?'One-way cost for all cars (₹)':'Known one-way fare per person (₹)';
    $('knownFare').placeholder=journey.mode==='flight'?'Enter airline fare':'Optional fare override';
    $('checkRoute').hidden=!destination;
    routeLink($('checkRoute'),journey,destination);
    status.textContent=destination?'Updating travel costs…':'Enter your destination to compare travel costs.';
    if(!form.hidden&&destination)timer=setTimeout(compare,650);
  }
  for(const id of ['originInput','destInput','journeyDirection','travelMode','journeyLimit','knownFare','travelerCount','budgetAmount']){
    const input=$(id);
    input.addEventListener(input.tagName==='SELECT'?'change':'input',changed);
  }
  $('groupSizeSelect').addEventListener('change',()=>queueMicrotask(changed));
  $('refreshFares').onclick=compare;
  $('travelMode').addEventListener('change',()=>{if(!$('originInput').value.trim())$('originInput').focus();});
  async function selected(){
    const input=read();
    if(!input.journey.origin){
      if(input.journey.mode==='local')return null;
      $('originInput').setCustomValidity('Enter a starting city to estimate this journey.');
      $('originInput').reportValidity();
      return false;
    }
    if(!$('journeyLimit').reportValidity()||!$('knownFare').reportValidity())return false;
    const signature=JSON.stringify(input);
    if(key!==signature){
      if($('generateBtn').disabled)return false;
      $('generateBtn').disabled=true;
      try{await compare();}finally{$('generateBtn').disabled=false;}
    }
    const row=quote?.options.find(r=>r.id===choice);
    if(!row||!affordable(row)||key!==signature||signature!==JSON.stringify(read())){
      form.scrollIntoView({block:'center'});return false;
    }
    return {...input.journey,id:row.id};
  }
  function restore(j){
    $('originInput').value=j?.origin||'';$('travelMode').value=j?.mode||'local';
    $('journeyDirection').value=j?.direction||'return';$('journeyLimit').value=j?.limit??'';
    $('knownFare').value=j?.custom??'';choice=j?.id||'';
    changed();
  }
  function describe(plan){
    const j=plan.getting_there;
    return [j.origin+' → '+plan.destination,j.name,direction(j),band(j)+' for the group',j.custom?'Entered fare':'Estimated fares. Confirm services and prices before booking.'].join(' · ');
  }
  function summary(plan,budget){
    const j=plan.getting_there,box=$('selectedJourney');
    box.hidden=!j;box.replaceChildren();
    if(!j)return;
    const link=document.createElement('a');link.target='_blank';link.rel='noopener noreferrer';
    routeLink(link,j,plan.destination);
    const subtotal=Math.round((plan.total-j.total)*100)/100;
    const total=budget&&subtotal+j.high>budget?' · Upper estimate exceeds group budget':'';
    box.append(text('p','Local costs '+money(subtotal)+' + travel '+money(j.total)+total),link);
  }
  return {selected,restore,describe,summary};
})();
