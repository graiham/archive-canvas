/* Permission-free, aggregate-only scenario model. No file IDs, inventories or I/O. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ManualScenario=api;
})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const currencies=Object.freeze({GBP:2,USD:2,EUR:2,BRL:2,CAD:2,AUD:2,JPY:0,CHF:2,INR:2});
 const providers=Object.freeze({
  device:'Computer / device',icloud:'iCloud',gdrive:'Google Drive',dropbox:'Dropbox',onedrive:'OneDrive',
  othercloud:'Other cloud',disk:'External drive',nas:'NAS'
 });
 const maxRows=24,maxProspective=12;
 const prospectiveProviders=Object.freeze(Object.fromEntries(Object.entries(providers).filter(([key])=>key!=='device')));
 function blankProspective(provider,id){
  if(!Object.hasOwn(prospectiveProviders,provider))throw new Error('Choose a new storage type.');
  return {id,provider,name:prospectiveProviders[provider],enabled:false,capacity:'',bill:'',period:'monthly',upfront:''};
 }
 function blankRow(provider,id){
  if(!Object.hasOwn(providers,provider))throw new Error('Choose a storage type.');
  return {id,provider,name:providers[provider],enabled:true,capacity:'',used:'',bill:'',period:'monthly',
   alternative:false,altCapacity:'',altBill:'',altPeriod:'monthly',upfront:'',choice:'auto',relocatable:'',receive:false};
 }
 // Convert decimal user input directly to bounded integer units. Reject blanks,
 // exponent notation and excessive precision instead of silently rounding.
 function units(value,places,field,errors,{optional=false,positive=false}={}){
  const raw=String(value??'').trim(),m=/^(\d+)(?:\.(\d+))?$/.exec(raw);
  if(!raw&&optional)return 0;
  if(!m||(m[2]||'').length>places){
   errors.push(field+': enter '+(places?'a number with up to '+places+' decimal places':'a whole number')+'.');return null;
  }
  const result=Number(m[1])*10**places+Number((m[2]||'').padEnd(places,'0'));
  if(!Number.isSafeInteger(result)||result>1e12||result<0||(positive&&result===0)){
   errors.push(field+': enter a '+(positive?'positive':'non-negative')+' amount within range.');return null;
  }
  return result;
 }
 function annual(bill,period,errors,field){
  if(period!=='monthly'&&period!=='annual'){errors.push(field+': choose monthly or annual.');return null}
  return bill===null?null:bill*(period==='monthly'?12:1);
 }
 // Prospective locations are not holdings. Their costs must be explicitly
 // entered, including zero upfront/recurring cost when applicable. Invalid
 // proposals are reported separately and cannot invalidate the owned baseline.
 function evaluateProspective(entries,rows,options){
  if(!Array.isArray(entries)||entries.length>maxProspective)throw new Error('Invalid prospective storage list.');
  const ids=new Set(rows.map(r=>r.id));
  return entries.map(entry=>{
   if(!entry||typeof entry.id!=='string'||!entry.id.trim()||entry.id.length>80||ids.has(entry.id))
    throw new Error('Prospective storage must have a distinct ID.');
   ids.add(entry.id);
   const errors=[],result={id:entry.id,provider:entry.provider,name:entry.name,provenance:'manual-prospective',status:'excluded',errors};
   if(entry.enabled!==true)return result;
   if(!Object.hasOwn(prospectiveProviders,entry.provider))errors.push('Choose a new storage type.');
   if(typeof entry.name!=='string'||entry.name.length>80)errors.push('Enter a name of up to 80 characters.');
   const cap=units(entry.capacity,3,'New capacity (GB)',errors,{positive:true});
   const cost=annual(units(entry.bill,options.places,'New recurring bill',errors),entry.period,errors,'Billing period');
   const upfront=units(entry.upfront,options.places,'New one-time cost',errors);
   if(errors.length)return {...result,status:'incomplete'};
   return {...result,status:'ready',cap,annual:cost,upfront};
  });
 }
 function evaluateRow(row,options){
  const {places,years,headroom}=options,errors=[];
  if(row.enabled!==true)return {id:row.id,status:'excluded',errors,provenance:'manual',included:false};
  const cap=units(row.capacity,3,'Capacity (GB)',errors,{positive:true});
  const used=units(row.used,3,'Used (GB)',errors);
  const current=annual(units(row.bill,places,'Current bill',errors),row.period,errors,'Billing period');
  const relocatable=units(row.relocatable,3,'Potentially relocatable (GB)',errors,{optional:true});
  if(used!==null&&relocatable!==null&&relocatable>used)errors.push('Relocation allowance cannot exceed reported usage.');
  if(cap!==null&&used!==null&&used>cap)errors.push('Used space is greater than capacity.');
  let alt=null,selected=false,status='No alternative entered.';
  if(row.alternative===true){
   const altCap=units(row.altCapacity,3,'Alternative capacity (GB)',errors);
   const altAnnual=annual(units(row.altBill,places,'Alternative bill',errors),row.altPeriod,errors,'Alternative billing period');
   const upfront=units(row.upfront,places,'Additional one-time cost',errors,{optional:true});
   if(!['auto','keep','alternative'].includes(row.choice))errors.push('Choose a comparison mode.');
   if(altCap===0&&altAnnual!==null&&altAnnual!==0)errors.push('A zero-capacity alternative must have a zero recurring bill.');
   if(!errors.length){
    const fits=used*100<=altCap*headroom;
    const net=(current-altAnnual)*years-upfront;
    alt={cap:altCap,annual:altAnnual,upfront,fits,net,deltaAnnual:current-altAnnual};
    if(!fits)status=used>altCap?'Alternative cannot hold the reported used space.':'Alternative misses the selected headroom target.';
    else if(row.choice==='keep')status='Keeping current storage by choice.';
    else if(row.choice==='alternative'){selected=true;status='Comparing the selected alternative.'}
    else if(net>0){selected=true;status='Lower total cost over '+years+' year'+(years===1?'':'s')+'.'}
    else status='Keeping current storage costs no more over this horizon.';
   }
  }
  if(errors.length)return {id:row.id,status:'incomplete',errors,provenance:'manual',included:true,cap,used};
  return {id:row.id,provenance:'manual',included:true,errors,status,cap,used,currentAnnual:current,
   proposedCap:selected?alt.cap:cap,proposedAnnual:selected?alt.annual:current,upfront:selected?alt.upfront:0,
   alternative:alt,selected,relocatable,receive:row.receive===true,proposedUsed:used};
 }
 function evaluate(rows,{currency='GBP',region='',years=1,headroom=80}={}){
  if(typeof region!=='string'||region.length>60||!Object.hasOwn(currencies,currency)||![1,3,5].includes(years)||!Number.isInteger(headroom)||headroom<50||headroom>100)
   throw new Error('Invalid scenario settings.');
  if(!Array.isArray(rows)||rows.length>maxRows||new Set(rows.map(r=>r.id)).size!==rows.length)
   throw new Error('Invalid storage list.');
  const places=currencies[currency],results=rows.map(r=>evaluateRow(r,{places,years,headroom}));
  const active=results.filter(r=>r.included),complete=active.length>0&&active.every(r=>!r.errors.length);
  // An invalid included row must never silently disappear from the savings total.
  if(!complete)return {currency,region:region.trim(),places,years,headroom,rows:results,complete:false,totals:null,provenance:'manual'};
  return {currency,region:region.trim(),places,years,headroom,rows:results,complete:true,provenance:'manual',totals:totalsFor(results)};
 }
 function totalsFor(results){
  const active=results.filter(r=>r.included),sum=key=>active.reduce((s,r)=>s+r[key],0);
  const currentAnnual=sum('currentAnnual'),proposedAnnual=sum('proposedAnnual'),upfront=sum('upfront');
  const annualSaving=currentAnnual-proposedAnnual;
  return {
   count:active.filter(r=>!r.prospective).length,prospectiveCount:active.filter(r=>r.prospective).length,reportedUsed:sum('used'),currentAnnual,proposedAnnual,upfront,annualSaving,
   selected:active.filter(r=>r.selected).length,net:Object.fromEntries([1,3,5].map(y=>[y,annualSaving*y-upfront])),
   breakEvenMonths:annualSaving>0?upfront*12/annualSaving:null
  };
 }
 // Enumerate bounded, single-source/single-destination capacity what-ifs.
 // Nothing here represents identified files, backup copies or a runnable plan.
 // Source data stays reported in the original baseline; proposed balances are
 // merely hypothetical. Minimum relief to fit the entered alternative is used.
 function compareRelocations(rows,options={},prospectiveEntries=[]){
  const baseline=evaluate(rows,options),candidates=[];
  const prospects=evaluateProspective(prospectiveEntries,rows,baseline);
  if(!baseline.complete)return {baseline,candidates,prospects};
  const {years,headroom}=baseline,inputs=new Map(rows.map(r=>[r.id,r]));
  const active=baseline.rows.filter(r=>r.included);
  const limit=cap=>Math.floor(cap*headroom/100);
  function projectSource(r,source,amount){
   const alt=source.alternative;
   return {...r,selected:true,proposedUsed:r.used-amount,proposedCap:alt.cap,proposedAnnual:alt.annual,upfront:alt.upfront,
    status:'Hypothetical source: lower tier after reported usage is reassigned.'};
  }
  function addCandidate(source,destination,amount,tier,projected,requiresNewStorage=false){
   const totals=totalsFor(projected),delta=totals.net[years]-baseline.totals.net[years];
   const id=JSON.stringify([source.id,destination.id,tier]);
   candidates.push({id,source:source.id,destination:destination.id,amount,destinationTier:tier,requiresNewStorage,
    incrementalNet:delta,scenario:{...baseline,rows:projected,totals,
     relocation:{source:source.id,destination:destination.id,amount,provenance:'manual-what-if',executable:false,requiresNewStorage}}});
  }

  for(const source of active){
   const alt=source.alternative,input=inputs.get(source.id);
   if(!alt||alt.fits||input.choice==='keep'||!source.relocatable)continue;
   const amount=source.used-limit(alt.cap);
   if(amount<=0||amount>source.relocatable)continue;
   for(const destination of active){
    if(source.id===destination.id||!destination.receive)continue;
    const destInput=inputs.get(destination.id);
    const current={key:'current',cap:destination.cap,annual:destination.currentAnnual,upfront:0,selected:false};
    const other=destination.alternative&&{key:'alternative',cap:destination.alternative.cap,annual:destination.alternative.annual,upfront:destination.alternative.upfront,selected:true};
    // Respect pinned/forced comparison choices; auto mode can compare both
    // entered destination tiers, including an upgrade whose price was supplied.
    const tiers=destInput.choice==='keep'||!other?[current]:
     destInput.choice==='alternative'?[destination.selected?other:current]:[current,other];
    for(const tier of tiers){
     if(destination.used+amount>limit(tier.cap))continue;
     const projected=baseline.rows.map(r=>r.id===source.id?projectSource(r,source,amount):r.id===destination.id?{
      ...r,selected:tier.selected,proposedUsed:r.used+amount,proposedCap:tier.cap,proposedAnnual:tier.annual,upfront:tier.upfront,
      status:'Hypothetical destination: includes the reassigned amount.'
     }:r);
     addCandidate(source,destination,amount,tier.key,projected);
    }
   }
   // Each new-storage scenario is an independent, explicitly enabled
   // alternative, never a purchased item or part of the baseline holdings.
   for(const destination of prospects){
    if(destination.status!=='ready'||amount>limit(destination.cap))continue;
    const projected=baseline.rows.map(r=>r.id===source.id?projectSource(r,source,amount):r);
    projected.push({
     id:destination.id,provider:destination.provider,name:destination.name,prospective:true,
     provenance:'manual-prospective',included:true,errors:[],cap:0,used:0,currentAnnual:0,receive:true,
     proposedCap:destination.cap,proposedUsed:amount,proposedAnnual:destination.annual,
     upfront:destination.upfront,selected:true,alternative:null,
     status:'Hypothetical new storage: not owned or provisioned.'
    });
    addCandidate(source,destination,amount,'prospective',projected,true);
   }
  }
  candidates.sort((a,b)=>b.incrementalNet-a.incrementalNet||a.amount-b.amount||a.id.localeCompare(b.id));
  return {baseline,candidates,prospects};
 }

 // A global no-action preview is separate from per-row tier choices and
 // relocation candidates. Never mutate the baseline or entered options.
 function keepCurrentScenario(baseline){
  const rows=baseline.rows.map(r=>!r.included||r.errors.length?r:{
   ...r,selected:false,proposedUsed:r.used,proposedCap:r.cap,
   proposedAnnual:r.currentAnnual,upfront:0,status:'Keeping current storage in this preview.'
  });
  return {...baseline,rows,keepCurrent:true,totals:baseline.complete?totalsFor(rows):null};
 }

 // A fixed scenario is evaluated over all three horizons. The chosen horizon
 // determines the best modeled no-new-location comparator; do not silently
 // switch plans in the other columns. Keeping everything is always a valid
 // financial reference, even if a user forces a more expensive alternative.
 function costComparison(comparison,selectedId='',keepCurrent=false){
  const {baseline,candidates}=comparison;
  if(!baseline.totals)return null;
  const years=baseline.years,currentAnnual=baseline.totals.currentAnnual,horizons=[1,3,5];
  const describe=(kind,annual,upfront,candidateId='')=>{
   const recurringSaving=currentAnnual-annual;
   const total=Object.fromEntries(horizons.map(y=>[y,annual*y+upfront]));
   return {kind,candidateId,annual,upfront,total,net:Object.fromEntries(horizons.map(y=>[y,currentAnnual*y-total[y]])),
    breakEvenMonths:recurringSaving>0?upfront*12/recurringSaving:null};
  };
  const current=describe('current',currentAnnual,0);
  const noRelocation=describe('baseline',baseline.totals.proposedAnnual,baseline.totals.upfront);
  const forCandidate=c=>describe('relocation',c.scenario.totals.proposedAnnual,c.scenario.totals.upfront,c.id);
  const selected=candidates.find(c=>c.id===selectedId);
  const bestOwned=candidates.find(c=>!c.requiresNewStorage);
  let withoutNewStorage=current;
  for(const choice of [noRelocation,...(bestOwned?[forCandidate(bestOwned)]:[])]){
   if(choice.net[years]>withoutNewStorage.net[years])withoutNewStorage=choice;
  }
  return {years,current,withoutNewStorage,selected:keepCurrent?current:selected?forCandidate(selected):noRelocation,
   currentOverTarget:baseline.rows.filter(r=>r.included&&r.used*100>r.cap*baseline.headroom).length};
 }

 // Explicit, portable aggregate estimate format, independent of any browser
 // storage, file inventory, connection, transfer or calculated result.
 // Version 1 deliberately omits free-text names and region notes. Reopening
 // restores generic provider labels; currency and every numeric input survive.
 const scenarioFormat='archive-canvas-manual-estimate',scenarioVersion=1,maxScenarioChars=65536;
 const ownedSaveFields=['id','provider','enabled','capacity','used','bill','period','alternative',
  'altCapacity','altBill','altPeriod','upfront','choice','relocatable','receive'];
 const prospectiveSaveFields=['id','provider','enabled','capacity','bill','period','upfront'];
 function exactFields(value,fields){
  if(!value||typeof value!=='object'||Array.isArray(value)||
   Object.keys(value).length!==fields.length||!Object.keys(value).every(k=>fields.includes(k))||
   !fields.every(k=>Object.hasOwn(value,k)))
   throw new Error('Unexpected or missing fields in manual estimate.');
 }
 function safeDecimal(value,places){
  // Blank inputs are valid drafts. The evaluator, not the file codec, decides
  // whether a complete estimate is possible (e.g. zero capacity or used > cap).
  if(typeof value!=='string'||value.length>32||value!==value.trim()||
   (value!==''&&!/^\d+(?:\.\d+)?$/.test(value)))
   throw new Error('Invalid numeric input in manual estimate.');
  const errors=[];
  units(value,places,'Saved input',errors,{optional:true});
  if(errors.length)throw new Error('Numeric input exceeds supported precision or range.');
  return value;
 }
 function saveSettings(input,fromUi){
  exactFields(input,fromUi?['currency','region','years','headroom']:['currency','years','headroom']);
  if(typeof input.currency!=='string'||!Object.hasOwn(currencies,input.currency)||
   ![1,3,5].includes(input.years)||!Number.isInteger(input.headroom)||input.headroom<50||input.headroom>100||
   (fromUi&&(typeof input.region!=='string'||input.region.length>60)))
   throw new Error('Invalid saved estimate settings.');
  return {currency:input.currency,years:input.years,headroom:input.headroom};
 }
 function saveRows(rows,isProspective,places,fromUi){
  const fields=isProspective?prospectiveSaveFields:ownedSaveFields;
  const recognised=isProspective?prospectiveProviders:providers;
  const idPattern=isProspective?/^prospective-[1-9]\d{0,8}$/:/^manual-[1-9]\d{0,8}$/;
  if(!Array.isArray(rows)||rows.length>(isProspective?maxProspective:maxRows))
   throw new Error('Too many or invalid saved storage entries.');
  const seen=new Set(),clean=[];
  for(const row of rows){
   exactFields(row,fromUi?[...fields,'name']:fields);
   if(typeof row.id!=='string'||!idPattern.test(row.id)||seen.has(row.id)||
    typeof row.provider!=='string'||!Object.hasOwn(recognised,row.provider)||
    typeof row.enabled!=='boolean'||!['monthly','annual'].includes(row.period)||
    (fromUi&&(typeof row.name!=='string'||row.name.length>80)))
    throw new Error('Invalid storage entry in manual estimate.');
   seen.add(row.id);
   const shared={id:row.id,provider:row.provider,enabled:row.enabled,
    capacity:safeDecimal(row.capacity,3),bill:safeDecimal(row.bill,places),period:row.period,
    upfront:safeDecimal(row.upfront,places)};
   if(isProspective){clean.push(shared);continue}
   if(typeof row.alternative!=='boolean'||typeof row.receive!=='boolean'||
    !['auto','keep','alternative'].includes(row.choice)||!['monthly','annual'].includes(row.altPeriod))
    throw new Error('Invalid saved comparison preferences.');
   clean.push({...shared,used:safeDecimal(row.used,3),alternative:row.alternative,
    altCapacity:safeDecimal(row.altCapacity,3),altBill:safeDecimal(row.altBill,places),
    altPeriod:row.altPeriod,choice:row.choice,relocatable:safeDecimal(row.relocatable,3),receive:row.receive});
  }
  return clean;
 }
 function reopenDocument(document){
  exactFields(document,['format','version','settings','rows','prospective','preview']);
  if(document.format!==scenarioFormat||document.version!==scenarioVersion)
   throw new Error('Unsupported manual estimate format or version.');
  const settings={...saveSettings(document.settings,false),region:''},places=currencies[settings.currency];
  const rows=saveRows(document.rows,false,places,false).map(r=>({...r,name:providers[r.provider]}));
  const prospective=saveRows(document.prospective,true,places,false).map(r=>({...r,name:prospectiveProviders[r.provider]}));
  exactFields(document.preview,['keepCurrent','selectedId']);
  const {keepCurrent,selectedId}=document.preview;
  if(typeof keepCurrent!=='boolean'||typeof selectedId!=='string'||selectedId.length>100||
   (keepCurrent&&!rows.some(r=>r.enabled)))
   throw new Error('Invalid saved preview selection.');
  // Never trust a claimed saving, result, or plan in a saved document. A
  // chosen comparison must still exist when recomputed from the entered inputs.
  if(selectedId&&!compareRelocations(rows,settings,prospective).candidates.some(c=>c.id===selectedId))
   throw new Error('The saved comparison no longer fits the entered assumptions.');
  return {rows,prospective,settings,keepCurrent,selectedId};
 }
 function encodeManualScenario(input){
  exactFields(input,['rows','prospective','settings','keepCurrent','selectedId']);
  const settings=saveSettings(input.settings,true),places=currencies[settings.currency];
  const document={format:scenarioFormat,version:scenarioVersion,settings,
   rows:saveRows(input.rows,false,places,true),
   prospective:saveRows(input.prospective,true,places,true),
   preview:{keepCurrent:input.keepCurrent,selectedId:input.selectedId}};
  // Validate the whole projected payload including the chosen candidate before
  // emitting text; no original free-form label or user-supplied object is copied.
  reopenDocument(document);
  const text=JSON.stringify(document,null,2)+'\n';
  if(text.length>maxScenarioChars)throw new Error('Manual estimate is too large.');
  return text;
 }
 function decodeManualScenario(text){
  if(typeof text!=='string'||text.length>maxScenarioChars)
   throw new Error('Manual estimate is too large or is not text.');
  let document;
  try{document=JSON.parse(text)}catch{throw new Error('Invalid manual estimate JSON.')}
  return reopenDocument(document);
 }

 return {currencies,providers,prospectiveProviders,maxRows,maxProspective,blankRow,blankProspective,evaluate,compareRelocations,keepCurrentScenario,costComparison,scenarioFormat,scenarioVersion,maxScenarioChars,encodeManualScenario,decodeManualScenario};
});
