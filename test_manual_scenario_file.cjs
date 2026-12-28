const assert=require('node:assert/strict');
const M=require('./prototypes/manual_scenario.js');
const settings={currency:'GBP',region:'PRIVATE_REGION_SENTINEL',years:3,headroom:80};
const source={...M.blankRow('icloud','manual-7'),name:'PRIVATE_ACCOUNT_SENTINEL',capacity:'2000',used:'1200.125',
 bill:'12.99',alternative:true,altCapacity:'1000',altBill:'3.99',altPeriod:'monthly',upfront:'10',relocatable:'500.125'};
const destination={...M.blankRow('disk','manual-12'),name:'/SYNTHETIC/private-path',capacity:'4000',used:'1000',bill:'0',
 receive:true};
const disabled={...M.blankRow('dropbox','manual-20'),enabled:false,capacity:'',bill:'20',period:'annual'};
const prospect={...M.blankProspective('nas','prospective-5'),name:'PRIVATE_DEVICE_SENTINEL',enabled:true,
 capacity:'2000',bill:'0',upfront:'99.99',period:'annual'};
const raw={rows:[source,destination,disabled],prospective:[prospect],settings,keepCurrent:false,selectedId:''};
const compare=x=>M.compareRelocations(x.rows,x.settings,x.prospective);
const options=compare(raw);assert.equal(options.candidates.length,2);
const initialSnapshot=JSON.stringify(raw);
for(const candidate of ['',...options.candidates.map(c=>c.id)])for(const keepCurrent of [false,true]){
 const input={...raw,selectedId:candidate,keepCurrent};
 const text=M.encodeManualScenario(input),doc=JSON.parse(text),reopened=M.decodeManualScenario(text);
 assert.equal(doc.format,M.scenarioFormat);assert.equal(doc.version,1);
 assert.deepEqual(Object.keys(doc).sort(),['format','preview','prospective','rows','settings','version'].sort());
 for(const sentinel of ['PRIVATE_ACCOUNT_SENTINEL','PRIVATE_REGION_SENTINEL','PRIVATE_DEVICE_SENTINEL','/SYNTHETIC/private-path','reportedUsed','proposedUsed','totals','executable','provenance'])
  assert(!text.includes(sentinel),sentinel+' must not be written');
 assert.equal(reopened.settings.region,'');assert.equal(reopened.rows[0].name,'iCloud');assert.equal(reopened.prospective[0].name,'NAS');
 assert.equal(reopened.rows[2].enabled,false);assert.equal(reopened.rows[2].capacity,'');
 assert.equal(reopened.rows[0].used,'1200.125');assert.equal(reopened.rows[0].id,'manual-7');
 assert.deepEqual(reopened.settings,{currency:'GBP',region:'',years:3,headroom:80});
 assert.equal(reopened.selectedId,candidate);assert.equal(reopened.keepCurrent,keepCurrent);
 assert.deepEqual(M.costComparison(compare(reopened),candidate,keepCurrent),M.costComparison(options,candidate,keepCurrent));
 assert.deepEqual(compare(reopened).baseline.totals,options.baseline.totals);
 assert.equal(M.encodeManualScenario(reopened),text,'canonical round trip');
 // Decoding must produce detached, independent mutable inputs for later UI.
 reopened.rows[0].bill='0';reopened.prospective[0].upfront='0';
 assert.equal(M.decodeManualScenario(text).rows[0].bill,'12.99');
}
assert.equal(JSON.stringify(raw),initialSnapshot);
console.log('Scenario file: six round trips, stable selection/no-action, exact recurring and 1/3/5-year costs, omitted labels/region, detached state.');

const good=M.encodeManualScenario({...raw,selectedId:options.candidates[0].id});
function reject(mutator){const d=JSON.parse(good);mutator(d);assert.throws(()=>M.decodeManualScenario(JSON.stringify(d)),/manual estimate|saved|Numeric input|storage entr/i);}
for(const mutate of [
 d=>d.format='connected-audit',d=>d.version=2,d=>d.version='1',d=>delete d.version,
 d=>d.inventory=[],d=>d.rows[0].fileIds=['synthetic-file'],d=>d.rows[0].credentials='fixture only',
 d=>d.rows[0].name='unsafe imported label',d=>d.settings.region='not accepted',
])reject(mutate);
assert.throws(()=>M.decodeManualScenario(good.replace('"version": 1,','"version": 1,"__proto__":{"polluted":true},')));
assert.equal({}.polluted,undefined);
for(const mutate of [
 d=>d.rows[0].id='actual-provider-file-id',d=>d.rows[0].id='manual-0',d=>d.rows[1].id=d.rows[0].id,
 d=>d.prospective[0].id='manual-7',d=>d.rows[0].provider='unknown',d=>d.prospective[0].provider='device',
 d=>d.rows[0].enabled='true',d=>d.rows[0].receive=1,d=>d.rows[0].alternative=null,
 d=>d.rows[0].period='weekly',d=>d.rows[0].choice='force',d=>d.settings.currency='BTC',
 d=>d.settings.headroom=49,d=>d.settings.years=2,d=>d.preview.keepCurrent='false',
 d=>d.preview.selectedId='[ "manual-7", "manual-12", "current" ]',d=>d.preview.selectedId='unknown',
 d=>d.rows[0].relocatable='1',d=>d.preview.executable=true,d=>d.totals={net:99999},
 d=>d.rows=Array.from({length:25},(_,i)=>({...d.rows[0],id:'manual-'+(i+1)})),
 d=>d.prospective=Array.from({length:13},(_,i)=>({...d.prospective[0],id:'prospective-'+(i+1)})),
 d=>d.rows[0].used='-1',d=>d.rows[0].used='1e3',d=>d.rows[0].used='1.2345',d=>d.rows[0].bill='0.001',
 d=>d.rows[0].bill='99999999999',d=>d.rows[0].bill=1,d=>d.rows[0].bill=' 1',d=>d.rows[0].bill='0'.repeat(33),
 d=>d.rows[0]=null,d=>d.rows={},d=>delete d.rows[0].used
])reject(mutate);
for(const input of [null,[],{},'','not JSON','null','[]','{"format":1}', ' '.repeat(M.maxScenarioChars+1)])
 assert.throws(()=>M.decodeManualScenario(input));
for(const invalid of [
 {...raw,inventory:[]},{...raw,rows:[{...source,path:'/synthetic/secret'}]},
 {...raw,prospective:[{...prospect,token:'synthetic-token'}]},
 {...raw,rows:[{...source,used:'1e3'}]}, {...raw,rows:[{...source,id:'untrusted-id'}]},
 {...raw,selectedId:'not a candidate'}, {...raw,settings:{...settings,region:'x'.repeat(61)}}
])assert.throws(()=>M.encodeManualScenario(invalid));
console.log('Scenario file: unsupported versions, connected/sample or extra fields, prototype pollution, malformed input, stale selection, bad identity, precision and range, limits and types rejected.');

// Incomplete or disabled manual fields may be reopened to finish later;
// semantic insufficiency never disappears or produces an estimate.
const draft={rows:[{...source,used:'2001',bill:''},{...destination,enabled:false}],prospective:[{...prospect,upfront:''}],settings,keepCurrent:true,selectedId:''};
const reopened=M.decodeManualScenario(M.encodeManualScenario(draft));
assert.equal(reopened.rows[0].used,'2001');assert.equal(reopened.rows[0].bill,'');
assert.equal(compare(reopened).baseline.complete,false);assert.equal(compare(reopened).baseline.totals,null);
assert.equal(compare(reopened).prospects[0].status,'incomplete');
const empty={rows:[],prospective:[],settings,keepCurrent:false,selectedId:''};
assert.equal(compare(M.decodeManualScenario(M.encodeManualScenario(empty))).baseline.complete,false);
assert.throws(()=>M.encodeManualScenario({...empty,keepCurrent:true}));
const jpy={...empty,settings:{...settings,currency:'JPY'},rows:[{...M.blankRow('device','manual-1'),capacity:'512',used:'200.123',bill:'1000',period:'annual'}]};
assert.deepEqual(compare(M.decodeManualScenario(M.encodeManualScenario(jpy))).baseline.totals,compare(jpy).baseline.totals);
assert.throws(()=>M.encodeManualScenario({...jpy,rows:[{...jpy.rows[0],bill:'1.01'}]}));
const capped={...empty,rows:Array.from({length:M.maxRows},(_,i)=>({...source,id:'manual-'+(i+1)})),
 prospective:Array.from({length:M.maxProspective},(_,i)=>({...prospect,id:'prospective-'+(i+1)}))};
const maxText=M.encodeManualScenario(capped);
assert(maxText.length<M.maxScenarioChars);assert.equal(M.decodeManualScenario(maxText).rows.length,24);
console.log('Scenario file: draft, no-location, JPY, maximum owned/prospective entries and byte-free bounded JSON passed.');

// Seeded, synthetic variations verify serialization is neutral to pricing,
// relocation arithmetic, provider types and input order.
let seed=41;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
for(let i=0;i<80;i++){
 const sourceCase={...source,used:String(1000+rand(900)),bill:String(rand(100)),relocatable:'900',altBill:String(rand(10)),upfront:String(rand(250)),choice:['auto','keep','alternative'][rand(3)]};
 const targetCase={...destination,used:String(rand(3900)),bill:String(rand(20)),period:rand(2)?'annual':'monthly',receive:!!rand(2)};
 const newCase={...prospect,enabled:!!rand(2),capacity:String(1000+rand(5000)),upfront:String(rand(200))};
 const state={rows:rand(2)?[sourceCase,targetCase]:[targetCase,sourceCase],prospective:[newCase],
  settings:{...settings,years:[1,3,5][rand(3)],headroom:50+rand(51)},selectedId:'',keepCurrent:!!rand(2)};
 const before=compare(state);
 state.selectedId=before.candidates[rand(before.candidates.length||1)]?.id||'';
 const decoded=M.decodeManualScenario(M.encodeManualScenario(state)),after=compare(decoded);
 assert.deepEqual(after.baseline.totals,before.baseline.totals);
 assert.deepEqual(M.costComparison(after,decoded.selectedId,decoded.keepCurrent),M.costComparison(before,state.selectedId,state.keepCurrent));
 assert.deepEqual(after.candidates.map(c=>[c.id,c.incrementalNet]),before.candidates.map(c=>[c.id,c.incrementalNet]));
}
console.log('Scenario file: 80 seeded aggregate permutations preserve evaluated costs and candidate identities.');
