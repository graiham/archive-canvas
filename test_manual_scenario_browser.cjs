/* Optional native Chromium acceptance test; requires Playwright and Chromium.
 * All numbers are synthetic. Run: CHROMIUM_PATH=/usr/bin/chromium node test_manual_scenario_browser.cjs */
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const M=require('./prototypes/manual_scenario.js');
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
 try{
  const source={...M.blankRow('icloud','manual-999999999'),name:'SYNTHETIC PRIVATE NAME',capacity:'2000',used:'1200',bill:'10',alternative:true,altCapacity:'1000',altBill:'3',relocatable:'500'};
  const target={...M.blankRow('disk','manual-1'),capacity:'4000',used:'1000',bill:'0',receive:true};
  const proposal={...M.blankProspective('nas','prospective-999999999'),enabled:true,capacity:'4000',bill:'0',upfront:'10'};
  const fixture={rows:[source,target],prospective:[proposal],settings:{currency:'USD',region:'SYNTHETIC PRIVATE REGION',years:3,headroom:81},keepCurrent:true,selectedId:''};
  fixture.selectedId=M.compareRelocations(fixture.rows,fixture.settings,fixture.prospective).candidates[0].id;
  const json=M.encodeManualScenario(fixture);
  for(const viewport of [{width:1360,height:900},{width:375,height:812}]){
   const page=await browser.newPage({viewport,acceptDownloads:true});
   page.setDefaultTimeout(4500);
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const requests=[];await page.route('**/*',route=>{
    if(/^https?:/.test(route.request().url())){requests.push(route.request().url());return route.abort()}
    return route.continue();
   });
   await page.goto(pathToFileURL(path.join(__dirname,'prototypes/manual_storage.html')).href);
   const loc=id=>page.locator('#'+id);
   const open=async(text,name='estimate.json')=>{
    const picker=page.waitForEvent('filechooser');
    await loc('openEstimate').click();
    await (await picker).setFiles({name,mimeType:'application/json',buffer:Buffer.from(text)});
   };
   const waitStatus=async(text)=>page.waitForFunction(t=>document.getElementById('fileStatus').textContent.includes(t),text);
   await loc('next').click();await loc('draftCapacity').fill('456');
   await open('invalid');await waitStatus('unchanged');assert.equal(await loc('draftCapacity').inputValue(),'456');
   await open(json);await loc('importReview').waitFor({state:'visible'});assert.equal(await loc('draftCapacity').inputValue(),'456');
   assert.equal(await loc('workspace').locator('article').count(),0);await loc('cancelImport').click();assert.equal(await loc('draftCapacity').inputValue(),'456');
   await open(json);await loc('importReview').waitFor({state:'visible'});await loc('confirmImport').click();
   assert.equal(await loc('draftCapacity').inputValue(),'');assert.equal(await loc('workspace').locator('article').count(),2);
   assert.equal(await loc('prospectiveWorkspace').locator('article').count(),1);
   assert.equal(await loc('headroom').inputValue(),'81');assert.equal(await loc('horizon').inputValue(),'3');
   assert.equal(await loc('region').inputValue(),'');assert.equal(await loc('currency').inputValue(),'USD');
   assert.equal(await loc('relocation').inputValue(),fixture.selectedId);assert(await loc('keepCurrent').isChecked());
   const downloadPromise=page.waitForEvent('download');await loc('saveEstimate').click();const download=await downloadPromise;
   assert.equal(download.suggestedFilename(),'archive-canvas-estimate.json');
   assert.equal(await fs.readFile(await download.path(),'utf8'),json);
   await loc('keepCurrent').uncheck();assert.equal(await loc('relocation').inputValue(),fixture.selectedId);
   await loc('openSetup').click();await loc('provider').selectOption('disk');await loc('next').click();
   await loc('draftCapacity').fill('100');await loc('draftUsed').fill('0');await loc('draftBill').fill('0');await loc('add').click();
   assert.equal(await loc('workspace').locator('article').count(),3);
   const idList=await page.evaluate(()=>rows.map(r=>r.id));assert.deepEqual(idList,['manual-999999999','manual-1','manual-2']);
   await loc('themeToggle').click();
   assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page horizontal overflow');
   await loc('themeToggle').click();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page horizontal overflow');
   assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
   if(process.env.QA_SCREENSHOTS){await loc('saveEstimate').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(process.env.QA_SCREENSHOTS,'manual-'+viewport.width+'.png')})}
   console.log('Native Chromium '+viewport.width+'px: validate/cancel/replace, retained draft, download bytes, slider and selected option restore, new generated ID, dark/light and no horizontal overflow passed.');
   await page.close();
  }
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
