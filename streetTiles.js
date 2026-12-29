// The browser may not be able to load the primary PNG host. Render visible
// OpenFreeMap vector tiles locally into simple SVG images for the same Leaflet view.
const {gzipSync}=require('node:zlib');
const base='https://tiles.openfreemap.org/planet';
const headers={'User-Agent':'YatrikaTravel/1.0 (https://github.com/om-tiwari02/bro-said-he-knows-a-spot-)'};
const day=86400000;
const green=new Set(['grass','wood','forest','park','garden','grassland','scrub','national_park','protected_area','recreation_ground','cemetery','village_green']);
const major=new Set(['motorway','trunk','primary','secondary']);
const escapeText=s=>s.replace(/[\u0000-\u001f&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]||' ');

function draw(layers,z,x,y){
  const factor=2**Math.max(0,z-14);
  const shiftX=x%factor*256,shiftY=y%factor*256;
  const blocks=[],roads=[[],[],[],[],[]],labels=[];
  let vertices=0;
  function each(layer,paint){
    const rows=layers[layer];
    if(!rows)return;
    for(let i=0;i<rows.length&&i<20000&&vertices<180000;i++){
      const feature=rows.feature(i);
      const props=feature.properties;
      const scale=256*factor/feature.extent;
      let shapes;
      function geometry(){
        if(shapes)return shapes;
        shapes=[];
        for(const line of feature.loadGeometry()){
          vertices+=line.length;
          let x1=Infinity,x2=-Infinity,y1=Infinity,y2=-Infinity;
          const pts=[];
          for(const pos of line){
            const a=Math.round((pos.x*scale-shiftX)*10)/10,b=Math.round((pos.y*scale-shiftY)*10)/10;
            x1=Math.min(x1,a);x2=Math.max(x2,a);y1=Math.min(y1,b);y2=Math.max(y2,b);
            pts.push([a,b]);
          }
          if(x2>=-4&&x1<=260&&y2>=-4&&y1<=260)shapes.push(pts);
        }
        return shapes;
      }
      function path(){
        return geometry().map(points=>'M'+points.join(' ')+(feature.type===3?'Z':'')).join('');
      }
      paint(props,props.class,path,geometry);
    }
  }
  function fill(path,color){
    const d=path();
    if(d)blocks.push('<path fill="'+color+'" d="'+d+'"/>');
  }
  function line(d,color,width){
    if(d)blocks.push('<path fill="none" stroke="'+color+'" stroke-width="'+width+'" d="'+d+'"/>');
  }
  for(const name of ['landcover','landuse','park'])each(name,(p,kind,path)=>{
    if(green.has(kind)||name==='park')fill(path,kind==='wood'?'#bad9b9':'#d3e8c8');
    else if(kind==='residential'||kind==='commercial')fill(path,'#eceae7');
    else if(kind==='industrial'||kind==='railway')fill(path,'#e5e2e3');
    else if(kind==='sand'||kind==='beach')fill(path,'#f6ebd4');
  });
  each('water',(p,k,path)=>fill(path,'#a3d8ee'));
  each('waterway',(p,k,path)=>line(path(),'#92cee6',k==='river'?2:1));
  if(z>=15)each('building',(p,k,path)=>fill(path,'#d9d6cf'));
  each('boundary',(p,k,path)=>{if(+p.admin_level<=(z<=5?4:6))line(path(),'#ae9bb9',1);});
  each('transportation',(p,k,path)=>{
    if(k==='rail'||k==='transit'){line(path(),'#a6a6a6',1);return;}
    const tier=k==='motorway'||k==='trunk'?4:major.has(k)?3:k==='tertiary'?2:k==='minor'||k==='service'?1:0;
    if(!tier&&z<14)return;
    const d=path();if(d)roads[tier].push(d);
  });
  for(const [i,rows] of roads.entries()){
    const d=rows.join(''),width=[.8,1.25,1.8,2.8,3.6][i]*(z<10?.55:z>14?1.65:1);
    if(i)line(d,'#d6d0c8',width+.8);
    line(d,i>=3?'#ffcf7f':'white',width);
  }
  each('place',(p,k,path,geometry)=>{
    const pt=geometry()[0]?.[0];
    const name=p['name:en']||p.name;
    if(pt&&name)labels.push({pt,name,rank:+p.rank||12,size:k==='city'||k==='country'?14:11});
  });
  if(z>=13)each('transportation_name',(p,k,path,geometry)=>{
    const name=p['name:en']||p.name;
    const road=geometry()[0];
    if(road&&name)labels.push({pt:road[Math.floor(road.length/2)],name,rank:major.has(k)?14:18,size:10});
  });
  const used=[];
  for(const {name,pt:[a,b],size} of labels.sort((a,b)=>a.rank-b.rank)){
    const text=String(name).slice(0,48),half=text.length*size*.28;
    if(a<half||a>256-half||b<12||b>244||used.some(r=>Math.abs(r.b-b)<18&&Math.abs(r.a-a)<r.half+half+7))continue;
    used.push({a,b,half});
    blocks.push('<text x="'+a+'" y="'+b+'" fill="#374552" stroke="#fff" stroke-width="3" paint-order="stroke" text-anchor="middle" font-family="sans-serif" font-size="'+size+'">'+escapeText(text)+'</text>');
    if(used.length>=14)break;
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" fill-rule="evenodd" stroke-linejoin="round" stroke-linecap="round"><rect width="256" height="256" fill="#f8f6ef"/>'+blocks.join('')+'</svg>';
}

function install(app,{request,createRateLimiter}){
  const cache=new Map(),pending=new Map();
  let memory=0;
  async function cached(key,ttl,fn){
    const value=cache.get(key);
    if(value&&value.expiry>Date.now())return value.data;
    if(value){cache.delete(key);memory-=value.size;}
    if(pending.has(key))return pending.get(key);
    if(pending.size>=64)throw Error('Tile queue busy');
    const task=Promise.resolve().then(fn).then(data=>{
      const size=data.length;
      while(cache.size&&(cache.size>=550||memory+size>32*1024*1024)){
        const id=cache.keys().next().value;
        memory-=cache.get(id).size;cache.delete(id);
      }
      cache.set(key,{data,size,expiry:Date.now()+ttl});memory+=size;return data;
    }).finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  async function load(url){
    const res=await request(url,{headers,redirect:'error',signal:AbortSignal.timeout(6500)});
    if(!res.ok)throw Error('Map data unavailable');
    return res;
  }
  async function tile(z,x,y){
    const source=await cached('source',6*3600000,async()=>{
      const meta=await (await load(base)).json();
      const pattern=meta.tiles?.[0]||'';
      if(!/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w.-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(pattern))throw Error('Unknown tile source');
      return pattern;
    });
    const scale=2**Math.max(0,z-14);
    const url=source.replace('{z}',Math.min(z,14)).replace('{x}',Math.floor(x/scale)).replace('{y}',Math.floor(y/scale));
    const data=await cached(url,day,async()=>{
      const response=await load(url);
      const bytes=new Uint8Array(await response.arrayBuffer());
      if(!bytes.length||bytes.length>6e6)throw Error('Invalid vector tile');
      return bytes;
    });
    const [{VectorTile},{PbfReader}]=await Promise.all([import('@mapbox/vector-tile'),import('pbf')]);
    const svg=draw(new VectorTile(new PbfReader(data)).layers,z,x,y);
    return gzipSync(svg,{level:2});
  }
  app.get('/api/streets/:z/:x/:y.svg',createRateLimiter('streets',360,60000),async(req,res)=>{
    const parts=[req.params.z,req.params.x,req.params.y];
    const [z,x,y]=parts.map(Number);
    if(!parts.every(p=>/^\d{1,6}$/.test(p))||z>17||x>=2**z||y>=2**z)return res.sendStatus(400);
    try{
      const image=await cached([z,x,y].join('/'),day,()=>tile(z,x,y));
      res.set({'Content-Type':'image/svg+xml','Content-Encoding':'gzip','Cache-Control':'public, max-age=86400',
        'Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff'}).send(image);
    }catch{res.set('Cache-Control','no-store').sendStatus(503);}
  });
}
module.exports={install,draw};
