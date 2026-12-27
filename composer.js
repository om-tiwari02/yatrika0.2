const composer = (() => {
  const el=id=>document.getElementById(id);
  const value=key=>el('post'+key).value.trim();
  const button=(label,fn)=>{
    const b=document.createElement('button');
    b.type='button'; b.className='tool'; b.textContent=label; b.onclick=fn; return b;
  };
  const limits='8 items · 20 MB per photo · 15 MB per video and combined upload';
  let items=[], index=0, revision=0, draftKey, form, timer, model={}, gps, busy=false, submissionId;
  function newId(){return crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');}
  const dismissed=new Set();
  function fail(message) {
    el('mediaErrorMsg').textContent=message;
    el('mediaErrorMsg').classList.toggle('hidden',!message);
  }
  async function encode(item) {
    if(item.file.type.startsWith('video/')) {
      const header=new Uint8Array(await item.file.slice(0,12).arrayBuffer());
      if(item.file.type==='video/mp4' ? String.fromCharCode(...header.slice(4,8))!=='ftyp' :
        ![26,69,223,163].every((v,i)=>header[i]===v)) throw Error('Clip could not be read.');
      return readFileAsDataUrl(item.file);
    }
    const bitmap=await createImageBitmap(item.file,{imageOrientation:'from-image'});
    try {
      const {angle,ratio}=item;
      const w=angle%180?bitmap.height:bitmap.width, h=angle%180?bitmap.width:bitmap.height;
      const width=ratio?Math.min(w,h*ratio):w, height=ratio?Math.min(h,w/ratio):h;
      const scale=Math.min(1600/Math.max(width,height),1);
      const canvas=document.createElement('canvas');
      canvas.width=Math.round(width*scale); canvas.height=Math.round(height*scale);
      const ctx=canvas.getContext('2d');
      ctx.translate(canvas.width/2,canvas.height/2); ctx.rotate(angle*Math.PI/180);
      ctx.scale(scale,scale); ctx.drawImage(bitmap,-bitmap.width/2,-bitmap.height/2);
      const result=canvas.toDataURL('image/webp',0.84);
      return result.startsWith('data:image/webp')?result:canvas.toDataURL('image/jpeg',0.86);
    } finally { bitmap.close(); }
  }
  function show() {
    const src=items[index]?.src;
    const size=items.reduce((n,i)=>n+i.src.length*0.75,0)/1048576;
    base64MediaList=size<=15 ? items.map(i=>i.src) : [];
    fail(size>15?'Over 15 MB. Remove an item or choose a shorter clip.':'');
    const video=!!src&&isVideoSource(src);
    el('mediaPreview').classList.toggle('hidden',!src||video);
    el('filterPreviewImg').parentElement.hidden=true;
    el('clipPreview').hidden=!video;
    el('clipPreview').removeAttribute('src');
    if(video) el('clipPreview').src=src;
    else if(src) el('mediaPreview').src=src;
    el('photoTools').hidden=!src||video;
    el('mediaSize').textContent=items.length?items.length+' selected · '+(size<1?Math.ceil(size*1024)+' KB':size.toFixed(2)+' MB')+' ready · '+limits:limits;
    el('thumbs').replaceChildren(...items.map((item,i)=>{
      const b=button('Clip '+(i+1),()=>{index=i;show();});
      if(!isVideoSource(item.src)){
        const img=new Image(); img.src=item.src; img.alt='Photo '+(i+1); b.replaceChildren(img);
      }
      b.setAttribute('aria-pressed',String(index===i));return b;
    }));
    if(src) el('thumbs').append(button('Remove',()=>{
      items.splice(index,1);index=0;show();suggest();
    }));
  }
  async function convert(fn) {
    const id=++revision;
    busy=true;el('wizardNextBtn').disabled=true;fail('');
    el('mediaSize').textContent='Preparing media…';
    try { await fn(id); }
    catch(e) {
      if(id===revision){show();fail(e.name==='Error'?e.message:'Photo could not be read. Export as JPG and try again.');}
    } finally {
      if(id===revision){busy=false;el('wizardNextBtn').disabled=false;}
    }
  }
  function pick(files) {
    if(!files.length||busy)return;
    el('postMediaFile').value='';
    return convert(async id=>{
      if(files.length+items.length>8)throw Error('Choose up to 8 items.');
      const added=[];
      for(const file of files){
        if(!['image/jpeg','image/png','image/webp','video/mp4','video/webm'].includes(file.type))
          throw Error('Use JPG, PNG, WebP, MP4 or WebM. Convert HEIC to JPG first.');
        if(file.size>(file.type.startsWith('video/')?15:20)*1048576)throw Error(limits);
        const item={file,ratio:0,angle:0};
        item.src=await encode(item);
        if(id!==revision)return;
        added.push(item);
      }
      el('postMediaUrl').value='';
      index=items.length;items.push(...added);show();suggest();
    });
  }
  function adjust(ratio){
    if(busy||!items[index])return;
    const item={...items[index]};
    if(ratio===-1)item.angle=(item.angle+90)%360; else item.ratio=ratio;
    const i=index;
    return convert(async id=>{
      item.src=await encode(item);
      if(id===revision){items[i]=item;show();}
    });
  }
  function unlink(){
    ++revision;busy=false;el('wizardNextBtn').disabled=false;items=[];index=0;gps=null;model={};show();
  }
  function save(){
    try {
      const entries=[...form.querySelectorAll('input[id]:not([type=file]),textarea[id],select[id]')].map(n=>[n.id,n.value]);
      localStorage.setItem(draftKey,JSON.stringify(Object.fromEntries(entries)));
    }catch{el('draftNote').textContent='Draft storage unavailable.';}
  }
  function chips(){
    const box=el('ideas');box.replaceChildren();
    for(const [key,text] of Object.entries({...model,...Object.fromEntries(Object.entries(extractEntities(value('Description'))).filter(([,v])=>v)),PhotoGPS:gps})){
      const field=el('post'+(key==='PhotoGPS'?'Location':key));
      if(!field||!text||field.value||dismissed.has(key+text))continue;
      const row=document.createElement('div'); row.className='tools';
      const input=document.createElement('input');input.value=text;input.className='glass-input';input.setAttribute('aria-label',key+' suggestion');
      row.append(key.replace(/([a-z])([A-Z])/g,'$1 $2'),input,button('Add',()=>{
        field.value=input.value.slice(0,field.maxLength>0?field.maxLength:160);
        save();chips();
      }),button('Dismiss',()=>{dismissed.add(key+text);chips();}));
      box.append(row);
    }
  }
  let suggestionId=0,warmed=false;
  function suggest(){
    const id=++suggestionId;
    const file=items[0]?.file;
    gps=null;model={};chips();
    if(file&&window.exifr)exifr.gps(file).then(p=>{
      if(id===suggestionId&&Number.isFinite(p?.latitude)&&Number.isFinite(p?.longitude)){
        gps=p.latitude.toFixed(5)+', '+p.longitude.toFixed(5);chips();
      }
    }).catch(()=>{});
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(!window.modelEnabled)return;
      el('suggestStatus').textContent='Looking for tags and places. You can continue now.';
      const photo=items[0]?.src;
      try{
        const result=await api('/suggest',{method:'POST',signal:AbortSignal.timeout(80000),body:JSON.stringify({
          caption:value('Description'),photo:photo?.startsWith('data:image')?photo:null
        })});
        if(id===suggestionId){model=result;chips();el('suggestStatus').textContent='';}
      }catch{if(id===suggestionId)el('suggestStatus').textContent='Using text suggestions only.';}
    },650);
  }
  function pin(lat,lon,name=''){
    lat=Number(lat);lon=Number(lon);
    if(!Number.isFinite(lat+lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
    el('postLocation').value=(name?name.slice(0,160)+' — ':'')+lat.toFixed(5)+', '+lon.toFixed(5);
    save();
    const map=el('pinMap');map.replaceChildren();
    if(Math.abs(lat)>85)return;
    const n=2**13, x=Math.floor((lon+180)/360*n),y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
    const img=new Image();img.alt='Tap the map to move the pin';img.width=256;img.height=256;
    img.src='https://tile.openstreetmap.org/13/'+x+'/'+y+'.png';
    img.onclick=e=>{
      const u=x+e.offsetX/img.clientWidth,v=y+e.offsetY/img.clientHeight;
      pin(Math.atan(Math.sinh(Math.PI*(1-2*v/n)))*180/Math.PI,u/n*360-180,name);
    };
    const marker=document.createElement('i');
    marker.style.left=((lon+180)/360*n-x)*100+'%';
    marker.style.top=((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n-y)*100+'%';
    map.append(img,marker);
  }
  async function search(){
    const q=value('Location'),box=el('places');if(!q)return;
    const coords=q.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if(coords)return pin(coords[1],coords[2],q.split(' — ')[1]?q.split(' — ')[0]:'');
    el('searchPin').disabled=true;box.textContent='Searching…';
    try{
      const response=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4&q='+encodeURIComponent(q),{signal:AbortSignal.timeout(5000)});
      const results=await response.json();if(!results.length)throw Error();
      box.replaceChildren(...results.map(p=>button(p.display_name,()=>{pin(p.lat,p.lon,p.display_name);box.replaceChildren();})));
    }catch{box.textContent='No map result. You can still use a typed place.';}
    finally{setTimeout(()=>el('searchPin').disabled=false,1100);}
  }
  async function warm(){
    if(warmed||!getAuthToken())return;
    try{
      const info=await api('/capabilities');
      if(!info.models)return;
      window.modelEnabled=true;warmed=true;
      await api('/models/warm',{method:'POST',body:'{}'});
    }catch{warmed=false;}
  }
  function init(){
    form=el('createPostForm');draftKey='spot-draft-'+currentUser.id;
    api('/capabilities').then(c=>{window.modelEnabled=c.models;window.whisperEnabled=c.voice;}).catch(()=>{});
    const caption=el('postDescription').parentElement;
    caption.append(button('Dictate caption',dictate));
    el('step1').append(...el('step2').children);
    el('step2').append(caption);
    const loc=el('step3');el('step4').id='step3';loc.id='step4';
    el('step1').firstElementChild.insertAdjacentHTML('afterend',
      '<video id="clipPreview" controls playsinline hidden></video><p id="mediaSize"></p><div id="thumbs" class="tools"></div><div id="photoTools" hidden></div><input type="file" id="cameraFile" accept="image/*" capture="environment" hidden>');
    el('cameraFile').onchange=e=>pick([...e.target.files]);
    el('mediaSize').after(button('Use camera',()=>el('cameraFile').click()));
    el('photoTools').append(...['Original','4∶5','1∶1','Rotate'].map((name,i)=>button(name,()=>adjust([0,0.8,1,-1][i]))));
    show();
    caption.insertAdjacentHTML('beforeend','<output id="chars"></output><p id="draftNote">Text saved on this device. Reselect files after refreshing.</p><p id="suggestStatus" role="status"></p><div id="ideas"></div><label>Tags<input id="postTags" maxlength="300" class="glass-input"></label><label>Category<input id="postCategory" maxlength="80" class="glass-input"></label>');
    el('postHotelName').insertAdjacentHTML('afterend','<input id="postHotelPrice" maxlength="120" class="glass-input" placeholder="Stay price (₹)" aria-label="Stay price in rupees">');
    loc.insertAdjacentHTML('beforeend','<button class="tool" type="button" id="searchPin">Search or pin coordinates</button><div id="places"></div><div id="pinMap"></div><small>Enter a place or latitude, longitude. Tap the map to move the pin. © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a></small>');
    el('searchPin').onclick=search;
    loc.insertAdjacentHTML('afterend','<section id="step5" class="wizard-step hidden"><div id="postReview"></div><progress id="uploadProgress" max="100" value="0" hidden></progress><button id="abortPost" type="button" hidden class="tool">Cancel upload</button><p role="status" id="uploadResult"></p></section>');
    try{
      const saved=JSON.parse(localStorage.getItem(draftKey)||'{}');
      for(const [key,v] of Object.entries(saved))if(form.contains(el(key))&&key.startsWith('post')&&el(key).type!=='file')el(key).value=v;
    }catch{}
    form.addEventListener('input',e=>{
      if(e.target.id==='postDescription'){count();suggest();}
      if(e.target.id==='postLocation')el('pinMap').replaceChildren();
      save();
    });
    el('shareMap').onclick=()=>{
      const post=allPosts.find(p=>String(p.id)===String(activeSharePostId));
      if(post?.location)window.open('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(post.location),'_blank','noopener');
    };
    if(el('postMediaUrl').value)queueMicrotask(()=>el('postMediaUrl').dispatchEvent(new Event('input')));
  }
  async function dictate(){
    const input=el('postDescription');
    const append=text=>{input.value=(input.value+' '+text).trim().slice(0,5000);input.dispatchEvent(new Event('input',{bubbles:true}));};
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(window.whisperEnabled&&window.MediaRecorder&&confirm('Send a 5-second microphone clip to Groq for transcription?')){
      let stream;
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:true});
        const rec=new MediaRecorder(stream);
        const clip=await new Promise((resolve,reject)=>{
          rec.ondataavailable=e=>resolve(e.data);rec.onerror=reject;rec.start();setTimeout(()=>{if(rec.state==='recording')rec.stop();},5000);
        });
        stream.getTracks().forEach(t=>t.stop());
        const audio=await readFileAsDataUrl(clip);
        const result=await api('/voice',{method:'POST',body:JSON.stringify({audio}),signal:AbortSignal.timeout(9000)});
        if(result.text)return append(result.text);
      }catch{showToast('Transcription unavailable. Try browser speech or type instead.');}
      finally{stream?.getTracks().forEach(t=>t.stop());}
    }
    if(!Speech)return showToast('Speech input unavailable. Please type instead.');
    const rec=new Speech();rec.lang=navigator.language.startsWith('hi')?'hi-IN':'en-IN';
    rec.onresult=e=>append(e.results[0][0].transcript);rec.onerror=()=>showToast('Speech input unavailable. Please type instead.');rec.start();
  }
  function count(){el('chars').textContent=value('Description').length+' / 5000';}
  function step(n){
    el('step1').parentElement.scrollTop=0;
    if(n===2){count();chips();}
    if(n===5){
      const review=el('postReview');
      review.innerHTML=base64MediaList.map(src=>mediaMarkup(src,activeFilterCss)).join('');
      for(const key of ['Location','Description','Category','Tags','HotelName','HotelPrice','TransportType','TransportPrice','RouteDesc','FoodPlace','FoodPrice','MustVisitName']){
        if(!value(key))continue;
        const p=document.createElement('p');p.textContent=value(key);review.append(p);
      }
    }
    return n+' / 5 · '+['Media','Caption','Travel details','Location','Review'][n-1];
  }
  function publish(payload){
    return new Promise((resolve,reject)=>{
      payload.client_id=submissionId ||= newId();
      const xhr=new XMLHttpRequest(),bar=el('uploadProgress'),cancel=el('abortPost'),note=el('uploadResult');
      xhr.open('POST',window.yatrikaApi+'/posts');xhr.timeout=90000;
      xhr.setRequestHeader('Authorization','Bearer '+getAuthToken());xhr.setRequestHeader('Content-Type','application/json');
      xhr.responseType='json';bar.hidden=cancel.hidden=false;bar.value=0;note.textContent='Uploading…';
      el('wizardPrevBtn').disabled=true;
      el('wizardCancelBtn').disabled=el('closeCreateModal').disabled=true;
      cancel.onclick=()=>xhr.abort();
      xhr.upload.onprogress=e=>{if(e.lengthComputable)bar.value=Math.round(e.loaded/e.total*100);};
      xhr.onloadend=()=>{
        el('wizardCancelBtn').disabled=el('closeCreateModal').disabled=false;
        bar.hidden=cancel.hidden=true;el('wizardPrevBtn').disabled=false;
        if(xhr.status>=200&&xhr.status<300&&xhr.response?.id){note.textContent='';resolve(xhr.response);}
        else{note.textContent=xhr.response?.error||'Upload stopped. Your draft is here. Press Share Spot to retry.';reject(Error(note.textContent));}
      };
      xhr.send(JSON.stringify(payload));
    });
  }
  function story(s,next){
    if(next?.media)new Image().src=next.media;
    const box=el('storyTools');box.replaceChildren();
    if(String(s.user_id)!==String(currentUser.id))return;
    box.append(button('Viewers',async()=>{
      storyIsPaused=true;
      try{
        const views=await api('/stories/'+s.id+'/viewers');
        alert(views.map(v=>v.username).join(', ')||'No viewers yet.');
      }catch{showToast('Viewer list unavailable.');}finally{storyIsPaused=false;}
    }),button('Delete',async()=>{
      if(!confirm('Delete this story?'))return;
      try{await api('/stories/'+s.id,{method:'DELETE'});closeStoryViewer();stories=stories.filter(i=>i.id!==s.id);renderStoriesTray();}
      catch{showToast('Could not delete this story.');}
    }));
  }
  function clear(){
    submissionId=null;unlink();++suggestionId;clearTimeout(timer);el('suggestStatus').textContent='';dismissed.clear();el('postReview').replaceChildren();
    el('pinMap').replaceChildren();el('places').replaceChildren();
    try{localStorage.removeItem(draftKey);}catch{}
  }
  return {init,warm,step,pick,publish,clear,unlink,pin,story,storyPhoto:file=>encode({file,ratio:9/16,angle:0}),fields:()=>({hotel_price:value('HotelPrice'),tags:value('Tags'),category:value('Category')})};
})();
