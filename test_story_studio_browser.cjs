// Browser integration with a synthetic local image; no real user media or archive scan.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
(async()=>{
 const server=spawn('python3',['-u','-c',"from local_dashboard import make_server; s=make_server(); print(s.server_port,flush=True); s.serve_forever()"],{stdio:['ignore','pipe','inherit']});
 let browser;
 try {
  const port=await new Promise((resolve,reject)=>{server.stdout.once('data',b=>resolve(b.toString().trim()));server.once('exit',()=>reject(Error('Server stopped')))});
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>requests.push(r.url()));
  await page.goto('http://127.0.0.1:'+port+'/');
  await page.getByRole('link',{name:'Create',exact:true}).click();
  await page.getByRole('heading',{name:'Turn memories into stories.'}).waitFor();
  assert.equal(await page.locator('#sourceGrid .source').count(),4);
  assert.equal(await page.locator('#ideas button').count(),4);
  await page.getByRole('button',{name:/Reimagined film/}).click();
  assert.equal(await page.locator('#storyboard .badge.generated').count(),6);
  await page.locator('#format').selectOption('long');
  assert.match(await page.locator('#planSummary').textContent(),/180 seconds/);
  await page.locator('#localPhotos').setInputFiles({name:'<unsafe>.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGLsAAAAASUVORK5CYII=','base64')});
  await page.waitForFunction(()=>document.querySelector('#source-summary').textContent.includes('locally selected'));
  assert.equal(await page.locator('#sourceGrid .source').count(),1);
  assert.equal(await page.locator('#sourceGrid img').count(),1);
  assert.equal(await page.locator('#sourceGrid strong').textContent(),'<unsafe>.png');
  await page.waitForFunction(()=>document.querySelector('#sourceGrid img').naturalWidth===1);
  assert.equal(await page.locator('#sourceGrid').getByText('Location unknown').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.getByRole('button',{name:'Reset sample'}).click();
  assert.equal(await page.locator('#sourceGrid .source').count(),4);
  assert.ok(requests.every(u=>u.startsWith('http://127.0.0.1:'+port+'/')||u.startsWith('data:')));
  assert.ok(!requests.some(u=>u.includes('/api/')));
  assert.deepEqual(errors,[]);
  console.log('Browser: local launch navigation, four modes, mobile width, real local raster preview, escaped filename, reset, no API calls or page errors passed.');
 }finally{if(browser)await browser.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});
