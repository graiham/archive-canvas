(function(root){
'use strict';
const TYPES = ['original','enhancement','generated'];
const MODES = [
 {id:'original-only',title:'Original cut',description:'A documentary edit. Keep every image authentic; use selection and sequencing only.',mix:[100,0,0]},
 {id:'enhancement-only',title:'Polished reality',description:'Colour, crop and restoration proposals; retain the actual captured scene.',mix:[0,100,0]},
 {id:'hybrid',title:'Cinematic hybrid',description:'Intercut original memories with careful touch-ups and clearly labelled illustrative scenes.',mix:[50,25,25]},
 {id:'full-recreation',title:'Reimagined film',description:'A wholly illustrative reconstruction inspired by references, never presented as original footage.',mix:[0,0,100]}
];
const FORMATS = {reel:30,weekly:90,long:180};
const SAMPLE = [
 {id:'demo-1',label:'Harbour arrival',provider:'Synthetic example',sourceKey:null,capturedAt:null,dateEvidence:'not recorded',location:{label:'Illustrative harbour',confidence:'illustrative'},mediaType:'image',sample:true},
 {id:'demo-2',label:'Sail handling',provider:'Synthetic example',sourceKey:null,capturedAt:null,dateEvidence:'not recorded',location:{label:'Illustrative coast',confidence:'illustrative'},mediaType:'image',sample:true},
 {id:'demo-3',label:'Open water',provider:'Synthetic example',sourceKey:null,capturedAt:null,dateEvidence:'not recorded',location:{label:'Illustrative sea',confidence:'illustrative'},mediaType:'image',sample:true},
 {id:'demo-4',label:'Quiet anchorage',provider:'Synthetic example',sourceKey:null,capturedAt:null,dateEvidence:'not recorded',location:{label:'Illustrative bay',confidence:'illustrative'},mediaType:'image',sample:true}
];
const TITLES=['Opening','Set the scene','Action','Detail','Perspective','Closing'];
const ACTIONS={
 original:'Sequence an unchanged source image; no invented action.',
 enhancement:'Propose crop and colour balancing without changing the recorded scene.',
 generated:'Propose an illustrative reinterpretation based on the reference; do not claim exact geometry, location or event.'
};
function makePlan(modeId,seconds,sources){
 const m=MODES.find(x=>x.id===modeId);
 if(!m||!Object.values(FORMATS).includes(seconds)||!Array.isArray(sources)||!sources.length)throw Error('Invalid storyboard options');
 // Integer seconds with deterministic largest-remainder allocation, keeping exact total.
 const raw=m.mix.map(p=>seconds*p/100), totals=raw.map(Math.floor);
 let remaining=seconds-totals.reduce((a,b)=>a+b,0);
 const order=raw.map((v,i)=>i).sort((a,b)=>(raw[b]-totals[b])-(raw[a]-totals[a])||a-b);
 for(let i=0;i<remaining;i++)totals[order[i]]++;
 const sequence=modeId==='hybrid'?['original','enhancement','original','generated','original','enhancement']:Array(6).fill(TYPES[m.mix.indexOf(100)]);
 const counts=sequence.reduce((a,t)=>(a[t]=(a[t]||0)+1,a),{});
 const unused=Object.fromEntries(TYPES.map((t,i)=>[t,totals[i]]));
 let time=0;
 return sequence.map((type,i)=>{
  const duration=Math.floor(unused[type]/counts[type]);unused[type]-=duration;counts[type]--;
  const source=sources[i%sources.length],start=time;time+=duration;
  return {title:TITLES[i],type,start,duration,sourceId:source.id,intent:ACTIONS[type],locationConfidence:type==='generated'?'illustrative':source.location.confidence};
 });
}
function localMetadata(file,id){
 return {id,label:file.name,provider:'Local selection',sourceKey:null,capturedAt:null,dateEvidence:'capture date unknown',fileModifiedAt:Number.isFinite(file.lastModified)?new Date(file.lastModified).toISOString():null,location:{label:null,confidence:'unknown'},mediaType:'image',sample:false};
}
if(typeof module==='object'&&module.exports){module.exports={MODES,FORMATS,SAMPLE,makePlan,localMetadata};return;}
const doc=root.document,$=id=>doc.getElementById(id);
let sources=SAMPLE,mode='hybrid',generation=0;
function node(t,cls,txt){const e=doc.createElement(t);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;}
function thumbnail(source){
 const div=node('div','thumbnail'+(source.sample?' sample':''));
 if(source.thumbnail){const img=node('img');img.alt='Selected source image';img.src=source.thumbnail;div.append(img);}
 else div.textContent=source.sample?'Illustrative sample':'Preview unavailable';
 return div;
}
function views(){
 $('sourceGrid').replaceChildren(...sources.map(source=>{
  const d=node('article','source');d.append(thumbnail(source),node('strong','',source.label),node('small','',source.provider+' · '+source.dateEvidence),node('small','',source.location.label||'Location unknown'));return d;
 }));
 $('source-summary').textContent=sources.length+' '+(sources===SAMPLE?'synthetic references · not your personal library':'locally selected originals · no upload');
 $('ideas').replaceChildren(...MODES.map(item=>{
  const button=node('button','idea');button.type='button';button.setAttribute('aria-pressed',String(mode===item.id));
  button.append(node('h3','',item.title),node('p','',item.description));
  const bar=node('span','mix');bar.setAttribute('aria-hidden','true');
  TYPES.forEach((t,i)=>{const seg=node('span',t);seg.style.width=item.mix[i]+'%';bar.append(seg)});
  button.append(bar,node('span','legend',item.mix[0]+'% original · '+item.mix[1]+'% enhanced · '+item.mix[2]+'% generated'));
  button.onclick=()=>{mode=item.id;views();$('ideas').children[MODES.findIndex(m=>m.id===mode)].focus()};return button;
 }));
 const seconds=FORMATS[$('format').value],plan=makePlan(mode,seconds,sources);
 $('planSummary').textContent=MODES.find(m=>m.id===mode).title+' · '+seconds+' seconds · '+plan.length+' beats';
 $('storyboard').replaceChildren(...plan.map(beat=>{
  const d=node('article','beat'),source=sources.find(s=>s.id===beat.sourceId);
  d.append(node('small','',beat.start+'–'+(beat.start+beat.duration)+'s '),node('span','badge '+beat.type,beat.type==='generated'?'Proposed illustration':beat.type==='enhancement'?'Proposed enhancement':'Original reference'),node('h3','',beat.title),thumbnail(source),node('p','',beat.intent),node('p','provenance','Based on: '+source.label+' · '+source.provider+' · Location: '+beat.locationConfidence));
  return d;
 }));
}
const MIME=new Set(['image/jpeg','image/png','image/webp']);
function read(file){return new Promise(resolve=>{
 const reader=new FileReader();reader.onload=()=>resolve(typeof reader.result==='string'?reader.result:null);reader.onerror=()=>resolve(null);reader.onabort=()=>resolve(null);reader.readAsDataURL(file);
});}
$('localPhotos').addEventListener('change',async e=>{
 const visit=++generation,files=Array.from(e.target.files).filter(f=>MIME.has(f.type)&&f.size<=8*1024*1024).slice(0,12);
 if(!files.length){$('source-summary').textContent='No supported photos selected. Current collection unchanged.';return;}
 const imported=await Promise.all(files.map(async(f,i)=>({...localMetadata(f,'local-'+i),thumbnail:await read(f)})));
 if(visit!==generation)return;
 sources=imported;views();e.target.value='';
});
$('restoreSample').onclick=()=>{generation++;sources=SAMPLE;$('localPhotos').value='';views()};
$('format').onchange=views;views();
})(typeof window!=='undefined'?window:globalThis);
