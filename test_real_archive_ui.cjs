// Minimal DOM contract smoke test; no live browser or real account data.
const fs=require('fs'), vm=require('vm'),assert=require('node:assert/strict');
class Element{
 constructor(){this.children=[];this.style={};this.value='';this.checked=false;this.textContent='';}
 replaceChildren(...items){this.children=items;this.value=items[0]?.value??''}
 append(...items){this.children.push(...items)}
 add(item){this.children.push(item)}
 setAttribute(){}
 getBoundingClientRect(){return {width:180,height:260,top:0}}
 getContext(){return {scale(){},fillRect(){}}}
 setPointerCapture(){}
}
class Option extends Element{constructor(text,value){super();this.textContent=text;this.value=value}}
const elements=new Map();const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
for(const [id,value] of Object.entries({target:'500',protect:'5',priority:'size',colorMode:'selection',filter:''}))get(id).value=value;
const document={getElementById:get,createElement:()=>new Element(),createTextNode:text=>({textContent:text}),querySelectorAll:()=>[]};
const context=vm.createContext({document,Option,window:{addEventListener(){}},devicePixelRatio:1,console,RealArchivePlan:require('./prototypes/real_archive_plan.js')});
const src=fs.readFileSync('prototypes/cloud_inventory.html','utf8').split('<script>')[1].split('</script>')[0];
vm.runInContext(src,context);
const inv=(provider,remote,folder,free)=>({schema:'archive-canvas-cloud-inventory/v1',provider,remote,folder,quota:{free},files:[]});
const data=[
 {name:'disk.json',text:async()=>JSON.stringify(inv('Local folder / drive','Example disk','/Volumes/Example',4000000000))},
 {name:'cloud.json',text:async()=>JSON.stringify(inv('Google Drive','Example cloud','',3500000000))},
 {name:'videos.csv',text:async()=> 'Original filename,Capture date,Bytes,Asset ID\nlarge.mov,2014-01-01,3000000001,id1\nsmall.mov,2014-01-02,500000000,id2\nnew.mov,2026-12-23,1000000000,id3\n'}
];
(async()=>{
 await get('input').onchange({target:{files:data,value:''}});
 assert.match(get('message').textContent,/3 inventory/);
 assert.match(get('plan-source').textContent,/iCloud Photos/);
 assert.equal(get('plan-dest1').children.length,3);
 get('apply').onclick();
 assert.match(get('plan-source').textContent,/2 selected files/);
 get('plan-dest1').value='0';get('plan-dest1').onchange();
 get('plan-dest2').value='1';get('plan-dest2').onchange();
 get('plan-preview').onclick();assert.match(get('plan-result').textContent,/Confirm/);
 get('plan-independent').checked=true;get('plan-independent').onchange();
 get('plan-preview').onclick();
 assert.match(get('plan-result').textContent,/1 files fit/);
 assert.match(get('plan-result').textContent,/1 deferred/);
 assert.match(get('plan-result').textContent,/0 B/);
 assert.equal(get('plan-visual').children.length,3);
 get('clear').onclick();assert.equal(get('plan-visual').children.length,0);
 get('apply').onclick();get('plan-single').checked=true;get('plan-single').onchange();assert.equal(get('plan-dest2-label').hidden,true);
 get('plan-independent').checked=true;get('plan-preview').onclick();
 assert.match(get('plan-result').textContent,/2 files fit/);
 assert.match(get('plan-result').textContent,/Single archive copy only/);
 // The adapter's offline marker and cleared quota must also invalidate
 // any displayed destination plan and disable that destination.
 vm.runInContext("sources[0].localOffline=true;sources[0].quota=null;sources[0].remote+=' (offline snapshot)';tabKey='';render()",context);
 assert.equal(get('plan-visual').children.length,0);
 assert.equal(get('plan-dest1').children.find(x=>x.value==='0').disabled,true);
 assert.match(get('plan-dest1').children.find(x=>x.value==='0').textContent,/capacity unknown/);
 assert.equal(get('plan-independent').checked,false);
 console.log('DOM contract smoke: import, real source selection, recent-file protection, two destinations, explicit consent, capacity shortfall, invalidation and single-copy preview passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
