const assert=require('node:assert/strict');
const M=require('./prototypes/manual_scenario.js');
const source=(x={})=>({...M.blankRow('icloud','s'),capacity:'2000',used:'1200',bill:'10',alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500',...x});
const dest=(x={})=>({...M.blankRow('disk','d'),capacity:'4000',used:'1000',bill:'0',receive:true,...x});
const compare=(rows,opts={})=>M.compareRelocations(rows,{currency:'GBP',years:1,headroom:80,...opts});
const inputs=[source(),dest()],snapshot=JSON.stringify(inputs),r=compare(inputs),c=r.candidates[0];
assert.equal(r.baseline.totals.net[1],0,'no relocation remains baseline');
assert.equal(c.amount,400000);assert.equal(c.incrementalNet,8400);
assert.equal(c.scenario.rows[0].proposedUsed,800000);assert.equal(c.scenario.rows[1].proposedUsed,1400000);
assert.equal(c.scenario.totals.reportedUsed,2200000);assert.equal(c.scenario.totals.net[1],8400);
assert.equal(c.scenario.relocation.executable,false);assert.equal(c.scenario.relocation.provenance,'manual-what-if');
assert.equal(JSON.stringify(inputs),snapshot,'input must remain untouched');
for(const [s,d] of [
 [source({relocatable:''}),dest()],
 [source({relocatable:'399.999'}),dest()],
 [source(),dest({receive:false})],
 [source(),dest({enabled:false})],
 [source({choice:'keep'}),dest()],
 [source(),dest({capacity:'1750',used:'1000.001'})],
 [source({alternative:false}),dest()],
 [source({used:'800'}),dest()]
])assert.equal(compare([s,d]).candidates.length,0);
assert.equal(compare([source({relocatable:'1200.001'}),dest()]).baseline.complete,false);
assert.equal(compare([source({relocatable:'-1'}),dest()]).baseline.complete,false);
assert.equal(compare([source(),dest({bill:''})]).baseline.complete,false);
assert.equal(compare([source({relocatable:'400'}),dest({capacity:'1750',used:'1000'})]).candidates.length,1);
const upgrade=dest({capacity:'1300',alternative:true,altCapacity:'2000',altBill:'2',upfront:'20'});
const u=compare([source(),upgrade]).candidates[0];
assert.equal(u.destinationTier,'alternative');assert.equal(u.scenario.totals.upfront,2000);
assert.equal(u.scenario.totals.net[1],4000);assert.equal(u.scenario.totals.net[3],16000);
assert.equal(compare([source(),{...upgrade,choice:'keep'}]).candidates.length,0);
const expensive=compare([source(),{...upgrade,altBill:'15'}]).candidates[0];
assert(expensive.incrementalNet<0,'more expensive options must not be called savings');
assert.equal(expensive.scenario.totals.breakEvenMonths,null);
const canceled=compare([source({used:'800',relocatable:'800',altCapacity:'0',altBill:'0'}),dest()]).candidates[0];
assert.equal(canceled.amount,800000);assert.equal(canceled.scenario.rows[0].proposedUsed,0);
assert.equal(canceled.scenario.rows[0].proposedCap,0);
const existing=dest({capacity:'4000',bill:'12',alternative:true,altCapacity:'1300',altBill:'1'});
const q=compare([source(),existing]);
assert.equal(q.baseline.totals.net[1],13200);
assert.equal(q.candidates[0].destinationTier,'current');
assert.equal(q.candidates[0].incrementalNet,-4800,'saving lost on destination is counted');
const third={...dest(),id:'e',capacity:'3000',bill:'5',alternative:true,altCapacity:'2000',altBill:'2'};
const t=compare([source(),dest(),third],{years:3});
assert(t.candidates.length>=2);assert(t.candidates.every((a,i)=>i===0||a.incrementalNet<=t.candidates[i-1].incrementalNet));
for(const cand of t.candidates){
 const included=cand.scenario.rows.filter(x=>x.included);
 assert.equal(included.reduce((n,x)=>n+x.proposedUsed,0),included.reduce((n,x)=>n+x.used,0));
 assert(included.every(x=>x.proposedUsed>=0&&x.proposedUsed<=x.proposedCap));
 const moved=included.filter(x=>x.proposedUsed!==x.used);
 assert.equal(moved.length,2);
 assert(moved.every(x=>x.proposedUsed*100<=x.proposedCap*80));
 assert(moved.every(x=>x.id===cand.source||x.id===cand.destination));
}
// Bounded randomized matrix: all affected tiers, sources and destinations must
// obey their manually entered constraints; no unique-data/backup assertion.
let seed=9;const rand=n=>{seed=(seed*1664525+1013904223)>>>0;return seed%n};
for(let trial=0;trial<150;trial++){
 const rows=Array.from({length:6},(_,i)=>{
  const cap=1000+rand(10000),used=rand(cap+1),altCap=rand(cap+2000)+1;
  return {...M.blankRow('othercloud','r'+i),capacity:String(cap),used:String(used),bill:String(rand(50)),
   alternative:true,altCapacity:String(altCap),altBill:String(rand(50)),upfront:String(rand(500)),
   relocatable:String(rand(used+1)),receive:!!rand(2),enabled:rand(10)>0,choice:['auto','keep','alternative'][rand(3)]};
 });
 const headroom=50+rand(51),years=[1,3,5][rand(3)],r=compare(rows,{headroom,years});
 for(const c of r.candidates){
  const a=c.scenario.rows.find(x=>x.id===c.source),b=c.scenario.rows.find(x=>x.id===c.destination);
  assert.notEqual(a.id,b.id);assert(a.included&&b.included&&b.receive);
  assert(c.amount<=a.relocatable);assert.equal(a.used-a.proposedUsed,c.amount);assert.equal(b.proposedUsed-b.used,c.amount);
  assert(a.proposedUsed*100<=a.proposedCap*headroom);assert(b.proposedUsed*100<=b.proposedCap*headroom);
  const active=c.scenario.rows.filter(x=>x.included);
  assert.equal(active.reduce((n,x)=>n+x.proposedUsed,0),active.reduce((n,x)=>n+x.used,0));
  assert.equal(c.scenario.totals.net[years],(active.reduce((n,x)=>n+x.currentAnnual-x.proposedAnnual,0))*years-active.reduce((n,x)=>n+x.upfront,0));
 }
}
console.log('Manual relocation: opt-ins, headroom, no-action, source relief, destination upgrades, lost savings, annual costs, upfront, conservation and 150 randomized scenarios passed.');
