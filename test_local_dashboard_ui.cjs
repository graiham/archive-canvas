const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const flush=()=>new Promise(r=>setImmediate(r));
class Element {
 constructor(){this.children=[];this.hidden=true;this.textContent='';}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items}
}
const elements=new Map(), $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
let device={id:'disk',name:'Fixture drive',quota:{used:1000000,total:2000000},status:'ready'},tick,post=0,reads=0,requests=[];
const owner='o'.repeat(43),jobId='j'.repeat(32),jobPath='/api/scan-jobs/'+jobId;
let entry={id:'icloud1',deviceId:'disk',deviceName:'Fixture drive',name:'video-inventory-fixture.csv',modified:'2026-01-01T00:00:00Z'};
const snapshot={localDeviceId:'disk',remote:'Fixture drive',provider:'Local folder / drive',quota:{free:1000000},files:[{path:'example.mov',sizeBytes:16633}]};
const response=data=>({ok:true,json:async()=>data});
const ctx=vm.createContext({location:{hostname:'127.0.0.1',protocol:'http:'},document:{createElement:()=>new Element(),querySelector:()=>null},$,fmt:(n)=>String(n),gb:n=>n/1e6+' MB',sources:[{demo:true}],source:0,selected:new Set(),page:0,tabKey:'',window:{addEventListener(){}},AbortController,clearInterval:()=>{tick=undefined},hydrate:x=>x,safeSnapshot:x=>x,fromIcloud:(csv,name)=>({provider:'iCloud Photos',files:[{path:csv,sizeBytes:42}],quota:null}),rebuild:()=>{},render:()=>{},setInterval:f=>{tick=f},fetch:async(path,opts)=>{
 requests.push(path);
 if(path!=='/api/session')assert.equal(opts.headers['X-Archive-Token'],'test');
 if(path==='/api/session')return response({token:'test'});
 if(path==='/api/scan-owners')return response({owner,idleSeconds:120});
 if(path==='/api/scan-owners/status')return response({status:'active'});
 if(path==='/api/scan-owners/close')return response({status:'closed'});
 assert.equal(opts.headers['X-Archive-Owner'],owner);
 if(path==='/api/scan-owners/devices')return response({devices:[device],icloudInventories:entry?[entry]:[],releaseAudits:[{deviceId:'disk',deviceName:'Fixture drive',lastReview:{count:2,bytes:1000000,copies:1,time:'2026-01-01'},accepted:1,acceptedBytes:500000,unknown:1}],clouds:[{name:'Dropbox',detected:true,url:'https://www.dropbox.com/login'}]});
 if(path==='/api/scan-jobs'){assert.equal(JSON.parse(opts.body).id,'disk');post++;return response({jobId});}
 if(path===jobPath)return response({id:jobId,deviceId:'disk',status:'complete'});
 if(path===jobPath+'/snapshot')return response(snapshot);
 if(path==='/api/scan-owners/icloud-inventory/'+entry?.id){reads++;assert.equal(opts.headers['X-Archive-Token'],'test');return response({...entry,csv:'fixture.mov'});}
 throw Error(path);
}});
(async()=>{
 vm.runInContext(fs.readFileSync('prototypes/local_dashboard.js','utf8'),ctx);
 await flush();assert.equal($('local-connections').hidden,false);
 assert.deepEqual(requests,[]);assert.equal(tick,undefined);
 assert.equal($('local-status').textContent,'Discovery is off.');
 await $('local-discover').onclick();await flush();
 assert.deepEqual(requests,['/api/session','/api/scan-owners','/api/scan-owners/devices']);
 assert.equal(post,0);assert.equal(reads,0);
 assert.equal(typeof tick,'function');
 const cards=$('local-device-cards');assert.equal(cards.children[0].children[0].textContent,'Fixture drive');
 assert.match(cards.children[0].children[1].textContent,/1 MB used/);
 await cards.children[0].children[2].onclick();await flush();
 assert.equal(post,1);assert.equal(ctx.sources[0].files[0].sizeBytes,16633);
 assert.match($('message').textContent,/imported automatically/);
 assert.equal(reads,0);
 assert.match($('local-release-cards').children[0].children[1].textContent,/2 originals matched/);
 assert.match($('local-release-cards').children[0].children[3].textContent,/quota unconfirmed/);
 const card=$('local-icloud-cards').children[0];
 assert.equal(card.children[3].textContent,'Use existing inventory');
 await card.children[3].onclick();await flush();
 assert.equal(reads,1);
 assert.equal(ctx.sources.length,2);
 assert.equal(ctx.sources[1].provider,'iCloud Photos');
 assert.equal(ctx.sources[1].quota,null);
 assert.equal($('local-icloud-cards').children[0].children[3].disabled,true);
 entry={...entry,id:'icloud2'};
 await tick();await $('local-icloud-cards').children[0].children[3].onclick();await flush();
 assert.equal(reads,2);
 assert.equal(ctx.sources.length,2);
 assert.equal(ctx.sources[1].localIcloudId,'icloud2');
 entry=null;
 device={id:'disk',name:'Fixture drive',status:'offline'};
 await tick();assert.equal(ctx.sources[0].quota,null);assert.match(ctx.sources[0].remote,/offline/);assert.match(ctx.sources[1].remote,/offline snapshot/);
 let hostedRequests=0;const hosted=vm.createContext({location:{hostname:'example.test',protocol:'https:'},fetch:()=>{hostedRequests++}});
 vm.runInContext(fs.readFileSync('prototypes/local_dashboard.js','utf8'),hosted);assert.equal(hostedRequests,0);
 console.log('Local UI contract: opt-in discovery, authenticated scan, auto import, detected iCloud import and replacement, offline capacity invalidation, no hosted requests passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
