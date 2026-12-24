'use strict';
const assert=require('node:assert/strict');
const {capacity,distinct,plan}=require('./prototypes/real_archive_plan.js');
const mkFile=(path,sizeBytes,id=path,more={})=>({path,sizeBytes,id,modified:'2014-01-02',...more});
const source={provider:'iCloud Photos',remote:'Videos',files:[
  mkFile('big.mov',3759000001,'a'),mkFile('medium.mov',1000000003,'b'),
  mkFile('tiny.mov',17,'c'),mkFile('repeated.mov',3759000001,'a'),
  mkFile('unknown-size.mov',null),mkFile('unknown-date.mov',12,'x',{modified:null}),
  mkFile('protected.mov',19,'y',{protected:true})
]};
const disk={provider:'Local folder / drive',folder:'/Volumes/ExampleA',quota:{total:9000000000,used:3000000000,free:6000000000},files:[]};
const cloud={provider:'Google Drive',remote:'Example',quota:{total:8000000000,used:4000000000,free:5000000000},files:[]};
const opts={source,files:source.files,destinations:[disk,cloud],attested:true};
assert.equal(capacity(cloud),4000000000);
assert.equal(capacity({quota:{free:0}}),0);
assert.equal(capacity({quota:{total:10}}),null);
assert.equal(capacity({quota:{total:10,used:15}}),0);
assert.equal(capacity({quota:{free:-1}}),null);
assert.equal(capacity({quota:{free:1.2}}),null);
assert.equal(capacity({quota:{free:Number.MAX_SAFE_INTEGER+1}}),null);
const before=JSON.stringify(opts);
const p=plan(opts);
assert.deepEqual(p.accepted.map(f=>f.id),['a']);
assert.deepEqual(p.deferred.map(f=>f.id),['b','c']); // strict priority prefix
assert.equal(p.excluded.length,4);
assert.equal(p.selectedBytes,4759000021);
assert.equal(p.copyBytes,3759000001);
assert.deepEqual(p.spaces.map(s=>s.remainingBytes),[2240999999,240999999]);
assert.deepEqual(p.spaces.map(s=>s.copyBytes),[3759000001,3759000001]);
assert.equal(p.sourceBytesReleased,0);
assert.equal(JSON.stringify(opts),before);
assert.throws(()=>plan({...opts,attested:false}),/Confirm/);
assert.throws(()=>plan({...opts,destinations:[disk]}),/Choose 2/);
assert.throws(()=>plan({...opts,destinations:[disk,disk]}),/separate/);
assert.throws(()=>plan({...opts,destinations:[disk,{...cloud,demo:true}]}),/mixed/);
assert.throws(()=>plan({...opts,destinations:[disk,{...cloud,quota:null}]}),/unknown/);
assert.throws(()=>plan({...opts,destinations:[cloud,{...cloud,remote:'Other'}]}),/separate/);
assert.throws(()=>plan({...opts,destinations:[disk,{...disk,folder:'/Volumes/ExampleA/sub'}]}),/separate/);
assert(!distinct(disk,{...disk,folder:'/Volumes/ExampleA/'}));
assert(!distinct(disk,{...disk,folder:'/'}));
assert.throws(()=>plan({...opts,source:cloud,destinations:[disk,cloud]}),/separate/);
const single=plan({...opts,destinations:[disk],allowSingle:true});
assert.equal(single.mode,'single-destination-risk');
assert.equal(single.copyBytes,4759000021);
assert.equal(single.sourceBytesReleased,0);
const exact=plan({...opts,destinations:[{...disk,quota:{free:3759000001}},cloud]});
assert.equal(exact.spaces[0].remainingBytes,0);
const none=plan({...opts,destinations:[{...disk,quota:{free:15}},cloud]});
assert.equal(none.accepted.length,0);
assert.equal(none.deferred.length,3);
const nonmembers=plan({...opts,files:[{...source.files[0]},source.files[0],source.files[0]]});
assert.equal(nonmembers.accepted.length,1);assert.equal(nonmembers.excluded.length,2);
const many=Array.from({length:135556},(_,i)=>mkFile('file'+i,1000+i));
const largeSource={...source,files:many};
const large=plan({source:largeSource,files:many,destinations:[{...disk,quota:{free:9e12}},{...cloud,quota:{free:9e12}}],attested:true});
assert.equal(large.accepted.length,many.length);
assert.equal(large.copyBytes,many.reduce((n,f)=>n+f.sizeBytes,0));
assert.equal(large.sourceBytesReleased,0);
console.log('Real archive plan: exact bytes, conservative quota, two-copy and single-copy policies, stale/unknown capacity, protected/duplicate/unknown data, same provider and overlapping folders, strict file ordering, no mutation, and 135,556-file inventory passed.');
