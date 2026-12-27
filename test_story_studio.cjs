const assert=require('node:assert/strict');
const {MODES,FORMATS,SAMPLE,makePlan,localMetadata}=require('./prototypes/story_studio.js');
for(const mode of MODES)for(const duration of Object.values(FORMATS)){
 const beats=makePlan(mode.id,duration,SAMPLE);
 assert.equal(beats.length,6);
 assert.equal(beats.reduce((sum,b)=>sum+b.duration,0),duration);
 assert.ok(beats.every(b=>b.duration>0&&SAMPLE.some(s=>s.id===b.sourceId)));
 assert.ok(beats.every((b,i)=>b.start===(i?beats[i-1].start+beats[i-1].duration:0)));
 if(mode.id==='original-only')assert.ok(beats.every(b=>b.type==='original'));
 if(mode.id==='enhancement-only')assert.ok(beats.every(b=>b.type==='enhancement'));
 if(mode.id==='full-recreation')assert.ok(beats.every(b=>b.type==='generated'&&b.locationConfidence==='illustrative'));
 if(mode.id==='hybrid'){const groups=Object.groupBy?Object.groupBy(beats,b=>b.type):beats.reduce((a,b)=>((a[b.type]??=[]).push(b),a),{});assert.equal(Object.keys(groups).length,3);for(const [i,k] of ['original','enhancement','generated'].entries())assert.ok(Math.abs(groups[k].reduce((a,b)=>a+b.duration,0)-duration*mode.mix[i]/100)<=1);}
}
const local=localMetadata({name:'<script>example</script>.jpg',lastModified:1600000000000},'local-0');
assert.equal(local.capturedAt,null);assert.equal(local.location.confidence,'unknown');assert.equal(local.dateEvidence,'capture date unknown');
assert.throws(()=>makePlan('bad',30,SAMPLE));assert.throws(()=>makePlan('hybrid',30,[]));
console.log('Story Studio: all 4 modes × 3 formats, duration, provenance and unknown metadata passed.');
