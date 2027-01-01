const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('prototypes/optimise_v2.html','utf8');
const script=html.split('<script>')[1].split('</script>')[0];
const model=vm.runInNewContext(script.split('// MODEL START')[1].split('// MODEL END')[0].split('\n').slice(1).join('\n')+'\n({defaultAccounts,portfolioCandidates,pickPortfolio,netCost,setupCost})');
const plans=model.portfolioCandidates(model.defaultAccounts(),{age:12,util:.7,order:'heat'});
for(const years of [1,3,5]){
 const p=model.pickPortfolio(plans,[1,0,0],years,'saving');
 assert.equal(p.saving*12,21612);
 assert.equal(model.setupCost(p),1999);
 assert.equal(p.hardware,0);
 assert.equal(model.netCost(p,years),21612*years-1999);
}
const hold=plans.find(p=>p.route==='hold');
assert.equal(model.setupCost(hold),0);
assert.equal(model.netCost(hold,1),0);
for(const p of plans){assert.equal(model.netCost(p,3),p.saving*36-(p.hardware||0)-model.setupCost(p));}
assert.match(html,/Annual bill saving<\/small>/);
assert.match(html,/One-time Archive Canvas setup fee">Our setup fee/);
assert.match(script,/\$\('topSetup'\)\.textContent=money\(fee\)/);
assert.match(script,/\$\('topNet'\)\.textContent=money\(horizonNet\)/);
assert.match(script,/\$\('topNetLabel'\)\.textContent=years\+'-year net saving'/);
assert.match(script,/\$\('topSetup'\)\.textContent='—'/);
assert.match(script,/est\.title=p\?years\+'-year net saving after '/);
assert.match(html,/class="add-circle" aria-hidden="true"><svg[^>]*viewBox="0 0 20 20"[^>]*><path d="M10 3v14M3 10h14"/);
assert.match(html,/\.add-account \.add-circle \{display:grid;place-items:center/);
assert.match(html,/class="triangle-face"[^>]*fill="var\(--triangle-face\)"/);
assert.ok(!html.includes('<linearGradient id="triGrad"'));
assert.match(script,/pt\.matrixTransform\(triangle\.getScreenCTM\(\)\.inverse\(\)\)/);
assert.match(html,/id="handle"[^>]*tabindex="0"/);
console.log('Annotation: gross/net reconciliation over 1/3/5 years, zero fee for no-action, named setup/hardware deductions, centred SVG plus and preserved triangle controls passed.');
