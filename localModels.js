// The Python service is optional. Only an explicit local install opts in.
// Use a private, ephemeral loopback port and tie its lifetime to the Node app.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const root=path.join(__dirname,'models');
const python=path.join(root,'venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
function installed(){
  return fs.existsSync(python)&&fs.existsSync(path.join(root,'enabled'));
}
function start(){
  const env={PYTHONUTF8:'1',MODEL_CHILD:'1'};
  for(const key of ['PATH','SystemRoot','WINDIR','TEMP','TMP','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','LANG','LD_LIBRARY_PATH']){
    if(process.env[key])env[key]=process.env[key];
  }
  const child=spawn(python,['-u',path.join(__dirname,'model_service.py')],{
    stdio:['pipe','pipe','inherit'],windowsHide:true,cwd:root,env
  });
  const lines=readline.createInterface({input:child.stdout});
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.stdin.end();reject(Error('Worker startup timed out'));},12000);
    const fail=()=>{clearTimeout(timer);reject(Error('Worker unavailable'));};
    child.once('error',fail);
    child.once('exit',fail);
    lines.on('line',line=>{
      const port=/^YATRIKA_PORT (\d+)$/.exec(line);
      if(port){
        clearTimeout(timer);
        resolve('http://127.0.0.1:'+port[1]);
      }
    });
  });
  child.stdin.on('error',()=>{});
  return {child,ready,stop:()=>child.stdin.end()};
}
module.exports={start,installed};
