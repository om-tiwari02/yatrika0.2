const inbox=(()=>{
  const el=id=>document.getElementById(id);
  let socket,retry=800,connected=false,timer,typing,serial=0,flushing=false,rows=[],key,buffer=[];
  const emit=data=>{if(connected&&socket.readyState===1)socket.send(JSON.stringify(data));};
  const visible=()=>activeDMPeer&&!document.hidden&&parseFloat(el('chatSidebar').style.right)===0;
  function draw(reset=false){
    const list=el('chatList'),offset=list.scrollTop;
    const stick=reset||list.scrollHeight-offset-list.clientHeight<64;
    const messages=rows.concat(buffer.filter(m=>m.to_username===activeDMPeer&&!rows.some(r=>r.client_id===m.client_id)));
    list.replaceChildren();
    if(!messages.length)list.textContent='No messages yet. Say hello to '+activeDMPeer+'.';
    for(const msg of messages){
      const mine=msg.from_username===currentUser.username;
      const node=document.createElement('div');node.className=mine?'outgoing':'dm-bubble-in';
      node.textContent=msg.text;
      if(msg.post_id){
        const a=document.createElement('a');a.href=buildShareUrl(encodeURIComponent(msg.post_id));a.textContent='View shared post';node.append(a);
      }
      const time=document.createElement('small');
      time.textContent=getRelativeTime(msg.created_at)+(mine?' · '+(!msg.id?'Queued':msg.read_at||msg.read?'Read':msg.delivered_at?'Delivered':'Sent'):'');
      node.append(time);list.append(node);
    }
    list.scrollTop=stick?list.scrollHeight:offset;
  }
  async function refresh(reset=false){
    const id=++serial;
    if(reset){rows=[];draw(true);}
    if(!visible())return;
    try{
      const result=await api('/messages/thread?peer='+encodeURIComponent(activeDMPeer),{signal:AbortSignal.timeout(8000)});
      if(id!==serial)return;
      rows=result;draw(reset);
      dmThreads.forEach(t=>{if(t.peer_username===activeDMPeer)t.unread=false;});renderDMThreads();
    }catch{if(id===serial)el('chatAuthorHeader').textContent=activeDMPeer+' · Reconnecting…';}
  }
  function store(){try{sessionStorage.setItem(key,JSON.stringify(buffer));}catch{}}
  async function flush(){
    if(flushing||!navigator.onLine||!buffer.length)return;
    flushing=true;
    try{
      while(buffer.length){
        const msg=buffer[0];
        try{
          const saved=await api('/messages',{method:'POST',body:JSON.stringify(msg),signal:AbortSignal.timeout(10000)});
          if(activeDMPeer===msg.to_username&&!rows.some(r=>r.id===saved.id))rows.push(saved);
        }catch(err){
          if(![400,403,404].includes(err.status))break;
          showToast(err.message);
          if(msg.to_username===activeDMPeer&&!el('dmInputField').value)el('dmInputField').value=msg.text;
        }
        buffer.shift();store();if(activeDMPeer)draw();
      }
    }finally{flushing=false;}
    loadDMThreads({force:true});
  }
  function send(peer,text,post_id){
    const m={client_id:crypto.randomUUID(),from_username:currentUser.username,to_username:peer,text,post_id,created_at:new Date().toISOString()};
    buffer.push(m);store();if(peer===activeDMPeer)draw(true);flush();return m;
  }
  function sync(){
    if(document.hidden||isGuest)return;
    flush();loadDMThreads({force:true});refresh();
  }
  function connect(){
    clearTimeout(timer);
    if(isGuest||!getAuthToken()||socket?.readyState<2)return;
    const ws=socket=new WebSocket(window.yatrikaApi.replace(/^http/,'ws').replace(/\/api$/,'/live'));
    ws.onopen=()=>ws.send(JSON.stringify({token:getAuthToken()}));
    ws.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.type==='ready'){connected=true;retry=800;sync();}
      if(m.type==='sync')sync();
      if(m.type==='typing'&&m.peer===activeDMPeer){
        el('chatAuthorHeader').textContent=m.peer+' · typing…';clearTimeout(typing);
        typing=setTimeout(()=>el('chatAuthorHeader').textContent=activeDMPeer,2200);
      }
      if(m.type==='nearby'&&m.until>Date.now())window.dispatchEvent(new Event('nearby-alert'));
    };
    ws.onclose=()=>{if(ws!==socket)return;connected=false;timer=setTimeout(connect,retry);retry=Math.min(15000,retry*1.8);};
  }
  document.addEventListener('DOMContentLoaded',async()=>{
    await feedSessionReady;
    const vp=window.visualViewport;
    function size(){
      const bar=el('chatSidebar');bar.style.height=(vp?.height||innerHeight)+'px';bar.style.top=(vp?.offsetTop||0)+'px';
    }
    size();vp?.addEventListener('resize',size);vp?.addEventListener('scroll',size);
    if(isGuest)return;
    key='outbox-'+currentUser.id;
    try{buffer=JSON.parse(sessionStorage.getItem(key)||'[]');}catch{}
    el('dmInputField').addEventListener('input',()=>emit({type:'typing',peer:activeDMPeer}));
    window.addEventListener('offline',()=>socket?.close());
    window.addEventListener('online',()=>{connect();sync();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden){connect();sync();}});
    el('navMessages')?.addEventListener('click',()=>refresh(true));
    setInterval(()=>{if(!connected||buffer.length)sync();},4500);
    setInterval(sync,45000);
    connect();sync();
  });
  function delivered(threads){
    const upto=Math.max(...threads.map(t=>Number(t.last_id)||0));
    api('/messages/delivered',{method:'POST',body:JSON.stringify({upto})}).catch(()=>{});
  }
  return {send,refresh,delivered,emit,online:()=>connected};
})();
