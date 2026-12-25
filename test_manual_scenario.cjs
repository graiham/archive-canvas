const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const M=require('./prototypes/manual_scenario.js');
const row=(id,fields={})=>({...M.blankRow('icloud',id),capacity:'2000',used:'800',bill:'9.99',...fields});
const evaluate=(rows,opts)=>M.evaluate(rows,{currency:'GBP',years:1,headroom:80,...opts});
assert.equal(evaluate([]).totals,null);
assert.equal(evaluate([M.blankRow('disk','a')]).complete,false);
assert.equal(evaluate([row('a')]).totals.currentAnnual,11988);
assert.equal(evaluate([row('a')]).totals.annualSaving,0);
assert.equal(evaluate([row('a')]).rows[0].provenance,'manual');
assert.equal(evaluate([row('a',{used:'123.456',period:'annual',bill:'120.01'})]).totals.reportedUsed,123456);
assert.equal(evaluate([row('a',{period:'annual',bill:'120.01'})]).totals.currentAnnual,12001);
for(const change of [{used:'2000.001'},{capacity:'0'},{used:'NaN'},{used:'1e3'},{used:'0.0001'},{bill:''},{bill:'1.001'},{bill:'-1'},{period:'weekly'},{capacity:'Infinity'},{capacity:'99999999999'}]){
 const invalid=evaluate([row('a'),row('b',change)]);
 assert.equal(invalid.complete,false,JSON.stringify(change));assert.equal(invalid.totals,null);
}
assert.equal(evaluate([row('a'),row('b',{enabled:false,bill:''})]).totals.count,1);
const alt={alternative:true,altCapacity:'1000',altBill:'2.99',altPeriod:'monthly',upfront:'100'};
const short=evaluate([row('a',alt)]);
assert.equal(short.rows[0].selected,false);
assert.equal(short.rows[0].alternative.net,-1600);
const long=evaluate([row('a',alt)],{years:3});
assert.equal(long.rows[0].selected,true);
assert.equal(long.totals.annualSaving,8400);
assert.equal(long.totals.upfront,10000);
assert.deepEqual(long.totals.net,{1:-1600,3:15200,5:32000});
assert.equal(long.totals.breakEvenMonths,10000*12/8400);
assert.equal(evaluate([row('a',alt)],{years:5,headroom:75}).rows[0].selected,false);
assert.equal(evaluate([row('a',{...alt,used:'1000.001',choice:'alternative'})],{headroom:100}).rows[0].alternative.fits,false);
assert.equal(evaluate([row('a',{...alt,choice:'alternative'})]).totals.net[1],-1600);
assert.equal(evaluate([row('a',{...alt,choice:'keep'})],{years:5}).totals.net[5],0);
const cancel=evaluate([row('a',{used:'0',alternative:true,altCapacity:'0',altBill:'0',altPeriod:'annual'})]);
assert.equal(cancel.rows[0].proposedCap,0);assert.equal(cancel.totals.net[1],11988);
assert.equal(evaluate([row('a',{used:'1',alternative:true,altCapacity:'0',altBill:'0'})]).rows[0].selected,false);
assert.equal(evaluate([row('a',{used:'0',alternative:true,altCapacity:'0',altBill:'1'})]).complete,false);
assert.equal(evaluate([row('a',{...alt,altBill:''})]).complete,false);
assert.equal(evaluate([row('a',{...alt,upfront:''})]).totals.upfront,0);
assert.equal(evaluate([row('a',{bill:'1000'})],{currency:'JPY'}).totals.currentAnnual,12000);
assert.equal(evaluate([row('a',{bill:'1000.01'})],{currency:'JPY'}).complete,false);
assert.equal(evaluate([row('a')],{region:' UK '}).region,'UK');assert.throws(()=>evaluate([row('a')],{region:'x'.repeat(61)}));
assert.throws(()=>evaluate([row('a')],{currency:'ZZZ'}));assert.throws(()=>evaluate([row('a')],{years:2}));
assert.throws(()=>evaluate([row('a'),row('a')]));assert.throws(()=>evaluate(Array.from({length:25},(_,i)=>row(i))));
assert.equal(evaluate([row('a',{bill:'9999999999.99'})]).complete,true);
const big=evaluate(Array.from({length:24},(_,i)=>row(i,{bill:'9999999999.99',alternative:true,altCapacity:'2000',altBill:'0'})),{years:5});
assert(Number.isSafeInteger(big.totals.net[5]));
console.log('Manual estimate model: empty/invalid states, decimal units, monthly/annual bills, currency, safe bounds, exclusions, no-action, capacity/headroom, zero-capacity alternative, horizon, upfront cost, payback passed.');

// Exercise the actual page script with a minimal DOM double. This verifies
// state transitions, not browser layout, visual rendering or accessibility.
const html=fs.readFileSync('prototypes/manual_storage.html','utf8');
const script=html.split('<script>')[1].split('</script>')[0];
new Function(script);
assert.match(html,/Manual inputs stay on this page in memory/);
assert.match(html,/No account access, scans/);
assert(!/\b(fetch\(|localStorage\.|sessionStorage\.|XMLHttpRequest\b)/.test(script));
class Element{
 constructor(type='text'){this.type=type;this.value='';this.textContent='';this.style={};this.children=[];this.listeners={};this._classes=new Set();this.classList={toggle:(k,on)=>on?this._classes.add(k):this._classes.delete(k)}}
 append(...items){this.children.push(...items)}
 replaceChildren(...items){this.children=items;this.value=items[0]?.value??''}
 addEventListener(k,fn){this.listeners[k]=fn}
 fire(k='input'){this.listeners[k]?.()}
 focus(){this.focused=true}
 remove(){this.removed=true}
}
function card(){
 const c=new Element(),fields=new Map(),roles=new Map();
 for(const key of ['enabled','name','capacity','used','bill','period','alternative','altCapacity','altBill','altPeriod','upfront','choice','relocatable','receive']){
  const e=new Element(['enabled','alternative','receive'].includes(key)?'checkbox':'text');e.dataset={field:key};fields.set(key,e);
 }
 for(const role of ['provider','remove','currentFill','currentAmount','proposedFill','proposedAmount','target','alternativeFields','status','alternativeCost'])roles.set(role,new Element());
 const currencies=[new Element(),new Element(),new Element()];
 c.querySelector=s=>{const m=/\[data-(role|field)="([^"]+)"\]/.exec(s);return m[1]==='role'?roles.get(m[2]):fields.get(m[2])};
 c.querySelectorAll=s=>s==='[data-field]'?[...fields.values()]:currencies;
 c.field=key=>fields.get(key);c.role=key=>roles.get(key);
 return c;
}
const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id)};
$('provider').value='icloud';$('horizon').value='1';$('headroom').value='80';
$('storageTemplate').content={firstElementChild:{cloneNode:()=>card()}};
const ctx=vm.createContext({ManualScenario:M,document:{getElementById:$},Option:function(label,value){this.label=label;this.value=value},Intl});
vm.runInContext(script,ctx);
assert.equal($('netTotal').textContent,'—');
$('add').onclick();
const first=$('workspace').children[0];
assert($('currency').disabled);assert.equal($('empty').hidden,true);assert(first.field('capacity').focused);
assert.equal($('before').textContent,'—');
function set(key,value){const el=first.field(key);if(el.type==='checkbox')el.checked=value;else el.value=value;el.fire()}
set('capacity','2000');set('used','800');set('bill','9.99');
const money=n=>new Intl.NumberFormat(undefined,{style:'currency',currency:'GBP'}).format(n);
assert.equal($('before').textContent,money(9.99));
$('region').value='UK';$('region').fire();assert.match($('estimateStatus').textContent,/GBP · UK/);
assert.equal(first.role('currentFill').style.height,'40%');
set('alternative',true);set('altCapacity','1000');set('altBill','2.99');set('upfront','100');
assert.equal($('netTotal').textContent,money(0));
$('horizon').value='3';$('horizon').fire();
assert.equal($('netTotal').textContent,money(152));
assert.equal(first.role('proposedFill').style.height,'80%');
set('used','2001');assert.equal($('netTotal').textContent,'—');
set('enabled',false);assert.equal($('netTotal').textContent,'—');
set('used','800');set('enabled',true);assert.equal($('netTotal').textContent,money(152));
first.role('remove').onclick();assert.equal($('currency').disabled,false);assert.equal($('empty').hidden,false);assert.equal($('netTotal').textContent,'—');
console.log('Manual estimate UI: fresh state, valid edits, current/proposed capacity, horizon, invalidation, exclusion, removal and currency lock passed (mock DOM).');
// Cross-storage UI: selection previews two affected cylinders and never
// changes the baseline. Changing an input can invalidate the selection.
$('provider').value='icloud';$('add').onclick();
const src=$('workspace').children.at(-1);
$('provider').value='disk';$('add').onclick();
const dst=$('workspace').children.at(-1);
function edit(c,key,value){const e=c.field(key);if(e.type==='checkbox')e.checked=value;else e.value=value;e.fire()}
for(const [key,value] of Object.entries({capacity:'2000',used:'1200',bill:'10',alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500'}))edit(src,key,value);
for(const [key,value] of Object.entries({capacity:'4000',used:'1000',bill:'0',receive:true}))edit(dst,key,value);
$('horizon').value='1';$('horizon').fire();
assert.equal($('whatIf').hidden,false);
assert.equal($('relocation').children.length,2);
assert.equal($('relocation').value,'');
assert.equal($('netTotal').textContent,money(0));
$('relocation').value=$('relocation').children[1].value;$('relocation').fire();
assert.equal($('netTotal').textContent,money(84));
assert.equal(src.role('currentFill').style.height,'60%');
assert.equal(src.role('proposedFill').style.height,'80%');
assert.equal(dst.role('currentFill').style.height,'25%');
assert.equal(dst.role('proposedFill').style.height,'35%');
assert.match($('estimateStatus').textContent,/Hypothetical reassignment only/);
edit(dst,'receive',false);
assert.equal($('relocation').value,'');
assert.equal($('netTotal').textContent,money(0));
assert.match($('relocationStatus').textContent,/Reverted to no relocation/);
assert.equal(src.role('proposedFill').style.height,'60%');
console.log('Manual relocation UI: explicit selection, projected fills, unchanged baseline and opt-out invalidation passed (mock DOM).');
