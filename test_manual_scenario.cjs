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
 append(...items){for(const item of items)if(item instanceof Element)item.parent=this;this.children.push(...items)}
 replaceChildren(...items){this.children=[];this.append(...items);this.value=items[0]?.value??''}
 addEventListener(k,fn){this.listeners[k]=fn}
 fire(k='input'){this.listeners[k]?.()}
 focus(){this.focused=true}
 remove(){this.removed=true;if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this)}
}
function card(isProspective=false){
 const c=new Element(),fields=new Map(),roles=new Map();
 const keys=isProspective?['enabled','name','capacity','bill','period','upfront']:['enabled','name','capacity','used','bill','period','alternative','altCapacity','altBill','altPeriod','upfront','choice','relocatable','receive'];
 for(const key of keys){
  const e=new Element(['enabled','alternative','receive'].includes(key)?'checkbox':'text');e.dataset={field:key};fields.set(key,e);
 }
 for(const role of (isProspective?['provider','remove','proposedFill','proposedAmount','target','status','quoteCost']:['provider','remove','currentFill','currentAmount','proposedFill','proposedAmount','target','alternativeFields','status','alternativeCost']))roles.set(role,new Element());
 const currencies=[new Element(),new Element(),new Element()];
 c.querySelector=s=>{const m=/\[data-(role|field)="([^"]+)"\]/.exec(s);return m[1]==='role'?roles.get(m[2]):fields.get(m[2])};
 c.querySelectorAll=s=>s==='[data-field]'?[...fields.values()]:currencies;
 c.field=key=>fields.get(key);c.role=key=>roles.get(key);
 return c;
}
const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id)};
$('provider').value='icloud';$('horizon').value='1';$('headroom').value='80';
$('storageTemplate').content={firstElementChild:{cloneNode:()=>card()}};
$('prospectiveTemplate').content={firstElementChild:{cloneNode:()=>card(true)}};
const ctx=vm.createContext({ManualScenario:M,document:{getElementById:$},Option:function(label,value){this.label=label;this.value=value},Intl});
vm.runInContext(script,ctx);
assert.equal($('netTotal').textContent,'—');
assert.equal($('previewMode').hidden,true);assert.equal($('keepCurrent').disabled,true);
assert.equal($('costComparison').hidden,true);assert.equal($('currentCost1').textContent,'—');
assert.equal($('prospectivePanel').hidden,true);assert.equal($('addProspective').disabled,true);
assert.equal($('provider').value,'device');
$('provider').value='icloud';$('next').onclick();
assert.equal($('chooseStep').hidden,true);assert.equal($('detailsStep').hidden,false);
assert.match($('draftTitle').textContent,/iCloud/);
assert($('draftCapacity').focused);assert($('currency').disabled);
$('add').onclick();assert.match($('draftError').textContent,/Capacity/);
assert.equal($('workspace').children.length,0);assert.equal($('netTotal').textContent,'—');
$('draftCapacity').value='2000';$('draftUsed').value='2001';$('draftBill').value='9.99';
$('add').onclick();assert.match($('draftError').textContent,/greater than capacity/);
assert.equal($('workspace').children.length,0);
$('draftUsed').value='800';$('draftName').value='Personal iCloud';$('add').onclick();
const first=$('workspace').children[0];
assert.equal(first.field('name').value,'Personal iCloud');
assert($('currency').disabled);assert.equal($('empty').hidden,true);
assert.equal($('detailsStep').hidden,true);assert.equal($('chooseStep').hidden,false);
assert.equal($('provider').value,'device');assert.equal($('review').hidden,false);
assert.equal($('draftCapacity').value,'');
assert.equal(first.field('capacity').value,'2000');
assert.equal(first.field('used').value,'800');
assert.equal(first.field('bill').value,'9.99');
function set(key,value){const el=first.field(key);if(el.type==='checkbox')el.checked=value;else el.value=value;el.fire()}
set('capacity','2000');set('used','800');set('bill','9.99');
const money=n=>new Intl.NumberFormat(undefined,{style:'currency',currency:'GBP'}).format(n);
assert.equal($('before').textContent,money(9.99));
assert.equal($('costComparison').hidden,false);assert.equal($('currentCost1').textContent,money(119.88));
assert.equal($('selectedCost1').textContent,money(119.88));assert.equal($('currentPayback').textContent,'Baseline');
// A draft is not part of the scenario, and cancelling it leaves saved rows.
$('provider').value='gdrive';$('next').onclick();
assert.equal($('review').hidden,true);assert.match($('setupProgress').textContent,/Draft is not included/);
$('draftCapacity').value='500';$('draftUsed').value='200';$('draftBill').value='8';
assert.equal($('before').textContent,money(9.99)); // even a valid draft is not committed
$('review').onclick();assert.equal($('detailsStep').hidden,false);
$('draftUsed').value='';$('add').onclick();
assert.equal($('before').textContent,money(9.99));assert.equal($('workspace').children.length,1);
$('cancelDraft').onclick();assert.equal($('detailsStep').hidden,true);assert.equal($('draftCapacity').value,'');
assert.equal($('review').hidden,false);assert.equal($('before').textContent,money(9.99));
$('review').onclick();assert.equal($('setup').hidden,true);assert.equal($('openSetup').hidden,false);assert($('estimateSummary').focused);
$('openSetup').onclick();assert.equal($('setup').hidden,false);assert.equal($('openSetup').hidden,true);
assert.equal($('before').textContent,money(9.99));
$('region').value='UK';$('region').fire();assert.match($('estimateStatus').textContent,/GBP · UK/);
assert.equal(first.role('currentFill').style.height,'40%');
set('alternative',true);set('altCapacity','1000');set('altBill','2.99');set('upfront','100');
assert.equal($('netTotal').textContent,money(0));
$('horizon').value='3';$('horizon').fire();
assert.equal($('netTotal').textContent,money(152));
assert.equal(first.role('proposedFill').style.height,'80%');
// The global switch overrides even a forced local alternative, keeping inputs
// and the best modeled alternatives available for comparison.
set('choice','alternative');
function keepPreview(value){$('keepCurrent').checked=value;$('keepCurrent').fire()}
assert.equal($('previewMode').hidden,false);
keepPreview(true);
assert.equal(first.role('proposedFill').style.height,'40%');
assert.equal(first.role('currentAmount').textContent,first.role('proposedAmount').textContent);
assert.equal(first.field('altCapacity').value,'1000');assert.equal(first.field('choice').value,'alternative');
assert.equal($('before').textContent,$('after').textContent);
assert.equal($('upfront').textContent,money(0));assert.equal($('netTotal').textContent,money(0));
for(const y of [1,3,5]){
 assert.equal($('net'+y).textContent,money(0));
 assert.equal($('selectedCost'+y).textContent,$('currentCost'+y).textContent);
}
assert.match($('estimateStatus').textContent,/Keep current preview/);
assert.equal($('selectedPayback').textContent,'Baseline');assert.equal($('breakEven').textContent,'Not applicable');
assert.equal($('selectedCostRoute').textContent,'No changes');
assert.equal($('ownedSaving3').textContent,'+'+money(152)+' saved');
set('altBill','');assert.equal($('netTotal').textContent,'—');assert.equal($('costComparison').hidden,true);
set('altBill','2.99');assert.equal($('netTotal').textContent,money(0));
keepPreview(false);
assert.equal(first.role('proposedFill').style.height,'80%');assert.equal($('netTotal').textContent,money(152));
set('choice','auto');

set('used','2001');assert.equal($('netTotal').textContent,'—');
set('enabled',false);assert.equal($('netTotal').textContent,'—');
set('used','800');set('enabled',true);assert.equal($('netTotal').textContent,money(152));
first.role('remove').onclick();assert.equal($('currency').disabled,false);assert.equal($('empty').hidden,false);assert.equal($('netTotal').textContent,'—');
$('currency').value='JPY';$('currency').fire();assert.equal($('draftBill').step,1);
$('provider').value='nas';$('next').onclick();assert.equal($('draftCurrency').textContent,'JPY');
$('draftCapacity').value='4000';$('draftUsed').value='1000';$('draftBill').value='0.01';$('add').onclick();
assert.match($('draftError').textContent,/whole number/);
$('cancelDraft').onclick();assert.equal($('currency').disabled,false);
$('currency').value='GBP';$('currency').fire();assert.equal($('draftBill').step,0.01);
console.log('Guided setup: explicit provider, draft validation, preserved totals, cancel/review/reopen, currency precision and no automatic additions passed (mock DOM).');
console.log('Manual estimate UI: fresh state, valid edits, current/proposed capacity, horizon, invalidation, exclusion, removal and currency lock passed (mock DOM).');
// Cross-storage UI: selection previews two affected cylinders and never
// changes the baseline. Changing an input can invalidate the selection.
function guidedAdd(provider,capacity,used,bill,period='monthly'){
 $('provider').value=provider;$('next').onclick();
 $('draftCapacity').value=capacity;$('draftUsed').value=used;$('draftBill').value=bill;$('draftPeriod').value=period;
 $('add').onclick();return $('workspace').children.at(-1);
}
const src=guidedAdd('icloud','2000','1200','10');
const dst=guidedAdd('disk','4000','1000','0');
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

const same=guidedAdd('icloud','500','100','120','annual');
assert.equal(same.role('provider').textContent,'iCloud');
assert.equal(same.field('period').value,'annual');assert.equal($('before').textContent,money(20));
assert.equal($('provider').value,'device');
$('provider').value='nas';$('next').onclick();$('draftName').value='Test NAS';$('draftCapacity').value='8000';
same.role('remove').onclick();src.role('remove').onclick();dst.role('remove').onclick();
assert.equal($('setup').hidden,false);assert.equal($('detailsStep').hidden,false);
assert.equal($('draftCapacity').value,'8000');assert.equal($('draftName').value,'Test NAS');
assert.equal($('currency').disabled,true);assert.equal($('netTotal').textContent,'—');
$('cancelDraft').onclick();assert.equal($('currency').disabled,false);assert.equal($('review').hidden,true);
// Proposed storage UI: no purchase is assumed, even if the quote is valid.
// A single owned source is sufficient for the optional comparison.
const newSource=guidedAdd('icloud','2000','1200','10');
for(const [key,value] of Object.entries({alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500'}))edit(newSource,key,value);
assert.equal($('prospectivePanel').hidden,false);assert.equal($('whatIf').hidden,true);
$('prospectiveProvider').value='disk';$('addProspective').onclick();
const proposal=$('prospectiveWorkspace').children[0];
assert.equal(proposal.field('enabled').checked,false);
assert.equal($('workspace').children.length,1);
assert.equal($('whatIf').hidden,false);
assert.equal(proposal.role('proposedAmount').textContent,'Not selected');
assert.equal($('before').textContent,money(10));assert.equal($('netTotal').textContent,money(0));
edit(proposal,'enabled',true);assert.match(proposal.role('status').textContent,/New capacity/);
assert(proposal.role('status')._classes.has('error'));
assert.equal($('relocation').children.length,1);
assert.equal($('netTotal').textContent,money(0));
for(const [key,value] of Object.entries({name:'New drive',capacity:'500',bill:'2',period:'monthly',upfront:'100'}))edit(proposal,key,value);
assert.equal($('relocation').children.length,2);
assert.equal($('relocation').value,'');
assert.match($('relocation').children[0].label,/No relocation or new storage/);
assert.match($('relocation').children[1].label,/New drive.*new storage/);
assert.match(proposal.role('quoteCost').textContent,/500 GB/);
assert.match(proposal.role('status').textContent,/Feasible capacity-only/);
assert.equal($('netTotal').textContent,money(0));
assert.equal(proposal.role('proposedFill').style.height,'0%');
$('relocation').value=$('relocation').children[1].value;$('relocation').fire();
assert.equal($('before').textContent,money(10));
assert.equal($('after').textContent,money(5));
assert.equal($('upfront').textContent,money(100));
assert.equal($('net1').textContent,money(-40));assert.equal($('net3').textContent,money(80));assert.equal($('net5').textContent,money(200));
assert.equal($('breakEven').textContent,'20 months');
assert.equal($('costComparison').hidden,false);
assert.equal($('currentCost1').textContent,money(120));assert.equal($('currentCost3').textContent,money(360));assert.equal($('currentCost5').textContent,money(600));
assert.equal($('selectedCost1').textContent,money(160));assert.equal($('selectedCost3').textContent,money(280));assert.equal($('selectedCost5').textContent,money(400));
assert.equal($('selectedSaving1').textContent,money(-40)+' net (extra cost)');
assert($('selectedSaving1')._classes.has('negative'));
assert.equal($('selectedSaving3').textContent,'+'+money(80)+' saved');
assert.equal($('selectedPayback').textContent,'20 months');
assert.match($('selectedCostRoute').textContent,/New drive.*not owned/);
assert.match($('selectedCostDetail').textContent,/upfront/);
assert.equal($('ownedCost3').textContent,money(360));
assert.equal($('ownedCostRoute').textContent,'No changes');
assert.equal($('costTarget').hidden,true);
edit(newSource,'capacity','1200');assert.equal($('costTarget').hidden,false);
assert.match($('costTarget').textContent,/1 current location is above/);
edit(newSource,'capacity','2000');assert.equal($('costTarget').hidden,true);
assert.equal(proposal.role('proposedFill').style.height,'80%');
assert.equal(proposal.role('proposedAmount').textContent,'400 GB / 500 GB');
assert(proposal._classes.has('selected'));
assert.match(proposal.role('status').textContent,/not owned, bought or provisioned/);
assert.match($('estimateStatus').textContent,/not-owned storage option/);
assert.match($('noPurchaseStatus').textContent,/Best modeled no-new-storage choice/);
assert.equal(newSource.role('currentFill').style.height,'60%');
assert.equal(newSource.role('proposedFill').style.height,'80%');
$('horizon').value='3';$('horizon').fire();
assert.equal($('netTotal').textContent,money(80));assert(proposal._classes.has('selected'));
assert.equal($('selectedCost1').textContent,money(160));assert.equal($('selectedCost3').textContent,money(280));
assert.match($('costHorizon').textContent,/3 year/);
const chosenBeforeKeep=$('relocation').value;
keepPreview(true);
assert.equal($('relocation').disabled,true);assert.equal($('relocation').value,chosenBeforeKeep);
assert.equal(newSource.role('proposedFill').style.height,'60%');
assert.equal(proposal.role('proposedAmount').textContent,'Not selected');assert(!proposal._classes.has('selected'));
assert.equal(proposal.field('upfront').value,'100');assert.equal($('netTotal').textContent,money(0));
assert.equal($('selectedCost3').textContent,money(360));assert.equal($('upfront').textContent,money(0));
assert.match($('relocationStatus').textContent,/Prior reassignment retained/);
assert(!$('noPurchaseStatus').textContent.includes('Selected new-storage'));
keepPreview(false);
assert.equal($('relocation').disabled,false);assert.equal($('relocation').value,chosenBeforeKeep);
assert.equal(proposal.role('proposedFill').style.height,'80%');assert.equal($('netTotal').textContent,money(80));
keepPreview(true);edit(proposal,'capacity','499.999');
assert.equal($('relocation').value,'');assert.match($('relocationStatus').textContent,/no longer available/);
edit(proposal,'capacity','500');keepPreview(false);
assert.equal($('relocation').value,'');assert.equal($('netTotal').textContent,money(0));
// Restore explicitly for the existing invalidation tests.
$('relocation').value=chosenBeforeKeep;$('relocation').fire();

edit(proposal,'capacity','499.999');
assert.equal($('relocation').value,'');assert.equal($('netTotal').textContent,money(0));
assert.equal(proposal.role('proposedAmount').textContent,'Not selected');assert(!proposal._classes.has('selected'));
assert.equal($('selectedCost1').textContent,money(120));assert.equal($('selectedSaving1').textContent,'No net saving');
assert(!$('selectedSaving1')._classes.has('negative'));
assert.match($('relocationStatus').textContent,/Reverted to no relocation or new storage/);
edit(proposal,'capacity','500');assert.equal($('relocation').value,'');
$('relocation').value=$('relocation').children[1].value;$('relocation').fire();
edit(proposal,'enabled',false);assert.equal($('relocation').value,'');
edit(proposal,'enabled',true);assert.equal($('relocation').value,'');
const ownedDestination=guidedAdd('disk','4000','1000','0');
edit(ownedDestination,'receive',true);
assert.equal($('relocation').children.length,3);
assert($('noPurchaseStatus').textContent.includes(money(252)));
assert.equal($('ownedCost3').textContent,money(108));
assert.equal($('ownedSaving3').textContent,'+'+money(252)+' saved');
assert.match($('ownedCostRoute').textContent,/External drive/);
$('relocation').value=$('relocation').children.find(o=>o.label.includes('new storage')&&o.value).value;$('relocation').fire();
assert.equal($('netTotal').textContent,money(80));
proposal.role('remove').onclick();assert.equal($('relocation').value,'');assert.equal($('upfront').textContent,money(0));
assert.equal($('prospectiveWorkspace').children.length,0);
// An unpurchased alternative retains its currency even if all holdings are removed.
$('addProspective').onclick();const remaining=$('prospectiveWorkspace').children[0];
keepPreview(true);
newSource.role('remove').onclick();ownedDestination.role('remove').onclick();
assert.equal($('previewMode').hidden,true);assert.equal($('keepCurrent').checked,false);
assert.equal($('prospectivePanel').hidden,false);assert.equal($('addProspective').disabled,true);assert.equal($('currency').disabled,true);
assert.equal($('netTotal').textContent,'—');assert.equal($('costComparison').hidden,true);assert.equal($('selectedCost3').textContent,'—');
remaining.role('remove').onclick();assert.equal($('prospectivePanel').hidden,true);assert.equal($('currency').disabled,false);
// The capped list always retains the top no-purchase and new-storage alternative.
for(const flag of [true,false]){
 const choices=Array.from({length:13},(_,i)=>({id:'x'+i,requiresNewStorage:i===12?!flag:flag}));
 const shown=vm.runInContext('visibleChoices',ctx)(choices);
 assert.equal(shown.length,12);assert.equal(shown[0].id,'x0');assert(shown.some(c=>c.id==='x12'));
}
console.log('Prospective UI: separate not-owned cards, opt-in, invalid estimates, no-purchase baseline, explicit projected selection, purchase economics, live invalidation, removal, currency lock and bounded comparative choices passed.');
// At capacity, no additional draft can be created.
for(let i=0;i<M.maxRows;i++)guidedAdd('disk','100','0','0');
assert.equal($('next').disabled,true);
assert.equal($('add').disabled,true);assert.equal($('openSetup').disabled,true);
assert.match($('setupProgress').textContent,/Maximum reached/);
const n=$('workspace').children.length;$('next').onclick();$('add').onclick();assert.equal($('workspace').children.length,n);
console.log('Guided setup: multiple accounts, annual billing, removal during draft and bounded entry count passed.');

// Proposal count is capped independently of owned location count.
for(let i=0;i<M.maxProspective;i++)$('addProspective').onclick();
assert.equal($('addProspective').disabled,true);
assert.equal($('prospectiveWorkspace').children.length,M.maxProspective);
$('addProspective').onclick();assert.equal($('prospectiveWorkspace').children.length,M.maxProspective);
$('prospectiveWorkspace').children[0].role('remove').onclick();
assert.equal($('addProspective').disabled,false);
console.log('Prospective UI: separate 12-option cap and removal/re-enable passed.');

console.log('Global keep-current UI: forced tier and new-storage overrides, zero costs and matching cylinders, reversible selection, invalidation, incomplete inputs and reset on empty passed (mock DOM).');

// Save/Open event wiring with synthetic file and browser-API doubles.
(async()=>{
 const saved=[],revoked=[],body=new Element();
 ctx.document.body=body;
 ctx.document.createElement=()=>{const a=new Element();a.click=()=>saved.push(a.download);return a};
 ctx.Blob=class{constructor(parts){this.text=parts.join('')}};
 ctx.URL={createObjectURL(blob){saved.push(blob.text);return 'blob:synthetic'},revokeObjectURL(url){revoked.push(url)}};
 ctx.setTimeout=fn=>fn();
 const source={...M.blankRow('icloud','manual-999999999'),name:'PRIVATE_SYNTHETIC_NAME',capacity:'2000',used:'1200',bill:'10',alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500'};
 const dest={...M.blankRow('disk','manual-1'),capacity:'4000',used:'1000',bill:'0',receive:true};
 const newStore={...M.blankProspective('nas','prospective-999999999'),enabled:true,capacity:'4000',bill:'0',upfront:'10'};
 const input={rows:[source,dest],prospective:[newStore],settings:{currency:'USD',region:'PRIVATE_SYNTHETIC_REGION',years:3,headroom:81},keepCurrent:true,selectedId:''};
 input.selectedId=M.compareRelocations(input.rows,input.settings,input.prospective).candidates[0].id;
 const json=M.encodeManualScenario(input),file=(text=json)=>({size:text.length,text:async()=>text});
 const preview=vm.runInContext('previewImport',ctx),before=$('workspace').children.slice();
 let read=false;
 await preview({size:M.maxScenarioChars+1,text:async()=>{read=true;return json}});
 assert(!read);assert.match($('fileStatus').textContent,/unchanged/);
 await preview({size:1,text:async()=>{throw Error('read failure')}});
 assert.match($('fileStatus').textContent,/unchanged/);
 await preview(file(json.replace('"version": 1','"version": 2')));
 assert.equal($('importReview').hidden,true);assert.deepEqual($('workspace').children,before);
 await preview(file());assert.equal($('importReview').hidden,false);assert.deepEqual($('workspace').children,before);
 $('cancelImport').onclick();assert.deepEqual($('workspace').children,before);assert.equal($('importReview').hidden,true);
 let resolve;const delayed=preview({size:json.length,text:()=>new Promise(r=>resolve=r)});
 await preview(file('invalid'));resolve(json);await delayed;
 assert.equal($('importReview').hidden,true);assert.deepEqual($('workspace').children,before);
 await preview(file());$('confirmImport').onclick();
 assert.equal($('workspace').children.length,2);assert.equal($('prospectiveWorkspace').children.length,1);
 assert.equal($('region').value,'');assert.equal($('currency').value,'USD');assert.equal($('horizon').value,'3');assert.equal($('headroom').value,'81');
 assert.equal($('workspace').children[0].field('name').value,'iCloud');
 assert.equal($('keepCurrent').checked,true);assert.equal($('relocation').value,input.selectedId);
 $('saveEstimate').onclick();assert.equal(saved[0],json);assert.equal(saved[1],'archive-canvas-estimate.json');assert.equal(revoked[0],'blob:synthetic');
 // An unadded draft survives a rejected/cancelled open and cannot be silently omitted by Save.
 $('openSetup').onclick();$('next').onclick();$('draftCapacity').value='256';
 $('saveEstimate').onclick();assert.equal(saved.length,2);assert.match($('fileStatus').textContent,/draft|guided entry/);
 await preview(file('invalid'));assert.equal($('draftCapacity').value,'256');
 await preview(file());$('cancelImport').onclick();assert.equal($('draftCapacity').value,'256');
 await preview(file());$('confirmImport').onclick();assert.equal($('draftCapacity').value,'');
 $('openSetup').onclick();guidedAdd('disk','100','0','0');
 $('addProspective').onclick();
 assert.deepEqual(Array.from(vm.runInContext('rows.map(r=>r.id)',ctx)),['manual-999999999','manual-1','manual-2']);
 assert.deepEqual(Array.from(vm.runInContext('prospective.map(r=>r.id)',ctx)),['prospective-999999999','prospective-1']);
 $('workspace').children[0].role('remove').onclick();assert.equal($('workspace').children.length,2);
 const choices=Array.from({length:15},(_,i)=>({id:'z'+i,requiresNewStorage:i===13}));
 const shown=vm.runInContext('visibleChoices',ctx)(choices,'z14');
 assert.equal(shown.length,12);for(const id of ['z0','z13','z14'])assert(shown.some(c=>c.id===id));
 console.log('Portable estimate UI: local download/revoke, privacy omissions, malformed/oversize/read failures, cancellation, stale read race, draft preservation, restore settings/selection and bounded ID wrap passed (mock DOM).');
})().catch(e=>{console.error(e);process.exitCode=1});
