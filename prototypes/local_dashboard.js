/* Local dashboard adapter. No network requests on the hosted preview. */
if (location.hostname === '127.0.0.1' && location.protocol === 'http:') {
  (() => {
    const section = $('local-connections'), cards = $('local-device-cards'), cloud = $('local-cloud-cards');
    const status = $('local-status'), icloud = $('local-icloud-cards'), releaseCards = $('local-release-cards');
    const discoverButton = $('local-discover'), stopButton = $('local-stop'), results = $('local-discovery-results');
    // Each opt-in owns its token, pending requests and polling timer. Old
    // responses cannot update the page after stop or a subsequent opt-in.
    let activeRun = null;
    const current = run => activeRun === run && !run.controller.signal.aborted;
    const request = async (run, path, options = {}, authenticated = true) => {
      if (!current(run)) throw Error('Discovery stopped');
      const r = await fetch(path, {...options, cache:'no-store', signal:run.controller.signal,
        headers:{...options.headers, ...(authenticated?{'X-Archive-Token':run.session.token}:{})}});
      if (!current(run) || !r.ok) throw Error('Local service unavailable');
      const data = await r.json();
      if (!current(run)) throw Error('Discovery stopped');
      return data;
    };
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
      run.session = null;
      clearCards();
      results.hidden = true;
      discoverButton.hidden = false;
      discoverButton.disabled = false;
      stopButton.hidden = true;
      markOffline(() => true);
      status.textContent = message;
    }
    const stoppedNote = 'Discovery is off. Imported local inventories remain offline snapshots with no live capacity. An already accepted local scan may finish, but its result will not be imported automatically.';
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
        const result=await request(run,'/api/icloud-inventory/'+encodeURIComponent(entry.id));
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
      } catch {
        if (current(run)) run.importError='Could not import the detected inventory. It may be invalid or the drive may have changed.';
      } finally {
        run.importing.delete(entry.id);
        if (current(run)) refresh(run);
      }
    }
    async function refresh(run) {
      if (!current(run) || run.busy) return;
      run.busy=true;
      // A response requested before a scan was accepted may describe an old
      // completed job. Only fetch results of scans accepted before this poll.
      const requested = new Set(run.requested);
      try {
        const data = await request(run,'/api/devices');
        if (!current(run)) return;
        const available = new Set(data.devices.filter(d=>d.status!=='offline').map(d=>d.id));
        markOffline(s => !available.has(s.localDeviceId || s.localIcloudDeviceId));
        for (const id of run.requested) if (!available.has(id)) run.requested.delete(id);
        clearCards();
        const scanning = data.devices.some(d=>d.status==='scanning') || run.pending.size>0 ||
          [...run.requested].some(id=>!requested.has(id));
        for (const d of data.devices) {
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',d.name));
          card.append(node('span',d.status==='offline'?'Disconnected':amount(d.quota.used)+' used / '+amount(d.quota.total)));
          if(d.status==='offline') { card.append(node('span','Last inventory is not live capacity.'));cards.append(card);continue; }
          const button=node('button',d.status==='scanning'?'Scanning…':d.status==='complete'?'Rescan':d.status==='failed'?'Retry scan':'Scan files');
          button.disabled=scanning;
          button.onclick=async()=>{
            if(!current(run)||button.disabled||run.pending.size)return;
            button.disabled=true;run.pending.add(d.id);
            try {
              await request(run,'/api/scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:d.id})});
              if(!current(run))return;
              run.requested.add(d.id);
              status.textContent='Reading metadata…';
            } catch {if(current(run))status.textContent='Unable to start scan. Try again.';}
            finally {run.pending.delete(d.id);if(current(run))refresh(run);}
          };
          card.append(button);cards.append(card);
          if(d.status==='complete' && requested.has(d.id) && run.requested.has(d.id) && !run.pending.has(d.id)){
            const snapshot=await request(run,'/api/inventory/'+encodeURIComponent(d.id));
            if(!current(run))return;
            if(snapshot.localDeviceId!==d.id)throw Error('Inventory changed');
            upsert(snapshot);run.requested.delete(d.id);
          }
          if(d.status==='failed'){
            if(requested.has(d.id))run.requested.delete(d.id);
            card.append(node('span','Scan failed or device removed.'));
          }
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
        status.textContent=scanning?'Scanning file metadata — leave this window open.':'Drive discovery active · capacity is live; file listings are snapshots.';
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
      const run={controller:new AbortController(),session:null,timer:undefined,busy:false,
        requested:new Set(),pending:new Set(),importing:new Set(),importError:''};
      activeRun=run;
      discoverButton.hidden=true;discoverButton.disabled=true;stopButton.hidden=false;
      status.textContent='Starting local discovery…';
      try {
        run.session=await request(run,'/api/session',{},false);
        if(!current(run))return;
        await refresh(run);
        if(current(run))run.timer=setInterval(()=>refresh(run),3000);
      } catch {
        if(current(run))stop(run,'Local service unavailable. '+stoppedNote+' Choose Discover devices to retry.');
      }
    };
  })();
}
