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
 const maxRows=24;
 function blankRow(provider,id){
  if(!Object.hasOwn(providers,provider))throw new Error('Choose a storage type.');
  return {id,provider,name:providers[provider],enabled:true,capacity:'',used:'',bill:'',period:'monthly',
   alternative:false,altCapacity:'',altBill:'',altPeriod:'monthly',upfront:'',choice:'auto'};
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
 function evaluateRow(row,options){
  const {places,years,headroom}=options,errors=[];
  if(row.enabled!==true)return {id:row.id,status:'excluded',errors,provenance:'manual',included:false};
  const cap=units(row.capacity,3,'Capacity (GB)',errors,{positive:true});
  const used=units(row.used,3,'Used (GB)',errors);
  const current=annual(units(row.bill,places,'Current bill',errors),row.period,errors,'Billing period');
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
   alternative:alt,selected};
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
  const sum=key=>active.reduce((s,r)=>s+r[key],0);
  const currentAnnual=sum('currentAnnual'),proposedAnnual=sum('proposedAnnual'),upfront=sum('upfront');
  const annualSaving=currentAnnual-proposedAnnual;
  return {currency,region:region.trim(),places,years,headroom,rows:results,complete:true,provenance:'manual',totals:{
   count:active.length,reportedUsed:sum('used'),currentAnnual,proposedAnnual,upfront,annualSaving,
   selected:active.filter(r=>r.selected).length,net:Object.fromEntries([1,3,5].map(y=>[y,annualSaving*y-upfront])),
   breakEvenMonths:annualSaving>0?upfront*12/annualSaving:null
  }};
 }
 return {currencies,providers,maxRows,blankRow,evaluate};
});
