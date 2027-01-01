/* Archive Canvas: exact-byte, copy-only planning. No I/O, no execution hooks. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.RealArchivePlan=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const LOCAL='Local folder / drive';
  const providers=new Set(['Dropbox','Google Drive','OneDrive',LOCAL]);
  const integer=n=>Number.isSafeInteger(n)&&n>=0;
  const add=(a,b)=>{if(!integer(a+b))throw Error('Inventory exceeds safe byte precision');return a+b};
  function capacity(snapshot){
    const q=snapshot?.quota||{};
    const free=integer(q.free)?q.free:null;
    const computed=integer(q.total)&&integer(q.used)?Math.max(0,q.total-q.used):null;
    if(free===null&&computed===null)return null;
    return free===null?computed:computed===null?free:Math.min(free,computed);
  }
  function distinct(a,b){
    if(!a||!b||a===b)return false;
    // Cloud accounts on one provider are not independent in this alpha.
    if(a.provider===b.provider&&a.provider!==LOCAL)return false;
    if(a.provider===LOCAL&&b.provider===LOCAL){
      // Same or nested folder is never independent. Different paths still need attestation.
      if(typeof a.folder!=='string'||typeof b.folder!=='string'||!a.folder||!b.folder)return false;
      const path=s=>s.replace(/\/+$/,'')||'/';
      const x=path(a.folder),y=path(b.folder);
      if(x===y||x==='/'||y==='/'||x.startsWith(y+'/')||y.startsWith(x+'/'))return false;
    }
    return true;
  }
  function plan({source,files,destinations,allowSingle=false,attested=false}){
    if(!source||!Array.isArray(source.files)||!Array.isArray(files)||!Array.isArray(destinations))throw Error('Invalid planning input');
    const required=allowSingle?1:2;
    if(destinations.length!==required)throw Error('Choose '+required+' distinct destination'+(required===1?'':'s'));
    if(!attested)throw Error('Confirm the destinations are separate from the source and from each other');
    const spaces=[];
    for(let i=0;i<destinations.length;i++){
      const d=destinations[i];
      if(!providers.has(d?.provider))throw Error('Unsupported destination inventory');
      if(Boolean(d.demo)!==Boolean(source.demo))throw Error('Example and real inventories cannot be mixed');
      if(!distinct(source,d)||destinations.slice(0,i).some(other=>!distinct(other,d)))throw Error('Destinations must be on separate providers or non-overlapping local paths');
      const free=capacity(d);
      if(free===null)throw Error('Destination free capacity is unknown; import a quota-bearing snapshot');
      // These are logical-byte estimates from a point-in-time snapshot, not a live guarantee.
      spaces.push({snapshot:d,freeBytes:free,remainingBytes:free,copyBytes:0});
    }
    // Object identity ties selections to the active imported snapshot. The planner independently
    // excludes repeated IDs/paths, unknown sizes/dates, and rows the caller did not select.
    const sourceSet=new Set(source.files),identities=new Set(),seen=new Set(),unique=new Set();
    for(const f of source.files){
      if(!f||typeof f.path!=='string'||!f.path)continue;
      const id=typeof f.id==='string'&&f.id?'id:'+f.id:'path:'+f.path;
      if(identities.has(id))continue;
      identities.add(id);
      if(!f.duplicateId)unique.add(f);
    }
    const accepted=[],excluded=[],deferred=[];
    let selectedBytes=0,copyBytes=0,blocked=false;
    for(const f of files){
      if(!sourceSet.has(f)||!unique.has(f)||seen.has(f)||f.protected===true||f.fixed===true||!integer(f?.sizeBytes)||!f.sizeBytes||
         typeof f.modified!=='string'||!Number.isFinite(Date.parse(f.modified))){
        excluded.push(f);continue;
      }
      seen.add(f);selectedBytes=add(selectedBytes,f.sizeBytes);
      // Strict prefix: do not silently bypass a larger/higher-priority candidate to fit another.
      if(blocked||spaces.some(s=>s.remainingBytes<f.sizeBytes)){blocked=true;deferred.push(f);continue;}
      accepted.push(f);copyBytes=add(copyBytes,f.sizeBytes);
      for(const s of spaces){s.remainingBytes-=f.sizeBytes;s.copyBytes=add(s.copyBytes,f.sizeBytes);}
    }
    return {accepted,excluded,deferred,spaces,selectedBytes,copyBytes,
      sourceBytesReleased:0,mode:allowSingle?'single-destination-risk':'two-destination-preview'};
  }
  return {capacity,distinct,plan};
});
