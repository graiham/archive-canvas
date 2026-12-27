const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('prototypes/optimise_v2.html', 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const theme = script.slice(script.indexOf('function setupTheme('), script.indexOf('let themeStorage;'));
assert.match(html, /<html lang="en" data-theme="dark">/);
assert.match(html, /id="themeToggle"[^>]+aria-pressed="false"[^>]+aria-label="Light mode"/);
const setup = vm.runInNewContext(theme + '\nsetupTheme');
function fixture(initial, blocked = false) {
  const root = {dataset:{}}, button = {attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
  const writes = [];
  const storage = {getItem(k){assert.equal(k,'archive-canvas-theme');if(blocked)throw Error('unavailable');return initial;},setItem(k,v){if(blocked)throw Error('unavailable');writes.push([k,v]);}};
  setup(root,button,storage);
  return {root,button,writes};
}
for(const [initial,expected] of [[null,'dark'],['dark','dark'],['light','light'],['invalid','dark']]){
  const {root,button,writes}=fixture(initial);
  assert.equal(root.dataset.theme,expected);
  assert.equal(button.attrs['aria-pressed'],String(expected==='light'));
  assert.equal(writes.length,0);
  button.onclick();
  const next=expected==='light'?'dark':'light';
  assert.equal(root.dataset.theme,next);
  assert.deepEqual(writes,[['archive-canvas-theme',next]]);
  assert.equal(button.attrs['aria-pressed'],String(next==='light'));
  button.onclick();
  assert.equal(root.dataset.theme,expected);
}
const blocked=fixture('light',true);assert.equal(blocked.root.dataset.theme,'dark');blocked.button.onclick();assert.equal(blocked.root.dataset.theme,'light');
function rgb(hex){return hex.match(/.{2}/g).map(x=>parseInt(x,16)/255)}
function lum(hex){return rgb(hex).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)}
function contrast(a,b){const [l,h]=[lum(a),lum(b)].sort((x,y)=>x-y);return (h+.05)/(l+.05)}
const design=html.split('/* D5 — Archive Canvas glass design system.')[1];
const dark=design.match(/:root\{([\s\S]*?)\}/)[1], light=design.match(/:root\[data-theme="light"\]\{([\s\S]*?)\}/)[1];
for(const css of [dark,light]){
 const v={};for(const m of css.matchAll(/--([\w-]+):#([\da-f]{6}|[\da-f]{3})(?![\da-f])/gi))v[m[1]]=m[2].length===3?m[2].split("").map(c=>c+c).join(""):m[2];
 for(const foreground of ['ink','muted','teal','risk']) for(const background of ['paper','surface','raised','field'])assert(contrast(v[foreground],v[background])>=4.5,foreground+' on '+background+' '+contrast(v[foreground],v[background]));
 assert(contrast(v['primary'],v['on-primary'])>=4.5);
 assert(contrast(v['warning'],v['notice'])>=4.5);
}
console.log('Theme: dark default, saved light preference, invalid/unavailable storage, keyboard button state and core contrast pairs passed.');
