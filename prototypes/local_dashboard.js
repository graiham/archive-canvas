/* Local dashboard adapter. No network requests on the hosted preview. */
if (location.hostname === '127.0.0.1' && location.protocol === 'http:') {
  (async () => {
    const section = $('local-connections'), cards = $('local-device-cards'), cloud = $('local-cloud-cards');
    const status = $('local-status'), icloud = $('local-icloud-cards'), loaded = new Set(), pending = new Set();
    const importing = new Set(), releaseCards=$('local-release-cards');
    let importError = '';
    let busy = false, session;
    const discoverButton=$('local-discover');
    const get = async (path, authenticated=false) => {
      const r = await fetch(path, {cache:'no-store', ...(authenticated?{headers:{'X-Archive-Token':session.token}}:{})});
      if (!r.ok) throw Error('Local service unavailable');
      return r.json();
    };
    const node = (tag, text) => { const el = document.createElement(tag); el.textContent = text; return el; };
    const amount = n => n >= 1e12 ? fmt(n/1e12,2)+' TB' : gb(n);
    function upsert(snapshot) {
      const item = hydrate(safeSnapshot(snapshot));
      if (sources.every(s => s.demo)) sources=[];
      const index = sources.findIndex(s=>s.localDeviceId===item.localDeviceId);
      source = index < 0 ? sources.push(item)-1 : index;
      if (index >= 0) sources[index]=item;
      selected.clear();page=0;tabKey='';rebuild(false);
      $('message').textContent='Local scan imported automatically. No data uploaded.';
    }
    async function importIcloud(entry) {
      if (importing.has(entry.id)) return;
      importing.add(entry.id); importError='';
      try {
        const result=await get('/api/icloud-inventory/'+encodeURIComponent(entry.id),true);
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
        importError='Could not import the detected inventory. It may be invalid or the drive may have changed.';
      } finally {
        importing.delete(entry.id);refresh();
      }
    }
    async function refresh() {
      if (busy) return;
      busy=true;
      try {
        const data = await get('/api/devices',true);
        const available = new Set(data.devices.filter(d=>d.status!=='offline').map(d=>d.id));
        let changed = false;
        for (const s of sources) {
          if (s.localDeviceId && !available.has(s.localDeviceId) && !s.localOffline) {
            s.quota=null;s.localOffline=true;s.remote+=' (offline)';loaded.delete(s.localDeviceId);changed=true;
          }
        }
        if (changed) {tabKey='';render();}
        cards.replaceChildren();cloud.replaceChildren();icloud.replaceChildren();releaseCards.replaceChildren();
        const scanning = data.devices.some(d=>d.status==='scanning') || pending.size>0;
        for (const d of data.devices) {
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',d.name));
          card.append(node('span',d.status==='offline'?'Disconnected':amount(d.quota.used)+' used / '+amount(d.quota.total)));
          if(d.status==='offline') { card.append(node('span','Last inventory is not live capacity.'));cards.append(card);continue; }
          const button=node('button',d.status==='scanning'?'Scanning…':d.status==='complete'?'Rescan':d.status==='failed'?'Retry scan':'Scan files');
          button.disabled=scanning;
          button.onclick=async()=>{
            button.disabled=true;pending.add(d.id);loaded.delete(d.id);
            try {
              const r=await fetch('/api/scan',{method:'POST',headers:{'Content-Type':'application/json','X-Archive-Token':session.token},body:JSON.stringify({id:d.id})});
              if(!r.ok)throw Error();
              status.textContent='Reading metadata…';
            } catch {status.textContent='Unable to start scan. Try again.';}
            finally {pending.delete(d.id);refresh();}
          };
          card.append(button);cards.append(card);
          if(d.status==='complete' && !loaded.has(d.id)){
            upsert(await get('/api/inventory/'+encodeURIComponent(d.id),true));loaded.add(d.id);
          }
          if(d.status==='failed')card.append(node('span','Scan failed or device removed.'));
        }
        const inventories=data.icloudInventories||[];
        if(!inventories.length)icloud.append(node('span','No existing video inventory detected on connected drives.'));
        for(const entry of inventories){
          const card=node('div','');card.className='connect-tile';
          card.append(node('strong',entry.deviceName),node('span',entry.name),
            node('span','File saved '+entry.modified.slice(0,10)+' · videos only'));
          const imported=sources.some(s=>s.localIcloudId===entry.id);
          const button=node('button',imported?'Imported':importing.has(entry.id)?'Importing…':'Use existing inventory');
          button.disabled=imported||importing.has(entry.id);
          button.onclick=()=>{button.disabled=true;return importIcloud(entry);};
          card.append(button);icloud.append(card);
        }
        if(importError)icloud.append(node('span',importError));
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
        status.textContent=scanning?'Scanning file metadata — leave this window open.':'Drive discovery active · capacity is live; file listings are snapshots.';
      } catch {status.textContent='Local service disconnected. Restart Archive Canvas to refresh.';}
      finally {busy=false;}
    }
    section.hidden=false;
    // The extracted desktop bundle already contains the CLI helper.
    // Do not offer a hosted-only ZIP through the static allowlist.
    $('helper-download').hidden=true;
    $('helper-hosted-setup').hidden=true;
    $('helper-local').hidden=false;
    $('helper-local-setup').hidden=false;
    status.textContent='Discovery is off.';
    discoverButton.onclick=async()=>{
      if(discoverButton.disabled)return;
      discoverButton.disabled=true;
      status.textContent='Starting local discovery…';
      try {
        session=await get('/api/session');
        await refresh();
        setInterval(refresh,3000);
        discoverButton.hidden=true;
      } catch {
        discoverButton.disabled=false;
        status.textContent='Local service unavailable. Restart Archive Canvas and try again.';
      }
    };
  })();
}
