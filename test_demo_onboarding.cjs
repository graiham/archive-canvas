const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const html=fs.readFileSync('prototypes/optimise_v2.html','utf8');
const script=html.split('<script>')[1].split('</script>')[0];
new Function(script);
const body=script.slice(script.indexOf('// A short, non-looping demonstration.'));
assert.ok(body.includes('startDemo();'));
for(const id of ['demoControl','demoStatus','demoCursor','startStorage','startDialog'])
 assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
assert.match(html, /Interactive demo · sample data/);
assert.match(html, /href="manual_storage\.html">Estimate from capacity and bills/);
assert.match(html, /href="cloud_inventory\.html">Connect or import an inventory/);
assert.match(html, /@media\(prefers-reduced-motion:reduce\)/);

// Execute the actual inline playback controller with deterministic DOM and clock
// doubles. Planner accounting is exercised separately by test_optimise_v2.cjs.
function fixture({reduced=false,hidden=false}={}){
 let time=0,seq=0,timers=new Map(),events=new Map(),motionListeners=[];
 const nodes=new Map(),calls=[];
 const $=id=>{
  if(!nodes.has(id)){
   const classes=new Set();
   nodes.set(id,{textContent:'',style:{},open:true,modal:false,
    classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},
    showModal(){this.modal=true},closest:sel=>sel==='#demoControl'&&id==='demoControl'?nodes.get(id):null});
  }
  return nodes.get(id);
 };
 const document={hidden,addEventListener:(type,fn)=>events.set(type,fn)};
 const motion={matches:reduced,addEventListener:(type,fn)=>motionListeners.push(fn)};
 const presets={saving:[1,0,0],speed:[.15,0,.85],recommended:[.30,.25,.45]};
 const ctx=vm.createContext({$,document,presets,weights:[...presets.recommended],showAfter:false,plan:null,
  matchMedia:()=>motion,
  setTimeout(fn,ms){const id=++seq;timers.set(id,{at:time+ms,fn});return id},
  clearTimeout(id){timers.delete(id)},
  updateGoalMax(){},updateTriangle(){},updateLegend(){},
  render(animate){calls.push(['render',ctx.showAfter,animate])},
  calculate(animate){calls.push(['calculate',animate]);ctx.plan={};ctx.showAfter=true},
  setPreset(key){calls.push(['preset',key]);ctx.weights=[...presets[key]];ctx.showAfter=true},
  resetSample(animate){calls.push(['reset',animate]);ctx.weights=[...presets.recommended];ctx.showAfter=true}
 });
 vm.runInContext(body,ctx);
 function advance(ms){
  const end=time+ms;
  while(true){
   const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0];
   if(!next||next[1].at>end)break;
   time=next[1].at;timers.delete(next[0]);next[1].fn();
  }
  time=end;
 }
 function dispatch(type,target='other',key){events.get(type)?.({type,target:$(target),key})}
 return {$,calls,advance,dispatch,playing:()=>vm.runInContext('demoPlaying',ctx),
  showAfter:()=>ctx.showAfter,steps:()=>calls.filter(c=>c[0]==='preset').map(c=>c[1]),
  pending:()=>timers.size,hide(){document.hidden=true;dispatch('visibilitychange')},
  reduce(){motion.matches=true;motionListeners.forEach(fn=>fn({matches:true}))},
  clickControl(){dispatch('pointerdown','demoControl');dispatch('click','demoControl');$('demoControl').onclick()},
  tapStart(){dispatch('pointerdown','startStorage');$('startStorage').onclick()}
 };
}
{
 const f=fixture();
 assert(f.playing());assert.equal(f.$('demoControl').textContent,'Skip demo');
 assert(f.$('demoCursor').classList.contains('playing'));assert.equal(f.showAfter(),false);
 assert.equal(f.$('advancedSettings').open,false);
 f.advance(300);assert.equal(f.$('demoCursor').style.transform,'translate(177px,33px)');
 f.advance(520);assert.deepEqual(f.steps(),['saving']);assert(f.showAfter());
 f.advance(10000);assert.deepEqual(f.steps(),['saving','speed','recommended']);
 assert.equal(f.playing(),false);assert.equal(f.pending(),0);
 assert(!f.$('demoCursor').classList.contains('playing'));
 assert.equal(f.$('demoControl').textContent,'Replay sample');
 f.advance(60000);assert.deepEqual(f.steps(),['saving','speed','recommended'],'never loops');
 f.clickControl();assert(f.playing());assert(f.calls.some(c=>c[0]==='reset'&&c[1]===false));
 f.advance(820);assert.equal(f.steps().at(-1),'saving');
 f.clickControl();assert(!f.playing());f.advance(10000);assert.equal(f.steps().length,4);
}
for(const event of ['pointerdown','keydown','wheel','touchstart','input','change','click']){
 const f=fixture();f.advance(300);f.dispatch(event);assert(!f.playing(),event);f.advance(20000);
 assert.deepEqual(f.steps(),[],event+' cancels pending step');assert.equal(f.pending(),0);
}
{
 const f=fixture();f.clickControl();assert(!f.playing());assert(f.showAfter(),'skip shows calculated static result');
 assert.equal(f.pending(),0);
 f.tapStart();assert(f.$('startDialog').modal);assert.deepEqual(f.steps(),[]);
}
{
 const f=fixture();f.dispatch('keydown','demoControl','Enter');assert(f.playing());f.$('demoControl').onclick();
 assert(!f.playing(),'keyboard activation skips instead of replaying');
}
{
 const f=fixture();f.dispatch('keydown','demoControl','Tab');assert(!f.playing());
}
for(const options of [{reduced:true},{hidden:true}]){
 const f=fixture(options);assert(!f.playing());assert(f.showAfter());f.advance(20000);
 assert.deepEqual(f.steps(),[]);assert.equal(f.pending(),0);
 assert(f.calls.some(c=>c[0]==='calculate'&&c[1]===false));
 f.clickControl();assert(!f.playing());assert(!f.$('demoCursor').classList.contains('playing'));
}
for(const event of ['hide','reduce']){
 const f=fixture();f.advance(820);f[event]();f.advance(10000);
 assert.deepEqual(f.steps(),['saving']);assert(!f.playing());assert.equal(f.pending(),0);
}
console.log('Demo onboarding: one-pass playback, cursor points, skip/replay, user takeover, CTA, hidden page and reduced motion passed (mock DOM/clock).');
