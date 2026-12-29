const {WebSocketServer,WebSocket}=require('ws');

module.exports=function realtime(authenticate,blocked){
  const clients=new Set();
  const send=(ws,event)=>{
    if(ws.readyState===WebSocket.OPEN && ws.user && Date.now()<ws.user.exp)ws.send(JSON.stringify(event));
  };
  function notify(name,event){
    for(const ws of clients)if(ws.user?.username===name)send(ws,event);
  }
  function nearby(user,lat,lon){
    const now=Date.now();
    for(const ws of clients){
      const p=ws.area;
      if(!p||p.until<now||ws.user?.username===user||blocked(user,ws.user?.username))continue;
      const distance=Math.hypot((p.lat-lat)*111,(p.lon-lon)*111*Math.cos(lat*Math.PI/180));
      if(distance<5)send(ws,{type:'nearby',until:now+60000});
    }
  }
  function attach(server){
    const wss=new WebSocketServer({server,path:'/live',maxPayload:4096,perMessageDeflate:false});
    wss.on('connection',ws=>{
      clients.add(ws);ws.alive=true;
      const deadline=setTimeout(()=>{if(!ws.user)ws.terminate()},6000);
      ws.on('error',()=>ws.terminate());
      ws.on('close',()=>{clearTimeout(deadline);clients.delete(ws)});
      ws.on('pong',()=>ws.alive=true);
      ws.on('message',data=>{
        let m;
        try{m=JSON.parse(data.toString())}catch{return ws.close(1008)}
        if(!ws.user){
          ws.user=authenticate(m?.token);
          if(!ws.user)return ws.close(1008);
          return send(ws,{type:'ready'});
        }
        if(Date.now()>=ws.user.exp)return ws.close(1008);
        if(m?.type==='typing'&&typeof m.peer==='string'&&!blocked(ws.user.username,m.peer)&&(!ws.last||Date.now()-ws.last>450)){
          ws.last=Date.now();notify(m.peer,{type:'typing',peer:ws.user.username});
        }
        if(m?.type==='area'){
          ws.area=null;
          if(Number.isFinite(m.lat)&&Math.abs(m.lat)<=90&&Number.isFinite(m.lon)&&Math.abs(m.lon)<=180)
            ws.area={lat:Math.round(m.lat*100)/100,lon:Math.round(m.lon*100)/100,until:Date.now()+90000};
        }
      });
    });
    const timer=setInterval(()=>{
      for(const ws of clients){
        if(ws.area?.until<Date.now())ws.area=null;
        if(!ws.alive||ws.user?.exp<Date.now())ws.terminate();
        else{ws.alive=false;ws.ping();}
      }
    },25000);
    timer.unref();server.once('close',()=>{clearInterval(timer);wss.close()});
  }
  function revoke(username){
    for(const ws of clients)if(ws.user?.username===username){
      ws.user=null;
      ws.area=null;
      ws.close(1008,'Log in again');
    }
  }
  return {notify,attach,nearby,revoke};
};
