// Headless integration test against an isolated fixture directory; never scans the host.
const { chromium }=require('playwright');
const { spawn }=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ac-test-'));
 const data=path.join(root,'drive');fs.mkdirSync(data);fs.writeFileSync(path.join(data,'example.mov'),Buffer.alloc(16633));
 const marker=path.join(root,'connected');fs.writeFileSync(marker,'1');
 const py=spawn('python3',['-u','-c',`
from pathlib import Path
import sys
from local_dashboard import make_server, State
p=Path(sys.argv[1]); marker=Path(sys.argv[2]); st=p.stat()
device={"id":"fixture","name":"Fixture drive","path":str(p),"quota":{"used":1000000,"total":2000000,"free":1000000},"identity":(st.st_dev,st.st_ino)}
server=make_server(State(discover=lambda:({"fixture":device} if marker.exists() else {},[{"name":"Dropbox","detected":True,"url":"https://www.dropbox.com/login"}])))
print("http://127.0.0.1:"+str(server.server_port)+"/",flush=True)
server.serve_forever()
`,data,marker],{stdio:['ignore','pipe','inherit']});
 let browser;
 try{
  const url=await new Promise((resolve,reject)=>{let out='';py.stdout.on('data',buf=>{out+=buf; if(out.includes('\n'))resolve(out.trim());});py.on('error',reject);py.on('exit',code=>reject(Error('Fixture server exited '+code)))});
  browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const apiRequests=[];page.on('request',r=>{if(r.url().includes('/api/'))apiRequests.push(r.url())});
  await page.goto(url);
  await page.getByRole('button',{name:'Start with my storage'}).waitFor();
  assert.deepEqual(apiRequests,[]);
  await page.goto(url+'manual_storage.html');
  assert.deepEqual(apiRequests,[]);
  await page.getByRole('link',{name:'Connected audit'}).click();
  await page.getByRole('button',{name:'Discover devices'}).waitFor();
  assert.deepEqual(apiRequests,[]);
  await page.getByRole('button',{name:'Discover devices'}).click();
  await page.getByText('Fixture drive',{exact:true}).waitFor();
  assert.match(await page.locator('#local-device-cards').innerText(),/1 MB used \/ 2 MB/);
  assert.match(await page.locator('#local-cloud-cards').innerText(),/Sync folder detected/);
  await page.getByRole('button',{name:'Scan files'}).click();
  await page.getByText('Local scan imported automatically.',{exact:false}).waitFor();
  assert.match(await page.locator('#known').innerText(),/16.6 KB/);
  assert.match(await page.locator('#scope').innerText(),/1 listed paths/);
  fs.unlinkSync(marker);
  await page.getByText('Disconnected',{exact:true}).waitFor();
  assert.match(await page.locator('#source-label').innerText(),/offline/);
  assert.match(await page.locator('#quota-text').innerText(),/unavailable/);
  assert.deepEqual(errors,[]);
  console.log('Browser: demo-first, manual estimate, opt-in drive and cloud clue discovery, one-click scan, tiny size, auto import, offline invalidation passed.');
 } finally {if(browser)await browser.close();py.kill();fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
