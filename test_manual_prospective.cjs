const assert=require('node:assert/strict');
const M=require('./prototypes/manual_scenario.js');
const source=(x={})=>({...M.blankRow('icloud','s'),capacity:'2000',used:'1200',bill:'10',
 alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500',...x});
const owned=(x={})=>({...M.blankRow('disk','d'),capacity:'4000',used:'1000',bill:'0',receive:true,...x});
const prospect=(x={})=>({...M.blankProspective('disk','p'),enabled:true,capacity:'500',bill:'2',upfront:'100',...x});
const compare=(rows,proposals,opts={})=>M.compareRelocations(rows,{currency:'GBP',years:1,headroom:80,...opts},proposals);
const rows=[source()],proposals=[prospect()],snapshot=JSON.stringify({rows,proposals});
const r=compare(rows,proposals),c=r.candidates[0],t=c.scenario.totals;
assert.equal(JSON.stringify({rows,proposals}),snapshot,'never mutate entered inputs');
assert.deepEqual(r.baseline,M.compareRelocations(rows,{currency:'GBP',years:1,headroom:80}).baseline);
assert.equal(r.baseline.totals.net[1],0);
assert.equal(r.baseline.totals.prospectiveCount,0);
assert.equal(r.baseline.rows.length,1);
assert.equal(r.prospects[0].status,'ready');
assert.equal(c.destinationTier,'prospective');
assert.equal(c.requiresNewStorage,true);
assert.equal(c.scenario.relocation.requiresNewStorage,true);
assert.equal(c.scenario.relocation.executable,false);
assert.equal(c.scenario.relocation.provenance,'manual-what-if');
assert.equal(c.amount,400000);
const d=c.scenario.rows[1];
assert.equal(d.prospective,true);
assert.equal(d.provenance,'manual-prospective');
assert.equal(d.cap,0);assert.equal(d.used,0);assert.equal(d.currentAnnual,0);
assert.equal(d.proposedCap,500000);assert.equal(d.proposedUsed,400000);
assert.equal(d.proposedAnnual,2400);assert.equal(d.upfront,10000);
assert.equal(t.count,1);assert.equal(t.prospectiveCount,1);
assert.equal(t.reportedUsed,1200000);
assert.equal(t.currentAnnual,12000);assert.equal(t.proposedAnnual,6000);
assert.equal(t.upfront,10000);assert.equal(t.breakEvenMonths,20);
assert.deepEqual(t.net,{1:-4000,3:8000,5:20000});
assert.equal(c.incrementalNet,-4000);
assert.equal(compare(rows,proposals,{years:3}).candidates[0].incrementalNet,8000);
assert.equal(compare(rows,[prospect({period:'annual',bill:'24'})]).candidates[0].scenario.totals.net[1],-4000);
assert.equal(compare(rows,[prospect({bill:'0',upfront:'0'})]).candidates[0].scenario.totals.breakEvenMonths,0);
assert.equal(compare(rows,[prospect({bill:'30'})]).candidates[0].scenario.totals.breakEvenMonths,null);
// Capacity is in integer milli-GB; exact boundary passes, 0.001 GB less fails.
assert.equal(compare(rows,[prospect({capacity:'499.999'})]).candidates.length,0);
assert.equal(compare(rows,proposals,{headroom:79}).candidates.length,0);
assert.equal(compare([source({relocatable:'399.999'})],proposals).candidates.length,0);
assert.equal(compare([source({choice:'keep'})],proposals).candidates.length,0);
assert.equal(compare([source({alternative:false})],proposals).candidates.length,0);
assert.equal(compare([source({enabled:false})],proposals).candidates.length,0);
assert.equal(compare([source({relocatable:''})],proposals).candidates.length,0);
assert.equal(compare([source({used:'800'})],proposals).candidates.length,0);
assert.equal(compare([],proposals).baseline.complete,false);
assert.equal(compare([],proposals).candidates.length,0);
const disabled=compare(rows,[M.blankProspective('nas','p')]);
assert.equal(disabled.prospects[0].status,'excluded');assert.equal(disabled.candidates.length,0);
// Explicit costs are mandatory, including 0, and invalid proposals cannot
// erase an otherwise valid estimate or another valid candidate.
for(const patch of [{capacity:''},{capacity:'0'},{capacity:'1e3'},{capacity:'NaN'},{capacity:'500.0001'},
 {bill:''},{bill:'-1'},{bill:'0.001'},{period:'weekly'},{upfront:''},{upfront:'-100'},{upfront:'1e2'},
 {provider:'device'},{provider:'no-provider'},{name:'x'.repeat(81)}]){
 const q=compare(rows,[prospect(patch),prospect({id:'good'})]);
 assert.equal(q.prospects[0].status,'incomplete',JSON.stringify(patch));
 assert(q.prospects[0].errors.length);
 assert.equal(q.candidates.length,1);assert.equal(q.candidates[0].destination,'good');
 assert.deepEqual(q.baseline,r.baseline);
}
assert.equal(compare(rows,[prospect({bill:'1.01'})],{currency:'JPY'}).prospects[0].status,'incomplete');
assert.equal(compare(rows,[prospect({bill:'1',upfront:'100'})],{currency:'JPY'}).prospects[0].status,'ready');
assert.throws(()=>M.blankProspective('device','pc'));
assert.throws(()=>compare(rows,[prospect({id:'s'})]),/distinct ID/);
assert.throws(()=>compare(rows,[prospect(),prospect()]),/distinct ID/);
assert.throws(()=>compare(rows,[prospect({id:''})]),/distinct ID/);
assert.throws(()=>compare(rows,null),/Invalid prospective/);
assert.throws(()=>compare(rows,Array.from({length:M.maxProspective+1},(_,i)=>prospect({id:'p'+i}))),/Invalid prospective/);
// Existing destination and competing purchases remain independent scenarios;
// no candidate installs more than one prospective destination.
const both=compare([source(),owned()],[prospect(),prospect({id:'cheap',bill:'0',upfront:'10'})],{years:3});
assert.equal(both.candidates.length,3);
assert.equal(both.candidates[0].destination,'d');
assert.equal(both.candidates[0].requiresNewStorage,false);
assert.equal(both.candidates[1].destination,'cheap');
assert.equal(both.candidates[2].destination,'p');
for(const x of both.candidates){
 assert.equal(x.scenario.rows.filter(r=>r.prospective).length,x.requiresNewStorage?1:0);
 assert.equal(x.scenario.totals.reportedUsed,both.baseline.totals.reportedUsed);
 assert.equal(x.scenario.rows.reduce((n,r)=>n+r.proposedUsed,0),x.scenario.totals.reportedUsed);
}
// Independent savings from other owned tiers are retained in both baselines.
const unrelated=owned({receive:false,bill:'12',alternative:true,altCapacity:'4000',altBill:'2'});
const independent=compare([source(),unrelated],proposals,{years:3});
assert.equal(independent.baseline.totals.net[3],36000);
assert.equal(independent.candidates[0].scenario.totals.net[3],44000);
assert.equal(independent.candidates[0].incrementalNet,8000);
const maximum=Array.from({length:M.maxRows},(_,i)=>source({id:'max'+i,bill:'9999999999.99'}));
const large=compare(maximum,[prospect({bill:'9999999999.99',upfront:'9999999999.99'})],{years:5});
assert.equal(large.candidates.length,M.maxRows);
assert(large.candidates.every(q=>Object.values(q.scenario.totals.net).every(Number.isSafeInteger)));
const cancel=compare([source({used:'800',relocatable:'800',altCapacity:'0',altBill:'0',upfront:'25'})],
 [prospect({capacity:'1000',bill:'1',upfront:'150'})]).candidates[0];
assert.equal(cancel.amount,800000);
assert.equal(cancel.scenario.rows[0].proposedCap,0);
assert.equal(cancel.scenario.totals.upfront,17500);
assert.equal(cancel.scenario.totals.net[1],-6700);
// Randomized one-source/one-new-destination fixtures check exact feasibility,
// conservation and economics; input eligibility remains explicit.
let seed=12;const rand=n=>{seed=(seed*1664525+1013904223)>>>0;return seed%n};let checked=0;
for(let i=0;i<300;i++){
 const cap=1000+rand(10000),used=rand(cap+1),altCap=rand(cap+1),headroom=50+rand(51),years=[1,3,5][rand(3)];
 const allowance=rand(used+1),newCap=rand(cap+1)+1,oldBill=rand(100),newBill=rand(100),altBill=rand(100),upfront=rand(500);
 const a=source({capacity:String(cap),used:String(used),bill:String(oldBill),altCapacity:String(altCap),
  altBill:String(altCap===0?0:altBill),relocatable:String(allowance)});
 const p=prospect({capacity:String(newCap),bill:String(newBill),upfront:String(upfront)});
 const res=compare([a],[p],{headroom,years});
 const amount=used*1000-Math.floor(altCap*1000*headroom/100);
 const feasible=amount>0&&amount<=allowance*1000&&amount<=Math.floor(newCap*1000*headroom/100);
 assert.equal(res.candidates.length,feasible?1:0);
 assert.equal(res.baseline.rows.length,1);
 if(!feasible)continue;
 checked++;
 const q=res.candidates[0],s=q.scenario,st=s.totals;
 assert.equal(q.amount,amount);assert.equal(s.rows[0].proposedUsed+s.rows[1].proposedUsed,used*1000);
 assert(s.rows.every(r=>r.proposedUsed*100<=r.proposedCap*headroom));
 assert.equal(st.currentAnnual,oldBill*1200);
 assert.equal(st.proposedAnnual,((altCap===0?0:altBill)+newBill)*1200);
 assert.equal(st.upfront,upfront*100);
 for(const y of [1,3,5])assert.equal(st.net[y],(st.currentAnnual-st.proposedAnnual)*y-st.upfront);
 assert.equal(st.net[years]-res.baseline.totals.net[years],q.incrementalNet);
}
assert(checked>0);
console.log('Prospective storage: explicit opt-in, separate baseline, costs and payback, capacity boundary, invalid entries, comparison ranking, cancellation, and 300 randomized fixtures passed ('+checked+' feasible).');
