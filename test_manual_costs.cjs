const assert=require('node:assert/strict');
const M=require('./prototypes/manual_scenario.js');
const source=(x={})=>({...M.blankRow('icloud','s'),capacity:'2000',used:'1200',bill:'10',alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500',...x});
const owned=(x={})=>({...M.blankRow('disk','d'),capacity:'4000',used:'1000',bill:'0',receive:true,...x});
const prospect=(x={})=>({...M.blankProspective('disk','p'),enabled:true,capacity:'500',bill:'2',upfront:'100',...x});
const compare=(rows,prospects=[],options={})=>M.compareRelocations(rows,{currency:'GBP',years:1,headroom:80,...options},prospects);
const r=compare([source()],[prospect()]),before=JSON.stringify(r);
let c=M.costComparison(r,r.candidates[0].id);
assert.equal(JSON.stringify(r),before);
assert.deepEqual(c.current.total,{1:12000,3:36000,5:60000});
assert.deepEqual(c.current.net,{1:0,3:0,5:0});
assert.equal(c.current.upfront,0);
assert.equal(c.withoutNewStorage.kind,'current');
assert.deepEqual(c.selected.total,{1:16000,3:28000,5:40000});
assert.deepEqual(c.selected.net,{1:-4000,3:8000,5:20000});
assert.equal(c.selected.annual,6000);assert.equal(c.selected.upfront,10000);
assert.equal(c.selected.breakEvenMonths,20);
assert.deepEqual(M.costComparison(r).selected.total,c.current.total);
assert.deepEqual(M.costComparison(r,'stale-id').selected.total,c.current.total);
// A forced costly same-location choice is not mislabeled as the cheapest
// no-new-location alternative; the genuine keep-current reference is retained.
const forced=compare([source({used:'600',relocatable:'500',choice:'alternative',altBill:'20',upfront:'50'})]);
c=M.costComparison(forced);
assert.equal(c.withoutNewStorage.kind,'current');
assert.equal(c.selected.kind,'baseline');assert.equal(c.selected.net[1],-17000);
assert.equal(c.selected.breakEvenMonths,null);
const unused=compare([source({used:'600',relocatable:'500',altBill:'0'})]);
c=M.costComparison(unused);
assert.equal(c.withoutNewStorage.kind,'baseline');assert.equal(c.selected.net[1],12000);
assert.equal(c.selected.breakEvenMonths,0);
const upgrade=owned({capacity:'1000',used:'700',alternative:true,altCapacity:'2000',altBill:'2',upfront:'100'});
const year1=compare([source(),upgrade]);
assert.equal(M.costComparison(year1).withoutNewStorage.kind,'current');
const year3=compare([source(),upgrade],[],{years:3});
c=M.costComparison(year3);
assert.equal(c.withoutNewStorage.kind,'relocation');
assert.deepEqual(c.withoutNewStorage.total,{1:16000,3:28000,5:40000});
assert.deepEqual(c.withoutNewStorage.net,{1:-4000,3:8000,5:20000});
assert.equal(c.withoutNewStorage.upfront,10000);
assert.equal(c.withoutNewStorage.breakEvenMonths,20);
// The owned-only choice remains visible even when a selected new location costs
// more. Costs use the same current baseline, and do not rerank per table column.
const many=compare([source(),owned()],[prospect()],{years:3});
c=M.costComparison(many,many.candidates.find(q=>q.requiresNewStorage).id);
assert.deepEqual(c.withoutNewStorage.total,{1:3600,3:10800,5:18000});
assert.equal(c.withoutNewStorage.net[3]-c.selected.net[3],17200);
assert.equal(c.withoutNewStorage.kind,'relocation');
assert.equal(c.withoutNewStorage.candidateId,many.candidates.find(q=>!q.requiresNewStorage).id);
assert.equal(M.costComparison(compare([])),null);
assert.equal(M.costComparison(compare([source({bill:''})])),null);
assert.equal(M.costComparison(compare([source({capacity:'1200',used:'1200'}),owned({enabled:false})])).currentOverTarget,1);
assert.equal(M.costComparison(compare([source({capacity:'1500',used:'1200'})])).currentOverTarget,0);
// Explicit annual billing (including non-2-decimal currency) is calculated
// directly in whole/minor units, not by rounded displayed monthly rates.
const yen=compare([source({bill:'12345',period:'annual',used:'600',relocatable:'500',altBill:'2345',altPeriod:'annual',upfront:'99'})],[],{currency:'JPY'});
c=M.costComparison(yen);
assert.deepEqual(c.current.total,{1:12345,3:37035,5:61725});
assert.deepEqual(c.selected.total,{1:2444,3:7134,5:11824});
assert.deepEqual(c.selected.net,{1:9901,3:29901,5:49901});
const huge=compare(Array.from({length:M.maxRows},(_,i)=>source({id:'huge'+i,bill:'9999999999.99'})),[prospect({bill:'9999999999.99',upfront:'9999999999.99'})],{years:5});
c=M.costComparison(huge,huge.candidates[0].id);
for(const d of [c.current,c.withoutNewStorage,c.selected])for(const y of [1,3,5]){
 assert(Number.isSafeInteger(d.total[y]));assert(Number.isSafeInteger(d.net[y]));
 assert.equal(d.total[y]+d.net[y],c.current.total[y]);
}
console.log('Manual cost comparison: no-action, no-new-location ranking, forced alternatives, fixed horizons, signed totals, payback, target exceedance, annual/JPY and large integer bounds passed.');

// Global no-action is a distinct projection, not the baseline tier scenario.
for(const comparison of [r,forced,unused,year3,many,yen,huge]){
 const before=JSON.stringify(comparison),base=comparison.baseline;
 const kept=M.keepCurrentScenario(base);
 assert(kept.keepCurrent);assert.equal(kept.relocation,undefined);
 assert.equal(kept.rows.length,base.rows.length);
 for(const row of kept.rows.filter(x=>x.included)){
  assert.equal(row.proposedCap,row.cap);assert.equal(row.proposedUsed,row.used);
  assert.equal(row.proposedAnnual,row.currentAnnual);assert.equal(row.upfront,0);
  assert.equal(row.selected,false);assert(!row.prospective);
 }
 assert.equal(kept.totals.proposedAnnual,base.totals.currentAnnual);
 assert.equal(kept.totals.reportedUsed,base.totals.reportedUsed);
 assert.equal(kept.totals.upfront,0);assert.equal(kept.totals.selected,0);
 assert.equal(kept.totals.prospectiveCount,0);assert.equal(kept.totals.breakEvenMonths,null);
 assert.deepEqual(kept.totals.net,{1:0,3:0,5:0});
 const chosen=comparison.candidates[0]?.id;
 const paused=M.costComparison(comparison,chosen,true),normal=M.costComparison(comparison,chosen);
 assert.deepEqual(paused.selected,paused.current);
 assert.deepEqual(paused.withoutNewStorage,normal.withoutNewStorage);
 assert.equal(paused.currentOverTarget,normal.currentOverTarget);
 assert.equal(JSON.stringify(comparison),before);
}
const excluded=compare([source({used:'600'}),owned({enabled:false,bill:''})]);
assert.equal(M.keepCurrentScenario(excluded.baseline).rows[1].included,false);
for(const invalid of [compare([]),compare([source({bill:''})]),compare([source({altBill:''}),owned()])]){
 const kept=M.keepCurrentScenario(invalid.baseline);
 assert.equal(kept.complete,false);assert.equal(kept.totals,null);
 assert.equal(M.costComparison(invalid,'',true),null);
}
console.log('Global keep-current projection: forced and automatic tiers, owned/new relocation, unchanged inputs and alternatives, zero upfront/net, JPY, invalid/excluded rows and safe bounds passed.');
