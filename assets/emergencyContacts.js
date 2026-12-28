// Only verified recipients are submitted for automatic SMS. Others stay on this device.
function initEmergencyContacts(engine,userId,guest) {
  const el=id=>document.getElementById(id);
  const key='sos-contacts-'+userId;
  const form=el('sosContacts'),status=el('contactsStatus'),fields=el('contactFields');
  let enabled=false;
  let entries=engine.savedContacts();
  const normalize=value=>{
    const raw=value.replace(/[\s()-]/g,'');
    if(!raw)return '';
    if(/^[6-9]\d{9}$/.test(raw))return '+91'+raw;
    return /^\+?[1-9]\d{7,14}$/.test(raw)?'+'+raw.replace(/^\+/,''):null;
  };
  const allowed=entry=>entry.proof && entry.expires>Date.now();
  const inputs=['Primary number','Second number · optional','Third number · optional'].map((caption,i)=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='tel';input.maxLength=24;input.id='emergencyPhone'+(i+1);input.required=!i;
    input.placeholder=i?'Optional':'+91 …';input.className='glass-input';
    input.oninput=()=>{status.textContent='Unsaved changes. SOS uses the last saved numbers.';};
    label.append(caption,input);
    const tools=document.createElement('div');
    tools.id='contactVerify'+i;
    fields.append(label,tools);
    return input;
  });

  function render(){
    el('manageSosContacts').textContent=entries.length?'Emergency contacts · '+entries.length:'Save emergency contacts';
    el('clearContacts').hidden=!entries.length;
    el('smsAvailability').textContent=enabled
      ? 'Automatic SMS requires each contact’s permission and a verification code. Verification lasts 90 days. Others need manual sharing.'
      : 'Automatic SMS unavailable. Open an SMS or WhatsApp draft after an SOS and tap Send.';
    inputs.forEach((input,i)=>{
      const entry=entries[i],box=el('contactVerify'+i);
      box.replaceChildren();
      input.value=entry?.phone||'';
      if(!entry||!enabled)return;
      if(allowed(entry)){
        box.textContent='Automatic SMS enabled';
        return;
      }
      const btn=document.createElement('button');
      btn.className='tool';btn.type='button';btn.textContent='Enable SMS · send code';
      const code=document.createElement('input');
      code.placeholder='Code from your contact';code.inputMode='numeric';code.maxLength=10;
      code.setAttribute('aria-label','Verification code for contact '+(i+1));
      btn.onclick=async()=>{
        if(normalize(input.value)!==entry.phone){status.textContent='Save this number first.';return;}
        if(!code.isConnected&&!confirm('Has this contact agreed to receive SOS alerts? Send a verification SMS to '+entry.phone+'?'))return;
        btn.disabled=true;
        try{
          const result=await api('/sos/contacts',{method:'POST',signal:AbortSignal.timeout(10000),
            body:JSON.stringify({phone:entry.phone,code:code.isConnected?code.value.trim():undefined})});
          if(entries[i]!==entry)return;
          if(result.status==='pending'){
            box.prepend(code);btn.textContent='Confirm code';code.focus();
          }else if(result.proof){
            const updated=entries.slice();updated[i]=result;
            persist(updated);
          }
        }catch(e){status.textContent=e.message||'SMS verification unavailable.';}
        finally{btn.disabled=false;}
      };
      box.append(btn);
    });
  }

  function persist(updated) {
    try {
      if(updated.length)localStorage.setItem(key,JSON.stringify(updated));
      else localStorage.removeItem(key);
      entries=updated;
      render();
      status.textContent=entries.length?'Saved on this device.':'Contacts removed.';
    }catch{status.textContent='Storage unavailable. Changes were not saved.';}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const numbers=[];
    for(const input of inputs){
      const value=normalize(input.value);
      if(!value&&!input.required&&!input.value.trim())continue;
      if(!value||numbers.includes(value)){
        status.textContent=value?'Use a different number for each contact.':'Enter a valid number with country code.';
        input.focus();return;
      }
      numbers.push(value);
    }
    persist(numbers.map(phone=>entries.find(c=>c.phone===phone)||{phone}));
  };
  el('clearContacts').onclick=()=>{if(confirm('Remove all emergency contacts from this device?'))persist([]);};
  const share=el('sosShareLocation');
  share.checked=localStorage.getItem(key+'-location')==='yes';
  share.onchange=()=>localStorage.setItem(key+'-location',share.checked?'yes':'no');
  render();
  return {setSms(value){enabled=value;engine.smsAvailable=value;el('smsAvailability').textContent=enabled?
    'Enable SMS with a contact code after saving. Only verified contacts receive automatic messages.':
    'Automatic SMS unavailable. Tap Send in SMS or WhatsApp after an SOS.';
    if(!inputs.some((input,i)=>input.value!==(entries[i]?.phone||'')))render();},
    focus(){inputs[0].focus();}};
}
