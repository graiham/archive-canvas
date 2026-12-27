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
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
class Element{
 constructor(){this.children=[];this.hidden=true;this.disabled=false;this.textContent='';}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items}
}
const makeShared=()=>({ownerCount:0,jobCount:0,owners:new Set(),jobs:new Map()});
const jobPath=id=>'/api/scan-jobs/'+id;
function fixture({priorSources=[{demo:true}],initialStatus='ready',shared=makeShared()}={}){
 const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const timers=new Map(),events={},requests=[],waits=[],calls={rebuild:0,render:0};
 let seq=0,tokenCount=0,deviceStatus=initialStatus,present=true,lastJob=null;
 const entry={id:'video1',deviceId:'disk',deviceName:'Fixture drive',name:'fixture.csv',modified:'2026-01-01T00:00:00Z'};
 const snapshot=()=>({localDeviceId:'disk',remote:'Fixture drive',provider:'Local folder / drive',quota:{free:1e6},files:[{path:'fixture.mov',sizeBytes:42}]});
 function data(path,options={}){
  const owner=options.headers?.['X-Archive-Owner'];
  if(path==='/api/session')return {token:'session-'+(++tokenCount)};
  if(path==='/api/scan-owners'){
   const value=String(++shared.ownerCount).padStart(43,'o');shared.owners.add(value);
   return {owner:value,idleSeconds:120};
  }
  if(path==='/api/scan-owners/close'){shared.owners.delete(owner);return {status:'closed'};}
  if(path==='/api/scan-owners/status'){assert(shared.owners.has(owner));return {status:'active'};}
  if(path==='/api/scan-owners/devices')return {devices:present?[{id:'disk',name:'Fixture drive',status:deviceStatus,quota:{used:1e6,total:2e6}}]:[],icloudInventories:present?[entry]:[],releaseAudits:[],clouds:[]};
  if(path==='/api/scan-jobs'){
   assert(shared.owners.has(owner));lastJob=String(++shared.jobCount).padStart(32,'j');
   shared.jobs.set(lastJob,owner);return {jobId:lastJob};
  }
  if(path===jobPath(lastJob)||path===jobPath(lastJob)+'/snapshot'){
   assert.equal(shared.jobs.get(lastJob),owner);assert(shared.owners.has(owner));
   return path.endsWith('/snapshot')?snapshot():{id:lastJob,deviceId:'disk',status:'complete'};
  }
  if(path==='/api/scan-owners/icloud-inventory/video1')return {...entry,csv:'fixture.mov'};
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
   return response(data(path,options));
  }
 });
 vm.runInContext(script,ctx);
 return {$,ctx,timers,events,requests,calls,data,entry,snapshot,shared,lastJob:()=>lastJob,paths:()=>requests.map(r=>r.path),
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
  assert.deepEqual(f.paths(),['/api/session','/api/session','/api/scan-owners','/api/scan-owners/devices']);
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
  const w=f.delay('/api/scan-owners/devices');const poll=f.tick();await flush();
  f.stop();assertStopped(f);
  assert.equal(Plan.capacity(local),null);assert(local.localOffline);assert.match(local.remote,/offline snapshot/);
  assert.equal(local.files.length,1);assert(historical.localOffline);assert.match(historical.remote,/offline snapshot/);
  assert.equal(Plan.capacity(manual),200);assert(!manual.localOffline);
  assert.equal(f.calls.render,1);assert(f.requests.findLast(r=>r.path==='/api/scan-owners/devices').signal.aborted);assert.equal(f.requests.at(-1).path,'/api/scan-owners/close');assert(!f.requests.at(-1).signal);assert(f.requests.at(-1).keepalive);
  const n=f.paths().length;await oldScan.onclick();await oldIcloud.onclick();await oldTick();
  assert.equal(f.paths().length,n);
  await f.start();assert.equal(f.timers.size,1);assert.equal(f.scan().textContent,'Rescan');
  assert.equal(f.icloud().textContent,'Use existing inventory');
  assert.equal(f.paths().filter(p=>p.endsWith('/snapshot')).length,1);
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
 for(const path of ['/api/scan-jobs',jobPath('1'.padStart(32,'j'))+'/snapshot']){
  const f=fixture();await f.start();
  const w=f.delay(path,'json'),post=f.scan().onclick();await flush();
  assert(w.used);f.stop();assertStopped(f);const count=f.paths().length;
  w.resolve(path==='/api/scan-jobs'?{jobId:'1'.padStart(32,'j')}:f.snapshot());await post;await flush();
  assert.equal(f.calls.rebuild,0);assert.equal(f.paths().length,count);assert(f.ctx.sources[0].demo);
 }
 {
  const f=fixture({initialStatus:'complete'});await f.start();assert(f.ctx.sources[0].demo);
  assert(!f.paths().some(p=>p.endsWith('/snapshot')));await f.scan().onclick();await flush();
  assert.equal(f.calls.rebuild,1);f.stop();
 }
 // A stale "complete" poll from before a rescan cannot import the old
 // completed snapshot as if it were the newly requested scan's result.
 {
  const f=fixture({initialStatus:'complete'});await f.start();
  const old=f.data('/api/scan-owners/devices'),w=f.delay('/api/scan-owners/devices'),poll=f.tick();await flush();
  await f.scan().onclick();await flush();
  w.resolve(response(old));await poll;
  assert(!f.paths().some(p=>p.endsWith('/snapshot')));assert(f.ctx.sources[0].demo);
  await f.tick();assert.equal(f.calls.rebuild,1);
  f.stop();
 }
 // Stop during an explicit historical inventory read. Delayed CSV is not
 // parsed/imported, and a later opt-in still requires explicit selection.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/scan-owners/icloud-inventory/video1'),read=f.icloud().onclick();await flush();
  f.stop();assertStopped(f);await f.start();
  w.resolve(response({...f.entry,csv:'fixture.mov'}));await read;
  assert.equal(f.calls.rebuild,0);assert(f.ctx.sources[0].demo);
  assert.equal(f.icloud().textContent,'Use existing inventory');f.stop();
 }
 // Expiry on a historical CSV request stops immediately, without
 // falling back to a shared-session route or silently continuing.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/scan-owners/icloud-inventory/video1'),read=f.icloud().onclick();await flush();
  w.resolve(response({},403));await read;assertStopped(f);
  assert.equal(f.calls.rebuild,0);assert(f.ctx.sources[0].demo);
  assert(!f.paths().includes('/api/icloud-inventory/video1'));
 }
 // Poll failure invalidates discovered capacity, stops the timer, and allows
 // explicit re-consent; no automatic requests on failure.
 {
  const f=fixture();await f.start();await f.scan().onclick();await flush();
  const local=f.ctx.sources[0],w=f.delay('/api/scan-owners/devices'),poll=f.tick();
  await flush();w.reject(Error('fixture network failure'));await poll;assertStopped(f);
  assert.equal(Plan.capacity(local),null);assert.match(f.$('local-status').textContent,/Choose Discover devices to retry/);
  await f.start();assert.equal(f.timers.size,1);assert.equal(Plan.capacity(local),null);f.stop();
 }
 // Stop during owner creation, including a response body still being read.
 // The late capability must be closed with its ORIGINAL session token.
 for(const phase of ['fetch','json']){
  const f=fixture(),w=f.delay('/api/scan-owners',phase),first=f.start();
  await flush();assert(w.used);const old=f.data('/api/scan-owners');
  f.stop();assertStopped(f);await f.start();const current=f.$('local-status').textContent;
  const newOwner=f.requests.findLast(r=>r.path==='/api/scan-owners/devices').headers['X-Archive-Owner'];
  assert.notEqual(old.owner,newOwner);
  w.resolve(phase==='json'?old:response(old));await first;await flush();
  const close=f.requests.findLast(r=>r.path==='/api/scan-owners/close');
  assert.equal(close.headers['X-Archive-Owner'],old.owner);
  assert.equal(close.headers['X-Archive-Token'],'session-1');assert(close.keepalive);
  assert(!close.signal);assert(!f.shared.owners.has(old.owner));assert(f.shared.owners.has(newOwner));
  assert.equal(f.$('local-status').textContent,current);assert.equal(f.timers.size,1);
  assert.equal(f.paths().filter(p=>p==='/api/scan-owners/devices').length,1);f.stop();
 }
 // Independent heartbeat continues while device enumeration is blocked.
 // Expiry/403 requests stop discovery even if that poll never came back.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/scan-owners/devices'),poll=f.tick();await flush();assert(w.used);
  await f.tick();assert.equal(f.paths().filter(p=>p==='/api/scan-owners/status').length,2);
  assert.equal(f.paths().filter(p=>p==='/api/scan-owners/devices').length,2);
  const expired=f.delay('/api/scan-owners/status'),pulse=f.tick();await flush();
  expired.resolve(response({},403));await pulse;assertStopped(f);
  w.resolve(response(f.data('/api/scan-owners/devices')));await poll;assertStopped(f);
 }
 // A lost job-acceptance reply must revoke the owner, not silently retry.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/scan-jobs'),post=f.scan().onclick();await flush();assert(w.used);
  const owner=f.requests.findLast(r=>r.path==='/api/scan-jobs').headers['X-Archive-Owner'];
  f.data('/api/scan-jobs',{headers:{'X-Archive-Owner':owner}}); // accepted server-side
  w.reject(Error('lost start response'));await post;assertStopped(f);
  assert(!f.shared.owners.has(owner));assert.equal(f.calls.rebuild,0);
 }
 // A definite busy response is not an accepted job; retain opt-in and
 // allow another explicit scan. An unavailable exact job cannot import.
 {
  const f=fixture();await f.start();
  const w=f.delay('/api/scan-jobs'),post=f.scan().onclick();await flush();w.resolve(response({},409));
  await post;await flush();assert.equal(f.timers.size,1);assert.match(f.$('local-status').textContent,/another scan/);
  const missing=f.delay(jobPath('1'.padStart(32,'j')));
  await f.scan().onclick();await flush();assert(missing.used);
  missing.resolve(response({},404));await flush();
  assert.equal(f.calls.rebuild,0);assert.match(f.$('local-status').textContent,/no longer available/);
  assert.equal(f.timers.size,1);f.stop();
 }
 // Exact-job identity mismatch fails closed (no snapshot request).
 {
  const f=fixture();await f.start();
  const job=jobPath('1'.padStart(32,'j')),w=f.delay(job),post=f.scan().onclick();
  await flush();assert(w.used);
  w.resolve(response({id:'2'.padStart(32,'j'),deviceId:'disk',status:'complete'}));
  await post;await flush();assertStopped(f);assert.equal(f.calls.rebuild,0);
  assert(!f.paths().some(p=>p.endsWith('/snapshot')));
 }
 // Two tabs share one mock service but own distinct capabilities. Stopping A
 // closes only A even if B is waiting for its own result; both use exact IDs.
 {
  const shared=makeShared(),a=fixture({shared}),b=fixture({shared});await a.start();await b.start();
  const oa=a.requests.findLast(r=>r.path==='/api/scan-owners/devices').headers['X-Archive-Owner'];
  const ob=b.requests.findLast(r=>r.path==='/api/scan-owners/devices').headers['X-Archive-Owner'];
  assert.notEqual(oa,ob);
  await a.scan().onclick();await flush();assert.equal(a.calls.rebuild,1);
  await b.scan().onclick();await flush();assert.equal(b.calls.rebuild,1);
  assert.notEqual(a.lastJob(),b.lastJob());a.events.pagehide();assertStopped(a);
  assert(!shared.owners.has(oa));assert(shared.owners.has(ob));await b.tick();
  assert.equal(b.timers.size,1);assert.equal(b.calls.rebuild,1);
  assert(!b.paths().includes(jobPath(a.lastJob())));b.stop();
 }
 // Disconnect with scoped job cards absent from the server list.
 {
  const f=fixture();await f.start();await f.scan().onclick();await flush();f.disconnected();await f.tick();
  assert.equal(f.$('local-device-cards').children[0].children[1].textContent,'Disconnected');
  assert.equal(Plan.capacity(f.ctx.sources[0]),null);f.stop();
 }
 console.log('Discovery lifecycle: late owner revocation, independent heartbeat, exact-job isolation, stale auth/poll/start/snapshot/CSV suppression, lost reply, busy/404/expiry, pagehide, separate tabs, reconnect and offline quota passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
