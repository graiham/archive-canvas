// Deterministic browser-adapter lifecycle tests. All requests and devices
// are synthetic; the mock transport deliberately ignores AbortSignal.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const Plan=require('./prototypes/real_archive_plan.js');
const script=fs.readFileSync('prototypes/local_dashboard.js','utf8');
const html=fs.readFileSync('prototypes/cloud_inventory.html','utf8');
assert.match(html,/<button id="local-stop" hidden>Stop discovery<\/button>/);
assert.match(html,/<div id="local-discovery-results" hidden>/);
const flush=()=>new Promise(r=>setImmediate(r));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject};};
const response=data=>({ok:true,json:async()=>data});
class Element{
 constructor(){this.children=[];this.hidden=true;this.disabled=false;this.textContent='';}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items}
}
function fixture({priorSources=[{demo:true}],initialStatus='ready'}={}){
 const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const timers=new Map(),events={},requests=[],waits=[],calls={rebuild:0,render:0};
 let seq=0,tokenCount=0,deviceStatus=initialStatus,present=true;
 const entry={id:'video1',deviceId:'disk',deviceName:'Fixture drive',name:'fixture.csv',modified:'2026-01-01T00:00:00Z'};
 const snapshot=()=>({localDeviceId:'disk',remote:'Fixture drive',provider:'Local folder / drive',quota:{free:1e6},files:[{path:'fixture.mov',sizeBytes:42}]});
 function data(path){
  if(path==='/api/session')return {token:'session-'+(++tokenCount)};
  if(path==='/api/devices')return {devices:[{id:'disk',name:'Fixture drive',status:present?deviceStatus:'offline',quota:{used:1e6,total:2e6}}],icloudInventories:present?[entry]:[],releaseAudits:[],clouds:[]};
  if(path==='/api/scan'){deviceStatus='complete';return {status:'scanning'};}
  if(path==='/api/inventory/disk')return snapshot();
  if(path==='/api/icloud-inventory/video1')return {...entry,csv:'fixture.mov'};
  throw Error(path);
 }
 const ctx=vm.createContext({
  location:{hostname:'127.0.0.1',protocol:'http:'},document:{createElement:()=>new Element()},window:{addEventListener:(k,f)=>events[k]=f},AbortController,$,fmt:String,gb:String,sources:priorSources,source:0,selected:new Set(),page:0,tabKey:'',
  hydrate:x=>x,safeSnapshot:x=>x,fromIcloud:(csv,name)=>({provider:'iCloud Photos',files:[{path:csv,sizeBytes:42}],quota:null}),
  rebuild:()=>calls.rebuild++,render:()=>calls.render++,
  setInterval:f=>{const id=++seq;timers.set(id,f);return id;},clearInterval:id=>timers.delete(id),
  fetch:async(path,options)=>{
   requests.push({path,...options});
   const w=waits.find(w=>w.path===path&&!w.used);
   if(w){w.used=true;if(w.phase==='json')return{ok:true,json:()=>w.promise};return w.promise;}
   return response(data(path));
  }
 });
 vm.runInContext(script,ctx);
 return {$,ctx,timers,events,requests,calls,data,entry,snapshot,paths:()=>requests.map(r=>r.path),
  delay:(path,phase='fetch')=>{const w={...deferred(),path,phase,used:false};waits.push(w);return w;},
  start:()=>$('local-discover').onclick(),stop:()=>$('local-stop').onclick(),
  tick:()=>[...timers.values()][0]?.(),
  scan:()=>$('local-device-cards').children[0].children[2],
  icloud:()=>$('local-icloud-cards').children[0].children[3],
  disconnected:()=>{present=false;},
 };
}
function assertStopped(f){
 assert.equal(f.timers.size,0);assert.equal(f.$('local-discover').hidden,false);assert.equal(f.$('local-stop').hidden,true);
 assert.equal(f.$('local-discovery-results').hidden,true);
 for(const id of ['local-device-cards','local-cloud-cards','local-icloud-cards','local-release-cards'])assert.equal(f.$(id).children.length,0);
 assert.match(f.$('local-status').textContent,/Discovery is off/);
}
(async()=>{
 // Stop during authentication. Even a transport that disregards abort cannot
 // trigger a devices request, create a timer, or overwrite a later run's state.
 {
  const f=fixture(),w=f.delay('/api/session','json'),first=f.start();
  await flush();assert.equal(f.$('local-stop').hidden,false);f.stop();assertStopped(f);
  assert(f.requests[0].signal.aborted);await f.start();assert.equal(f.timers.size,1);
  const current=f.$('local-status').textContent;
  w.resolve({token:'old'});await first;
  assert.equal(f.timers.size,1);assert.equal(f.$('local-status').textContent,current);
  assert.deepEqual(f.paths(),['/api/session','/api/session','/api/devices']);
  assert.equal(f.requests.at(-1).headers['X-Archive-Token'],'session-1');
  f.stop();assertStopped(f);
 }
 // Stop during a device poll; stale card callbacks and queued timer callbacks
 // must not send any further requests. Preserve manual entries, invalidate
 // all local destination capacity and retain labelled file metadata.
 {
  const manual={provider:'Google Drive',remote:'Manual estimate',quota:{free:200},files:[]};
  const f=fixture({priorSources:[manual]});await f.start();await f.scan().onclick();await flush();
  await f.icloud().onclick();await flush();
  const local=f.ctx.sources.find(s=>s.localDeviceId),historical=f.ctx.sources.find(s=>s.localIcloudId);
  assert.equal(Plan.capacity(local),1e6);assert.equal(f.ctx.sources.length,3);
  const oldScan=f.scan(),oldIcloud=f.icloud(),oldTick=[...f.timers.values()][0];
  const w=f.delay('/api/devices');const poll=f.tick();await flush();
  f.stop();assertStopped(f);
  assert.equal(Plan.capacity(local),null);assert(local.localOffline);assert.match(local.remote,/offline snapshot/);
  assert.equal(local.files.length,1);assert(historical.localOffline);assert.match(historical.remote,/offline snapshot/);
  assert.equal(Plan.capacity(manual),200);assert(!manual.localOffline);
  assert.equal(f.calls.render,1);assert(f.requests.at(-1).signal.aborted);
  const n=f.paths().length;await oldScan.onclick();await oldIcloud.onclick();await oldTick();
  assert.equal(f.paths().length,n);
  await f.start();assert.equal(f.timers.size,1);assert.equal(f.scan().textContent,'Rescan');
  assert.equal(f.icloud().textContent,'Use existing inventory');
  assert.equal(f.paths().filter(p=>p==='/api/inventory/disk').length,1);
  w.resolve(response({devices:[],clouds:[]}));await poll;
  assert.equal(f.$('local-device-cards').children[0].children[0].textContent,'Fixture drive');
  assert.equal(Plan.capacity(local),null);await f.scan().onclick();await flush();
  assert.equal(Plan.capacity(f.ctx.sources.find(s=>s.localDeviceId)),1e6);
  assert.equal(f.ctx.sources.length,3);
  f.events.pagehide();assertStopped(f);
 }
 // Stop while an accepted POST is still returning, or while the inventory
 // JSON is being read. Completed server jobs are not imported by discovery
 // alone (including on an already-complete service after page reload).
 for(const path of ['/api/scan','/api/inventory/disk']){
  const f=fixture();await f.start();
  const w=f.delay(path,'json'),post=f.scan().onclick();await flush();
  assert(w.used);f.stop();assertStopped(f);const count=f.paths().length;
  w.resolve(path==='/api/scan'?{status:'scanning'}:f.snapshot());await post;await flush();
  assert.equal(f.calls.rebuild,0);assert.equal(f.paths().length,count);assert(f.ctx.sources[0].demo);
 }
 {
  const f=fixture({initialStatus:'complete'});await f.start();assert(f.ctx.sources[0].demo);
  assert(!f.paths().includes('/api/inventory/disk'));await f.scan().onclick();await flush();
  assert.equal(f.calls.rebuild,1);f.stop();
 }
 // A stale "complete" poll from before a rescan cannot import the old
 // completed snapshot as if it were the newly requested scan's result.
 {
  const f=fixture({initialStatus:'complete'});await f.start();
  const old=f.data('/api/devices'),w=f.delay('/api/devices'),poll=f.tick();await flush();
  await f.scan().onclick();await flush();
  w.resolve(response(old));await poll;
  assert(!f.paths().includes('/api/inventory/disk'));assert(f.ctx.sources[0].demo);
  await f.tick();assert.equal(f.calls.rebuild,1);
  f.stop();
 }
 // Stop during an explicit historical inventory read. Delayed CSV is not
 // parsed/imported, and a later opt-in still requires explicit selection.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/icloud-inventory/video1'),read=f.icloud().onclick();await flush();
  f.stop();assertStopped(f);await f.start();
  w.resolve(response({...f.entry,csv:'fixture.mov'}));await read;
  assert.equal(f.calls.rebuild,0);assert(f.ctx.sources[0].demo);
  assert.equal(f.icloud().textContent,'Use existing inventory');f.stop();
 }
 // Poll failure invalidates discovered capacity, stops the timer, and allows
 // explicit re-consent; no automatic requests on failure.
 {
  const f=fixture();await f.start();await f.scan().onclick();await flush();
  const local=f.ctx.sources[0],w=f.delay('/api/devices'),poll=f.tick();
  await flush();w.reject(Error('fixture network failure'));await poll;assertStopped(f);
  assert.equal(Plan.capacity(local),null);assert.match(f.$('local-status').textContent,/Choose Discover devices to retry/);
  await f.start();assert.equal(f.timers.size,1);assert.equal(Plan.capacity(local),null);f.stop();
 }
 console.log('Discovery lifecycle: abort and stale authentication/poll/POST/JSON/CSV suppression, timer cleanup, pagehide, reconnect consent, offline quota, manual snapshot preservation, explicit rescan and failure recovery passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
