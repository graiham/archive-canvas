/* Local dashboard adapter. No network requests on the hosted preview. */
if (location.hostname === '127.0.0.1' && location.protocol === 'http:') {
  (() => {
    const section = $('local-connections'), cards = $('local-device-cards'), cloud = $('local-cloud-cards');
    const status = $('local-status'), icloud = $('local-icloud-cards'), releaseCards = $('local-release-cards');
    const discoverButton = $('local-discover'), stopButton = $('local-stop'), results = $('local-discovery-results');
    // Each opt-in owns a session token, opaque scan capability, exact job IDs,
    // pending requests and one timer. Nothing is stored outside this page.
    let activeRun = null;
    const current = run => activeRun === run && !run.controller.signal.aborted;
    const ownerValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
    const jobValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value);
    const post = data => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    const request = async (run, path, options = {}, authenticated = true) => {
      if (!current(run)) throw Error('Discovery stopped');
      const r = await fetch(path, {...options, cache:'no-store', signal:run.controller.signal,
        headers:{...options.headers, ...(authenticated?{'X-Archive-Token':run.session.token}:{}),
          ...(run.owner?{'X-Archive-Owner':run.owner}:{})}});
      if (!current(run)) throw Error('Discovery stopped');
      if (!r.ok) throw Object.assign(Error('Local request failed'),{status:r.status});
      const data = await r.json();
      if (!current(run)) throw Error('Discovery stopped');
      return data;
    };
    async function closeOwner(token, owner) {
      if (!token || !ownerValid(owner)) return;
      // Do not share the aborted run signal. Best effort at pagehide, too;
      // the server's idle lease is the fallback when delivery fails.
      try { await fetch('/api/scan-owners/close',{...post({}),cache:'no-store',keepalive:true,
        headers:{'Content-Type':'application/json','X-Archive-Token':token,'X-Archive-Owner':owner}}); }
      catch { /* no retry or reactivation after stop */ }
    }
    async function openOwner(run) {
      const token=run.session.token;
      // Deliberately not abortable: if the server accepted an owner just as we
      // stopped, consume the late capability solely to revoke it, never use it.
      const r=await fetch('/api/scan-owners',{...post({}),cache:'no-store',
        headers:{'Content-Type':'application/json','X-Archive-Token':token}});
      if(!r.ok)throw Error('Owner unavailable');
      const data=await r.json();
      if(!ownerValid(data.owner))throw Error('Invalid owner');
      if(!current(run)){void closeOwner(token,data.owner);return false;}
      run.owner=data.owner;
      return true;
    }
    async function heartbeat(run) {
      if(!current(run)||run.heartbeating)return;
      run.heartbeating=true;
      try {
        const result=await request(run,'/api/scan-owners/status');
        if(result.status!=='active')throw Error('Owner unavailable');
      } catch {
        if(current(run))stop(run,'Local scan session unavailable. '+stoppedNote+' Choose Discover devices to retry.');
      } finally {run.heartbeating=false;}
    }
    // Heartbeat must not wait for a blocked device enumeration/snapshot.
    const tick=run=>Promise.all([heartbeat(run),refresh(run)]);
    const node = (tag, text) => { const el = document.createElement(tag); el.textContent = text; return el; };
    const amount = n => n >= 1e12 ? fmt(n/1e12,2)+' TB' : gb(n);
    function clearCards() {
      for (const group of [cards, cloud, icloud, releaseCards]) group.replaceChildren();
    }
    function markOffline(predicate) {
      let changed = false;
      for (const s of sources) {
        if ((s.localDeviceId || s.localIcloudDeviceId) && predicate(s) && !s.localOffline) {
          s.quota = null;
          s.localOffline = true;
          s.remote += ' (offline snapshot)';
          changed = true;
        }
      }
      if (changed) {tabKey='';render();}
    }
    function stop(run, message) {
      if (!current(run)) return;
      activeRun = null;
      clearInterval(run.timer);
      run.controller.abort();
      void closeOwner(run.session?.token,run.owner);
      run.session = null;
      run.owner = null;
      run.jobs.clear();
      clearCards();
      results.hidden = true;
      discoverButton.hidden = false;
      discoverButton.disabled = false;
      stopButton.hidden = true;
      markOffline(() => true);
      status.textContent = message;
    }
    const stoppedNote = 'Discovery is off. Imported local inventories remain offline snapshots with no live capacity. Cancellation is requested for accepted scans. A blocked filesystem call may take time to return; if the close request fails, idle expiry cancels the scan. No further results will be imported automatically.';
    function upsert(snapshot) {
      const item = hydrate(safeSnapshot(snapshot));
      if (sources.every(s => s.demo)) sources=[];
      const index = sources.findIndex(s=>s.localDeviceId===item.localDeviceId);
      source = index < 0 ? sources.push(item)-1 : index;
      if (index >= 0) sources[index]=item;
      selected.clear();page=0;tabKey='';rebuild(false);
      $('message').textContent='Local scan imported automatically. No data uploaded.';
    }
    async function importIcloud(run, entry) {
      if (!current(run) || run.importing.has(entry.id)) return;
      run.importing.add(entry.id); run.importError='';
      try {
        const result=await request(run,'/api/scan-owners/icloud-inventory/'+encodeURIComponent(entry.id));
        if (!current(run)) return;
        if(result.id!==entry.id || result.deviceId!==entry.deviceId)throw Error('Inventory changed');
        const item=hydrate(safeSnapshot({...fromIcloud(result.csv,result.name),
          localIcloudId:result.id,localIcloudDeviceId:result.deviceId,
          remote:'Video inventory · '+result.deviceName,inventoryModified:result.modified}));
        if(sources.every(s=>s.demo))sources=[];
        // A newer scan replaces the discovered snapshot from that same drive,
        // never a manually imported or other-drive inventory.
        const index=sources.findIndex(s=>s.localIcloudDeviceId===item.localIcloudDeviceId);
        source=index<0?sources.push(item)-1:index;
        if(index>=0)sources[index]=item;
        selected.clear();page=0;tabKey='';rebuild(false);
        $('message').textContent='Existing iCloud video inventory imported locally. No cloud connection or deletion.';
      } catch(e) {
        if (current(run) && e.status===403)stop(run,'Local scan session unavailable. '+stoppedNote+' Choose Discover devices to retry.');
        else if (current(run)) run.importError='Could not import the detected inventory. It may be invalid or the drive may have changed.';
      } finally {
        run.importing.delete(entry.id);
        if (current(run)) refresh(run);
      }
    }
    async function refresh(run) {
      if (!current(run) || run.busy) return;
      run.busy=true;
      // Only poll exact jobs that were accepted before this refresh started.
      // A stale device listing (including legacy complete status) is never
      // authority to import a result.
      const requested = new Map(run.jobs);
      try {
        const data = await request(run,'/api/scan-owners/devices');
        if (!current(run)) return;
        const available = new Set(data.devices.filter(d=>d.status!=='offline').map(d=>d.id));
        markOffline(s => !available.has(s.localDeviceId || s.localIcloudDeviceId));
        // Scoped jobs never expose offline results through the legacy devices
        // listing. Remember only this run's observed device names for cards.
        const devices=[...data.devices], listed=new Set(devices.map(d=>d.id));
        for(const d of devices)run.deviceNames.set(d.id,d.name);
        for(const [id,name] of run.deviceNames)if(!listed.has(id))devices.push({id,name,status:'offline'});
        for (const [id,jobId] of requested) {
          if(run.jobs.get(id)!==jobId)continue;
          const path='/api/scan-jobs/'+encodeURIComponent(jobId);
          try {
            const job=await request(run,path);
            if(!current(run)||run.jobs.get(id)!==jobId)return;
            if(job.id!==jobId||job.deviceId!==id)throw Error('Scan identity changed');
            if(job.status==='scanning'||job.status==='cancelling')continue;
            if(job.status==='complete'&&available.has(id)){
              const snapshot=await request(run,path+'/snapshot');
              if(!current(run)||run.jobs.get(id)!==jobId)return;
              if(snapshot.localDeviceId!==id)throw Error('Inventory changed');
              upsert(snapshot);
            } else if(['complete','failed','cancelled'].includes(job.status)){
              run.scanError='Scan did not complete on a connected device. Rescan to retry.';
            } else throw Error('Unknown scan status');
          } catch(e) {
            if(e.status!==404)throw e;
            run.scanError='Scan result is no longer available. Rescan to retry.';
          }
          run.jobs.delete(id);
        }
        if(!current(run))return;
        clearCards();
        const scanning = devices.some(d=>d.status==='scanning') || run.pending.size>0 || run.jobs.size>0;
        for (const d of devices) {
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',d.name));
          card.append(node('span',d.status==='offline'?'Disconnected':amount(d.quota.used)+' used / '+amount(d.quota.total)));
          if(d.status==='offline') { card.append(node('span','Last inventory is not live capacity.'));cards.append(card);continue; }
          const previous=sources.some(s=>s.localDeviceId===d.id);
          const button=node('button',run.jobs.has(d.id)||d.status==='scanning'?'Scanning…':previous||d.status==='complete'?'Rescan':d.status==='failed'?'Retry scan':'Scan files');
          button.disabled=scanning;
          button.onclick=async()=>{
            if(!current(run)||button.disabled||run.pending.size||run.jobs.size)return;
            button.disabled=true;run.pending.add(d.id);run.scanError='';
            try {
              const result=await request(run,'/api/scan-jobs',post({id:d.id}));
              if(!current(run))return;
              if(!jobValid(result.jobId))throw Error('Invalid scan job');
              run.jobs.set(d.id,result.jobId);
              status.textContent='Reading metadata…';
            } catch(e) {
              if(!current(run))return;
              // A definite conflict started no job. For an unknown outcome
              // revoke the entire owner, even when its job ID was lost.
              if(e.status===409){run.scanError='Device unavailable or another scan is in progress. Try again.';}
              else stop(run,'Could not confirm the scan start. '+stoppedNote+' Choose Discover devices to retry.');
            } finally {run.pending.delete(d.id);if(current(run))refresh(run);}
          };
          card.append(button);cards.append(card);
          if(d.status==='failed')card.append(node('span','Scan failed or device removed.'));
        }
        const inventories=data.icloudInventories||[];
        if(!inventories.length)icloud.append(node('span','No existing video inventory detected on connected drives.'));
        for(const entry of inventories){
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',entry.deviceName),node('span',entry.name),
            node('span','File saved '+entry.modified.slice(0,10)+' · videos only'));
          const imported=sources.some(s=>s.localIcloudId===entry.id&&!s.localOffline);
          const button=node('button',imported?'Imported':run.importing.has(entry.id)?'Importing…':'Use existing inventory');
          button.disabled=imported||run.importing.has(entry.id);
          button.onclick=()=>{if(!current(run)||button.disabled)return;button.disabled=true;return importIcloud(run,entry);};
          card.append(button);icloud.append(card);
        }
        if(run.importError)icloud.append(node('span',run.importError));
        const audits=data.releaseAudits||[];
        if(!audits.length)releaseCards.append(node('span','No local CLI release report found. No deletion available in this dashboard.'));
        for(const audit of audits){
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',audit.deviceName));
          const review=audit.lastReview;
          if(review)card.append(node('span',review.count+' originals matched · '+amount(review.bytes)+' potential recovery · '+review.copies+' offline copy/copies rehashed'),
            node('span','Historical check: '+String(review.time).slice(0,16)+(review.indexing_bypassed?' · indexing bypassed':'')+'.'));
          card.append(node('span',audit.accepted+' provider requests accepted · '+amount(audit.acceptedBytes)+' original bytes (quota unconfirmed)'),
            node('span',audit.unknown+' unknown or refused requests · investigate before proceeding.'));
          releaseCards.append(card);
        }
        for (const c of data.clouds) {
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',c.name),node('span',c.detected?'Sync folder detected · authorisation needed':'Not detected'));
          const link=node('a','Open provider');link.href=c.url;link.target='_blank';link.rel='noopener noreferrer';card.append(link);cloud.append(card);
        }
        results.hidden=false;
        status.textContent=run.scanError||(scanning?'Scanning file metadata — leave this window open.':'Drive discovery active · capacity is live; file listings are snapshots.');
      } catch {
        if(current(run))stop(run,'Local service unavailable. '+stoppedNote+' Choose Discover devices to retry.');
      } finally {run.busy=false;}
    }
    section.hidden=false;
    // The extracted desktop bundle already contains the CLI helper.
    // Do not offer a hosted-only ZIP through the static allowlist.
    $('helper-download').hidden=true;
    $('helper-hosted-setup').hidden=true;
    $('helper-local').hidden=false;
    $('helper-local-setup').hidden=false;
    status.textContent='Discovery is off.';
    stopButton.onclick=()=>{if(activeRun)stop(activeRun,stoppedNote);};
    window.addEventListener('pagehide',stopButton.onclick);
    discoverButton.onclick=async()=>{
      if(activeRun)return;
      const run={controller:new AbortController(),session:null,owner:null,timer:undefined,busy:false,heartbeating:false,
        jobs:new Map(),deviceNames:new Map(),pending:new Set(),importing:new Set(),importError:'',scanError:''};
      activeRun=run;
      discoverButton.hidden=true;discoverButton.disabled=true;stopButton.hidden=false;
      status.textContent='Starting local discovery…';
      try {
        run.session=await request(run,'/api/session',{},false);
        if(!current(run)||!await openOwner(run)||!current(run))return;
        run.timer=setInterval(()=>tick(run),3000);
        await refresh(run);
      } catch {
        if(current(run))stop(run,'Local service unavailable. '+stoppedNote+' Choose Discover devices to retry.');
      }
    };
  })();
}
