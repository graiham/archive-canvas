// VM's DOM shim + actual Python loopback API, entirely synthetic fixtures.
// This does NOT replace an actual browser/macOS integration test.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vm=require('node:vm'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const script=fs.readFileSync('prototypes/local_dashboard.js','utf8');
class Element {
 constructor(){this.children=[];this.hidden=true;this.disabled=false;this.textContent='';}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items}
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){
 const deadline=Date.now()+4000;
 while(Date.now()<deadline){if(await fn())return;await pause(15);}
 throw Error('Fixture wait timed out');
}
function tab(origin){
 const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 let tick;const requests=[];
 const ctx=vm.createContext({
  location:{hostname:'127.0.0.1',protocol:'http:'},document:{createElement:()=>new Element()},
  window:{addEventListener(){}},AbortController,$,fmt:String,gb:String,sources:[{demo:true}],source:0,
  selected:new Set(),page:0,tabKey:'',hydrate:x=>x,safeSnapshot:x=>x,rebuild(){},render(){},
  setInterval:f=>{tick=f;return 1;},clearInterval:()=>{tick=undefined;},
  fetch:async(p,opts)=>{
   requests.push({path:p,owner:opts.headers?.['X-Archive-Owner']});
   // The browser supplies the same-origin Origin on POST automatically.
   return fetch(origin+p,{...opts,headers:{...opts.headers,Origin:origin}});
  }
 });
 vm.runInContext(script,ctx);
 return {$,ctx,requests,start:()=>$('local-discover').onclick(),stop:()=>$('local-stop').onclick(),
  tick:()=>tick?.(),scan:()=>$('local-device-cards').children[0]?.children[2]};
}
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ac-scoped-loopback-'));
 const disk=path.join(root,'disk');fs.mkdirSync(disk);
 const original=path.join(disk,'fixture.bin');fs.writeFileSync(original,'12345');
 const hold=path.join(root,'hold'),entered=path.join(root,'entered'),cancelled=path.join(root,'cancelled');
 fs.writeFileSync(hold,'1');
 const py=spawn('python3',['-u','-c',`
import sys, time
from pathlib import Path
from local_dashboard import State, make_server
from connect_storage import local_snapshot, ScanCancelled
root=Path(sys.argv[1]); disk=root/'disk'; st=disk.stat()
device={"id":"fixture","name":"Fixture","path":str(disk),"identity":(st.st_dev,st.st_ino),"quota":{"total":100,"used":5,"free":95}}
def scan(p, *, cancel):
    if (root/'hold').exists():
        (root/'entered').touch()
        if cancel.wait(8):
            (root/'cancelled').touch()
            raise ScanCancelled()
        raise RuntimeError("Fixture timeout")
    return local_snapshot(p,cancel=cancel)
with make_server(State(discover=lambda:({"fixture":device},[]),scan=scan)) as server:
    print("http://127.0.0.1:"+str(server.server_port),flush=True)
    server.serve_forever()
`,root],{stdio:['ignore','pipe','inherit']});
 let a,b;
 try{
  const url=await new Promise((resolve,reject)=>{let out='';py.stdout.on('data',buf=>{out+=buf;if(out.includes('\n'))resolve(out.trim());});py.on('error',reject);py.on('exit',code=>reject(Error('Fixture server exited '+code)));});
  a=tab(url);b=tab(url);assert.equal(a.requests.length+b.requests.length,0);
  await a.start();await b.start();
  const oa=a.requests.find(r=>r.path==='/api/devices').owner,ob=b.requests.find(r=>r.path==='/api/devices').owner;
  assert(oa&&ob);assert.notEqual(oa,ob);
  await a.scan().onclick();await until(()=>fs.existsSync(entered));
  a.stop();await until(()=>fs.existsSync(cancelled));assert(a.ctx.sources[0].demo);
  assert.equal(a.$('local-discovery-results').hidden,true);
  fs.unlinkSync(hold);
  await until(async()=>{await b.tick();return b.scan()&&!b.scan().disabled;});
  await b.scan().onclick();await until(async()=>{await b.tick();return !b.ctx.sources[0].demo;});
  assert.equal(b.ctx.sources[0].files[0].sizeBytes,5);
  assert.equal(fs.readFileSync(original,'utf8'),'12345');
  for(const f of [a,b]){
   assert(!f.requests.some(r=>r.path==='/api/scan'||r.path.startsWith('/api/inventory/')));
   assert(f.requests.some(r=>r.path==='/api/scan-jobs'));
  }
  assert(a.requests.some(r=>r.path==='/api/scan-owners/close'&&r.owner===oa));
  assert(b.requests.some(r=>r.path.endsWith('/snapshot')&&r.owner===ob));
  console.log('Actual loopback + VM DOM: separate tab owners, cooperative worker cancellation, independent successful scan and no legacy scan endpoints passed.');
 } finally{
  a?.stop();b?.stop();py.kill();
  await new Promise(resolve=>{if(py.exitCode!==null||py.signalCode!==null)resolve();else py.once('exit',resolve);});
  fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
