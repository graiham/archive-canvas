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

// Observatory surfaces must stay legible in both themes; rim effects must
// never intercept file/tier input. This checks tokens and structure, not pixels.
const observatory=html.split('/* D5b — Observatory art direction:')[1];
assert.ok(observatory);
const obsDark=observatory.match(/:root\s*\{([\s\S]*?)\}/)[1];
const obsLight=observatory.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\}/)[1];
for(const [themeCss,stageCss] of [[dark,obsDark],[light,obsLight]]){
  const read=(css,token)=>css.match(new RegExp('--'+token+':#([0-9a-f]{6})(?![0-9a-f])','i'))[1];
  for(const fg of ['ink','muted','teal','risk']) for(const bg of ['observatory-deep','observatory-upper']){
    assert(contrast(read(themeCss,fg),read(stageCss,bg))>=4.5,fg+' on '+bg);
  }
}
assert.match(observatory,/\.account \.cylinder::after\s*\{[^}]*pointer-events:none/);
assert.match(observatory,/\.account \.cylinder::before,\.account \.cylinder::after\s*\{display:none\}/);
assert.ok(html.indexOf('id="canvas"')<html.indexOf('id="advancedSettings"'));
assert.match(html,/class="preview-disclaimer">Simulation only\. No subscriptions or files changed\./);
console.log('Observatory: stage contrast, decorative input safety, narrow strip rendering and preview disclaimer passed.');

// D5c: the shortcut opens the existing disclosure (no duplicate policy
// inputs), focuses its native summary, and accounts for a sticky panel.
assert.match(html, /<button class="preferences-shortcut" id="preferencesShortcut" type="button" aria-controls="advancedSettings">Storage preferences/);
assert.equal((html.match(/id="advancedSettings"/g)||[]).length,1);
assert.equal((html.match(/id="horizon"/g)||[]).length,1);
assert.match(html, /\.account \.tier-control \{display:block;grid-area:2\/1/);
assert.match(html, /\.account \.current-tier \{display:block;grid-area:2\/2/);
assert.match(html, /@media\(max-width:760px\) and \(max-height:480px\)\s*\{\s*\.strategy \{position:relative/);
const helper = script.slice(script.indexOf('function revealStoragePreferences('),script.indexOf("$('preferencesShortcut').onclick"));
const reveal = vm.runInNewContext(helper+'\nrevealStoragePreferences');
for (const [sticky,height,margin] of [[true,310,'322px'],[true,370,'382px'],[false,310,'12px']]) {
  const actions=[];
  const details={open:false,style:{},querySelector(selector){
    assert.equal(selector,'summary');return {focus(options){actions.push(['focus',options.preventScroll,details.open])}};
  },scrollIntoView(options){actions.push(['scroll',options.block,options.behavior,details.style.scrollMarginTop])}};
  reveal(details,{offsetHeight:height},sticky);
  assert.equal(details.open,true);
  assert.equal(details.style.scrollMarginTop,margin);
  assert.deepEqual(actions,[['focus',true,true],['scroll','start','instant',margin]]);
}
assert.match(script, /\$\('preferencesShortcut'\)\.onclick=\(\)=>\{\s*stopDemo\(\)/);
console.log('Preferences: unique controls, native summary focus, observed sticky height, instant scroll and compact responsive rules passed.');
