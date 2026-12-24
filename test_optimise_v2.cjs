const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync('prototypes/optimise_v2.html','utf8');
const script=html.split('<script>')[1].split('</script>')[0];
new Function(script);
const model=vm.runInNewContext(script.split('// MODEL START')[1].split('// MODEL END')[0].split('\n').slice(1).join('\n')+'\n({defaultAccounts,filesFor,solve,total,tierOptions,nasCapacity,transferEstimate,objectCost,restoreCost,nasBuildCost,objectCatalog,heat,portfolioCandidates,pickPortfolio,netCost,setupCost})');
const accounts=model.defaultAccounts(),base={age:12,util:.7,copies:2,order:'size'};
function validate(accounts,p,o){
 if(!p)return;
 let original=accounts.filter(a=>a.kind==='cloud').flatMap(model.filesFor);
 let ledger=new Map();
 for(let a of p.rows){
  let limit=a.kind==='cloud'?Math.floor(a.planCap*o.util):a.cap;
  assert(model.total(a.files)<=limit,'capacity exceeded '+a.id);
  for(let f of a.files){if(!ledger.has(f.id))ledger.set(f.id,[]);ledger.get(f.id).push(a)}
 }
 for(let f of original){
  let locations=ledger.get(f.id);
  assert(locations?.length,'file lost '+f.id);
  const cloud=locations.filter(a=>a.kind==='cloud'),disk=locations.filter(a=>a.kind==='disk');
  assert(cloud.length===1&&disk.length===0||cloud.length===0&&disk.length===o.copies,'bad placement '+f.id);
  assert.equal(new Set(locations.map(a=>a.id)).size,locations.length);
  if(f.fixed||f.age<o.age)assert.equal(cloud[0]?.id,f.source);
 }
 let uniqueArchive=original.filter(f=>ledger.get(f.id)[0].kind==='disk');
 assert.equal(model.total(uniqueArchive),p.archived);
 assert.equal(p.archiveMoves.reduce((s,m)=>s+m.file.size,0),p.archived*o.copies);
 assert.equal(p.before-p.after,p.saving);
 assert.equal(p.after,p.rows.reduce((s,a)=>s+a.planCost,0));
 for(let a of accounts.filter(a=>a.kind==='disk'))assert(p.rows.find(x=>x.id===a.id).files.some(f=>f.id===a.id+'-fixed')||a.used===0);
}
const p=model.solve(accounts,base);
assert.equal(p.saving,1801);assert.equal(p.archived,2944);assert.equal(p.saving*12,21612);
validate(accounts,p,base);
for(let age of [0,12,60])for(let util of [.35,.5,.65,.8,.95])for(let copies of [1,2])for(let order of ['size','oldest']){
 const o={age,util,copies,order};validate(accounts,model.solve(accounts,o),o)
}
const zero=model.solve(accounts,{...base,goal:0}),mid=model.solve(accounts,{...base,goal:1000}),high=model.solve(accounts,{...base,goal:1800});
assert(zero.archived+zero.moved<mid.archived+mid.moved);assert(mid.archived+mid.moved<high.archived+high.moved);
assert.equal(mid.rows.find(a=>a.id==='dropbox').planCap,3000);
assert.equal(high.rows.find(a=>a.id==='dropbox').planCap,2000);
const pinned=accounts.map(a=>a.id==='dropbox'?{...a,pin:'3000:1999'}:a);
const lockedPlan=model.solve(pinned,{...base,goal:1800});assert.equal(lockedPlan.rows.find(a=>a.id==='dropbox').planCap,3000);validate(pinned,lockedPlan,base);
assert.equal(model.solve(accounts.map(a=>a.id==='icloud'?{...a,pin:'50:99'}:a),base),null);
assert(model.tierOptions(accounts.find(a=>a.id==='icloud')).some(t=>t.cap===12000&&t.cost===5999));
const one=accounts.filter(a=>a.id!=='archive');const onePlan=model.solve(one,base);validate(one,onePlan,base);assert(!onePlan||onePlan.archived===0);validate(one,model.solve(one,{...base,copies:1}),{...base,copies:1});
assert.equal(model.solve(accounts,{...base,util:.01}),null);
assert.equal(model.solve(accounts.filter(a=>a.kind==='disk'),base),null);
console.log('Optimise V2: default annual saving, 60 scenario combinations, capacity, protected files, unique originals, copy independence, tier cost and infeasible cases passed.');
const maxSavings=model.solve(accounts,{...base,balance:0});
const maxCloud=model.solve(accounts,{...base,balance:100});
assert(maxCloud.saving>0);assert(maxCloud.archived<=maxSavings.archived);
console.log('Savings endpoint',maxSavings.saving,maxSavings.archived,'Cloud endpoint',maxCloud.saving,maxCloud.archived,maxCloud.rows.filter(a=>a.kind==='cloud').map(a=>[a.id,a.planCap]));
assert.equal(model.nasCapacity([4000,4000],'mirror'),4000);
assert.equal(model.nasCapacity([4000,8000],'pool'),12000);
assert.equal(model.nasCapacity([0,0],'mirror'),0);
const activated=accounts.map(a=>a.current?{...a,enabled:true}:a);
const devicePlan=model.solve(activated,{...base,balance:50});
assert(devicePlan);assert(model.total(devicePlan.rows.find(a=>a.current).files)<=750);
const originalIds=activated.flatMap(model.filesFor).map(f=>f.id);for(const id of originalIds)assert(devicePlan.rows.some(a=>a.files.some(f=>f.id===id)),id);
assert(model.transferEstimate(maxSavings,accounts,20,20,80).hours>0);
assert.equal(model.transferEstimate(maxSavings,accounts,0,20,80),null);
assert.equal(model.nasBuildCost(36499,[0,0],[4000,4000]),88497);
assert.equal(model.nasBuildCost(36499,[0,0],[8000,8000]),120497);
assert.equal(model.nasBuildCost(0,[4000,0],[4000,4000]),25999);
assert.equal(model.objectCost('glacier',4000),396);
assert.equal(model.objectCost('wasabi',200),799);
assert.equal(model.restoreCost('r2',1000,4000),1000);
assert.equal(model.restoreCost('glacier',1000,4000),9250);
const offsite={id:'cold',name:'AWS Glacier Deep Archive',kind:'object',provider:'glacier',cap:4000,used:0,fixed:0,cost:0,color:'#638bac'};
const hybrid=model.solve([...accounts,offsite],{...base,balance:0,archiveCloud:true,archiveTarget:'cold'});
assert(hybrid&&hybrid.archived>0);
let remote=hybrid.rows.find(a=>a.id==='cold');
assert.equal(model.total(remote.files),hybrid.archived);
assert.equal(remote.planCost,model.objectCost('glacier',hybrid.archived));
assert.equal(hybrid.after,hybrid.rows.reduce((s,a)=>s+a.planCost,0));
for(const f of remote.files){assert(!f.fixed&&f.age>=base.age);const local=hybrid.rows.filter(a=>a.kind==='disk'&&a.files.some(x=>x.id===f.id));assert.equal(local.length,1)}
assert.equal(hybrid.archiveMoves.length,remote.files.length*2);
console.log('NAS compatible bundle pricing and metered offsite archive copy checks passed.');

const heatAccounts=[...accounts,offsite];
const optsHeat={...base,order:'heat',balance:0,archiveCloud:true,archiveTarget:'cold'};
const scenarios=[[1,0,0],[.30,.25,.45],[0,0,1],[0,1,0],[.2,.2,.6]];
let heatPlans=scenarios.map(weights=>model.solve(heatAccounts,{...optsHeat,weights,copies:weights[1]===1?3:2}));
for(let i=0;i<heatPlans.length;i++){
 const p=heatPlans[i];assert(p,'heat plan missing');let expected=scenarios[i][1]===1?3:2;
 for(const a of p.rows)assert(model.total(a.files)<=(a.kind==='cloud'?Math.floor(a.planCap*base.util):a.cap));
 for(const f of accounts.filter(a=>a.kind==='cloud').flatMap(model.filesFor)){
  let locations=p.rows.filter(a=>a.files.some(x=>x.id===f.id));
  assert(locations.length,'lost heat item');
  let online=locations.some(a=>a.kind==='cloud');
  if(!online){assert(['cold','deep'].includes(model.heat(f)));assert.equal(locations.length,expected);assert.equal(locations.filter(a=>a.kind==='object').length,1)}
  if(f.fixed||f.age<base.age||['hot','unknown'].includes(model.heat(f)))assert.equal(locations[0].id,f.source);
 }
 assert.equal(p.after,p.rows.reduce((n,a)=>n+a.planCost,0));
}
assert(heatPlans[2].archived<=heatPlans[0].archived);
assert(heatPlans[0].saving>=heatPlans[2].saving);
assert.equal(model.heat({age:100,accessMonths:0,accessCount:4}),'hot');
assert.equal(model.heat({age:100,accessMonths:null}),'unknown');
const remoteOnly=model.solve(heatAccounts,{...optsHeat,copies:1,weights:[1,0,0]});
assert(remoteOnly&&remoteOnly.archiveMoves.every(m=>m.to==='cold'));
console.log('Triangle heat policy: five weight positions, three-copy protection, cloud-only override, meaningful access and missing history passed.');

const portfolio=model.portfolioCandidates(accounts,{age:12,util:.7,order:'heat'});
assert(portfolio.length>100);
const local=model.pickPortfolio(portfolio,[1,0,0],3,'saving'),optimal=model.pickPortfolio(portfolio,[.3,.25,.45],3,'recommended'),onlinePlan=model.pickPortfolio(portfolio,[.15,0,.85],3,'speed'),safePlan=model.pickPortfolio(portfolio,[0,1,0],3,'safe');
assert(local.saving>optimal.saving&&optimal.saving>onlinePlan.saving);
assert.equal(local.offsite,false);assert(optimal.offsite);
assert(onlinePlan.online>optimal.online);
assert.equal(onlinePlan.rows.find(a=>a.id==='gdrive').planCap,5000);
assert.equal(safePlan.copies,3);
assert(!local.accounts.some(a=>a.autoSuggested));
assert(optimal.accounts.some(a=>a.provider==='glacier'));
for(const p of portfolio){
 if(p.route==='hold'){assert(p.unmet.length);assert.equal(model.netCost(p,1),0);continue}
 const ledger=new Map();
 for(const a of p.rows){
  assert(model.total(a.files)<=(a.kind==='cloud'?Math.floor(a.planCap*.7):a.cap),'portfolio capacity');
  for(const f of a.files){if(!ledger.has(f.id))ledger.set(f.id,[]);ledger.get(f.id).push(a)}
 }
 for(const f of accounts.filter(a=>a.kind==='cloud').flatMap(model.filesFor)){
  let loc=ledger.get(f.id);assert(loc?.length);
  assert.equal(new Set(loc.map(a=>a.id)).size,loc.length);
  if(loc.some(a=>a.kind==='cloud'))assert.equal(loc.length,1);
  else {assert.equal(loc.length,p.copies);assert(['cold','deep'].includes(model.heat(f)))}
 }
 assert.equal(p.after,p.rows.reduce((n,a)=>n+a.planCost,0));
 assert.equal(p.hardware,p.accounts.filter(a=>a.kind==='disk').reduce((n,a)=>n+(a.acquisition||0),0));
 assert(p.accounts.filter(a=>a.autoSuggested).every(a=>p.moves.concat(p.archiveMoves).some(m=>m.to===a.id)));
}
const noDisks=model.portfolioCandidates(accounts.filter(a=>a.kind!=='disk'),{age:12,util:.7,order:'heat'});
const buyLocal=model.pickPortfolio(noDisks,[1,0,0],3,'saving'),buyHybrid=model.pickPortfolio(noDisks,[.3,.25,.45],3,'recommended');
const short=model.pickPortfolio(noDisks,[1,0,0],1,'saving');
const long=model.pickPortfolio(noDisks,[1,0,0],5,'saving');
const zeroCapex=model.pickPortfolio(noDisks,[1,0,0],1,'saving',{noHardware:true});
const single=model.pickPortfolio(noDisks,[1,0,0],1,'saving',{allowSingle:true,noHardware:true});
console.log('No existing disks:',...[short,buyLocal,long,zeroCapex,single].map(p=>[p.route,p.hardware,p.saving,model.netCost(p,1),model.netCost(p,5)]));
assert.equal(short.hardware,0);assert.equal(zeroCapex.hardware,0);
assert(model.netCost(short,1)>=0);
assert(model.netCost(long,5)>=model.netCost(short,5));
assert(!short.archived||short.copies>=2);
assert(single.archived&&single.copies===1&&single.route==='remote');
assert(model.netCost(single,1)>model.netCost(short,1));
assert(noDisks.some(p=>p.route==='cloudpair'&&p.archived&&p.archiveMoves.every(m=>m.to==='auto-glacier'||m.to==='auto-b2')));
for(const y of [1,3,5]){const best=model.pickPortfolio(noDisks,[1,0,0],y,'saving');assert.equal(model.netCost(best,y),Math.max(...noDisks.filter(p=>!p.archived||p.copies>=2).map(p=>model.netCost(p,y))))}
const noGoogle=model.portfolioCandidates(accounts.filter(a=>a.provider!=='gdrive'),{age:12,util:.7,order:'heat'});assert(noGoogle.some(p=>p.accounts.some(a=>a.id==='auto-google')));
const mac=accounts.find(a=>a.current),macFiles=model.filesFor(mac);assert(model.total(macFiles.filter(f=>model.heat(f)==='hot'))>200);
const macOn=accounts.map(a=>a.current?{...a,enabled:true}:a);assert(model.portfolioCandidates(macOn,{age:12,util:.7,order:'heat'}).some(p=>model.total(p.rows.find(a=>a.current).files)<=750));
console.log('Portfolio: local, optimal, accessible, three-copy, new Google, purchase trade-off, per-file conservation and active Mac heat checks passed.');
