const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('prototypes/manual_storage.html','utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
assert.equal(scripts.length,2);
assert.match(html,/data-theme="dark"/);
assert.match(html,/id="themeToggle"[^>]+aria-pressed="false"[^>]+aria-label="Light mode"/);
assert.match(html,/aria-current="page">My estimate/);
assert.equal((html.match(/id="themeToggle"/g)||[]).length,1);
assert(html.indexOf('id="estimateSummary"')<html.indexOf('id="workspace"'));
assert(html.indexOf('id="workspace"')<html.indexOf('id="costComparison"'));
assert(!/\b(fetch\(|localStorage\.|sessionStorage\.|XMLHttpRequest\b)/.test(scripts[0]));
// Execute only the presentation preference code with synthetic storage doubles.
function fixture(initial,blocked=false){
 const root={dataset:{}},button={attrs:{},setAttribute(k,v){this.attrs[k]=v}};
 const writes=[],storage={getItem(k){assert.equal(k,'archive-canvas-theme');if(blocked)throw Error('blocked');return initial},setItem(k,v){if(blocked)throw Error('blocked');writes.push([k,v])}};
 const window={};Object.defineProperty(window,'localStorage',{get(){if(blocked)throw Error('blocked');return storage}});
 vm.runInNewContext(scripts[1],{document:{documentElement:root,getElementById(id){assert.equal(id,'themeToggle');return button}},window});
 return {root,button,writes};
}
for(const [initial,expected] of [[null,'dark'],['other','dark'],['light','light'],['dark','dark']]){
 const {root,button,writes}=fixture(initial);
 assert.equal(root.dataset.theme,expected);
 assert.equal(button.attrs['aria-pressed'],String(expected==='light'));
 assert.equal(writes.length,0);
 button.onclick();
 const toggled=expected==='light'?'dark':'light';
 assert.equal(root.dataset.theme,toggled);
 assert.deepEqual(writes,[['archive-canvas-theme',toggled]]);
 assert.equal(button.attrs['aria-pressed'],String(toggled==='light'));
 button.onclick();assert.equal(root.dataset.theme,expected);
}
const blocked=fixture('light',true);assert.equal(blocked.root.dataset.theme,'dark');blocked.button.onclick();assert.equal(blocked.root.dataset.theme,'light');assert.equal(blocked.writes.length,0);
// Test core foreground tokens on concrete opaque surfaces; not exhaustive contrast.
const design=html.split('/* D6 —')[1];
function tokens(css){const v={};for(const m of css.matchAll(/--([\w-]+):#([\da-f]{6})(?![\da-f])/gi))v[m[1]]=m[2];return v}
function luminance(hex){return hex.match(/.{2}/g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0)}
function contrast(a,b){const [l,h]=[luminance(a),luminance(b)].sort((x,y)=>x-y);return (h+.05)/(l+.05)}
for(const css of [design.match(/:root\s*\{([\s\S]*?)\}/)[1],design.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/)[1]]){
 const v=tokens(css);
 for(const foreground of ['ink','muted','teal','risk'])for(const background of ['paper','surface','raised','field'])assert(contrast(v[foreground],v[background])>=4.5,foreground+' on '+background);
 assert(contrast(v.primary,v['on-primary'])>=4.5);
}
console.log('Manual theme: shared UI-only preference, dark default, blocked storage, pressed state, empty-to-estimate order and core contrast passed.');
