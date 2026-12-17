import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {parseCommand, scheduleTime, scheduleReviewed, assertImmediateUnscheduled, publishReviewedNow, findReviewedUpload, conflictingUploadIntent} from '../scripts/youtube-native-schedule.mjs';

const now=()=>Date.parse('2026-12-18T00:00:00Z');
const raw='2026-12-18T20:00:00+09:00', normalized='2026-12-18T11:00:00.000Z', id='abcdefghijk';
const ready=(extra={},video={})=>({id,etag:'version-1',status:{privacyStatus:'private',uploadStatus:'processed',embeddable:false,license:'youtube',publicStatsViewable:false,selfDeclaredMadeForKids:false,...extra},...video});
const workflow=(path)=>readFileSync(new URL('../.github/workflows/'+path,import.meta.url),'utf8');

test('owner command grammar for AW and Dopa; existing release remains unchanged',()=>{
 for(const series of ['aw','dopa']){
  const clipId=series+'-004-example';
  assert.deepEqual(parseCommand('/'+series+'-schedule '+clipId+' '+raw,series,now()),{clipId,publishAt:normalized});
  assert.deepEqual(parseCommand('/'+series+'-release '+clipId,series,now()),{clipId,publishAt:''});
  for(const cmd of ['/aw-schedule x '+raw,'/'+series+'-schedule '+clipId,'/'+series+'-release '+clipId+' '+raw,'/'+series+'-schedule '+clipId+' '+raw+'\n','/'+series+'-schedule '+clipId+' '+raw+';evil'])
   assert.throws(()=>parseCommand(cmd,series,now()));
 }
});
test('test CLI used in both workflows, including rejection',()=>{
 const future=new Date(Date.now()+3600_000).toISOString().replace(/\.\d{3}Z$/,'Z');
 for(const series of ['aw','dopa']){
  const r=spawnSync(process.execPath,['scripts/youtube-native-schedule.mjs',series,'/'+series+'-schedule '+series+'-001-example '+future],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(JSON.parse(r.stdout),{clipId:series+'-001-example',publishAt:new Date(future).toISOString()});
 }
 const r=spawnSync(process.execPath,['scripts/youtube-native-schedule.mjs','aw','/aw-schedule aw-001-example 2020-01-01T00:00:00Z'],{encoding:'utf8'});
 assert.notEqual(r.status,0);
 assert.equal(r.stdout,'');
});
test('both workflows keep existing owner and issue gates; Dopa schedules without Instagram secrets',()=>{
 const aw=workflow('annotated-world-delivery.yml'), dopa=workflow('dopa-reviewed-release.yml');
 for(const [s,w] of [['aw',aw],['dopa',dopa]]){
  assert.match(w,/github.event.comment.user.id == 63096515 && github.event.issue.user.id == 63096515 && github.event.issue.number == 31 && github.event.issue.pull_request == null/);
  assert.ok(w.includes("startsWith(github.event.comment.body, '/"+s+"-schedule ')"));
  assert.ok(w.includes('node scripts/youtube-native-schedule.mjs '+s+' "$COMMAND"'));
  assert.doesNotMatch(w,/\n  schedule:/);
 }
 const step=dopa.split('name: Schedule exact YouTube video only')[1].split('name: Release only authorized platforms')[0];
 assert.doesNotMatch(step,/INSTAGRAM/);
 assert.match(step,/NATIVE_PUBLISH_AT != ''/);
});
test('reject invalid, past, near-past, or timezone-free times',()=>{
 for(const ts of ['2026-12-18T20:00:00','2026-02-30T20:00:00Z','2026-12-18T24:00:00Z','2026-12-18T20:00:00+15:00','2026-12-18T20:00:00+09:60','2026-12-17T20:00:00Z','2026-12-18T00:04:59Z'])
  assert.throws(()=>scheduleTime(ts,now()));
});
test('only private+publishAt with existing mutable settings; readback, not write response, is success',async()=>{
 assert.equal(scheduleTime(normalized,now()),normalized); // canonical workflow env is also accepted by the worker
 const reads=[ready({containsSyntheticMedia:true}),ready(),ready({publishAt:normalized})];
 const mutations=[];
 const result=await scheduleReviewed({raw,expectedId:id,now,read:async()=>reads.shift(),write:async(...args)=>{mutations.push(args);return {status:'irrelevant'}},wait:async()=>{}});
 assert.equal(result,normalized);
 assert.deepEqual(mutations,[[{privacyStatus:'private',publishAt:normalized,embeddable:false,license:'youtube',publicStatsViewable:false,selfDeclaredMadeForKids:false,containsSyntheticMedia:true},'"version-1"']]);
 assert.equal(reads.length,0);
});
test('already matching reservation is idempotent; immediate release refuses a reserved video',async()=>{
 const v=ready({publishAt:'2026-12-18T20:00:00+09:00'});
 assert.equal(await scheduleReviewed({raw,expectedId:id,now,read:async()=>v,write:async()=>assert.fail('no write')}),normalized);
 assert.throws(()=>assertImmediateUnscheduled(v));
 assert.doesNotThrow(()=>assertImmediateUnscheduled(ready()));
});
test('a different reservation, wrong ID, public/unlisted or processing/failure blocks changes',async()=>{
 for(const v of [ready({publishAt:'2026-12-19T11:00:00Z'}),ready({privacyStatus:'public'}),ready({privacyStatus:'unlisted'}),ready({}, {id:'wrong-id'}),ready({uploadStatus:'uploaded'}),ready({}, {processingDetails:{processingStatus:'processing'}}),ready({uploadStatus:'rejected'}),ready({},{etag:undefined})]){
  await assert.rejects(()=>scheduleReviewed({raw,expectedId:id,now,read:async()=>v,write:async()=>assert.fail('no write')}));
 }
});
test('time expires during reads, so mutation is refused',async()=>{
 let t=now();
 await assert.rejects(()=>scheduleReviewed({raw,expectedId:id,now:()=>t,read:async()=>{t=Date.parse(normalized)-100;return ready()},write:async()=>assert.fail('no write')}),/five minutes/);
});
test('missing schedule readback fails and neither HTTP nor verification failure retries a mutation',async()=>{
 for(const failWrite of [false,true]){
  let writes=0;
  await assert.rejects(()=>scheduleReviewed({raw,expectedId:id,now,read:async()=>ready(),write:async()=>{writes++;if(failWrite)throw Error('uncertain response')},wait:async()=>{}}),failWrite?/uncertain/:/readback/);
  assert.equal(writes,1);
 }
});

test('fresh final read blocks immediate release if Studio scheduled while waiting',async()=>{
 await assert.rejects(()=>publishReviewedNow({expectedId:id,read:async()=>ready({publishAt:normalized}),write:async()=>assert.fail('no write')}),/reservation/);
});
test('immediate release keeps mutable state and requires strong ETag, except idempotent already public',async()=>{
 const writes=[];
 const write=async(...args)=>writes.push(args);
 await publishReviewedNow({expectedId:id,read:async()=>ready({containsSyntheticMedia:true},{etag:'"new-version"'}),write});
 assert.deepEqual(writes,[[{privacyStatus:'public',embeddable:false,license:'youtube',publicStatsViewable:false,selfDeclaredMadeForKids:false,containsSyntheticMedia:true},'"new-version"']]);
 for(const etag of [undefined,'', '*','W/"weak"','has whitespace']) {
  await assert.rejects(()=>publishReviewedNow({expectedId:id,read:async()=>ready({},{etag}),write}),/ETag/);
  await assert.rejects(()=>scheduleReviewed({raw,expectedId:id,now,read:async()=>ready({},{etag}),write}),/ETag/);
 }
 await publishReviewedNow({expectedId:id,read:async()=>ready({privacyStatus:'public'},{etag:undefined}),write});
 assert.equal(writes.length,1);
});
test('both mutation paths propagate 409/412 and never retry',async()=>{
 for(const code of [409,412]) for(const run of [scheduleReviewed,publishReviewedNow]){
  let writes=0;
  await assert.rejects(()=>run({raw,expectedId:id,now,read:async()=>ready(),write:async()=>{
   writes++;throw Object.assign(Error('conflict '+code),{code});
  },wait:async()=>{}}),{code});
  assert.equal(writes,1);
 }
});
test('both real callers condition every status mutation and disable retry',()=>{
 for(const name of ['publish-reviewed.ts','publish-dopa-reviewed.ts']){
  const s=readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
  assert.equal([...s.matchAll(/yt\.videos\.update\(/g)].length,2);
  assert.equal([...s.matchAll(/retry:false,timeout:30_000,headers:\{'If-Match':etag\}/g)].length,2);
  assert.match(s,/await publishReviewedNow\(\{read,/);
 }
});

test('reviewed scan recovers only the exact episode/digest and checks later pages',async()=>{
 const series='aw', episode='aw-004-example', sha='a'.repeat(64),channelId='expected';
 const item=(id,description)=>({id,snippet:{channelId,description}});
 const exact=item('abcdefghijk','AW-CLIP:'+episode+'\nAW-SHA256:'+sha);
 const other=item('abcdefghijl','DOPA-EPISODE:dopa-007-test\nDOPA-SHA256:'+sha);
 const scan=(all)=>findReviewedUpload({series,episode,sha,channelId,listIds:async(t)=>t?{ids:['abcdefghijl']}:{ids:['abcdefghijk'],next:all.length===2?'second':null},readVideos:async(ids)=>all.filter(x=>ids.includes(x.id))});
 assert.equal(await scan([exact]),exact);
 await assert.rejects(()=>scan([exact,other]),/different reviewed identity/);
 await assert.rejects(()=>scan([item(exact.id,'AW-CLIP:aw-005-example\nAW-SHA256:'+sha)]),/different reviewed identity/);
 await assert.rejects(()=>scan([item(exact.id,'AW-CLIP:'+episode+'\nAW-SHA256:'+'b'.repeat(64))]),/different reviewed identity/);
 await assert.rejects(()=>scan([]),/Incomplete/);
});
test('an unconfirmed insert recorded by AW or Dopa blocks another upload of the same MP4',()=>{
 const sha='a'.repeat(64),episode='aw-004-example';
 const log=(body)=>({user:{login:'github-actions[bot]'},body});
 assert.ok(conflictingUploadIntent([log('AW-UPLOAD-INTENT aw-006-older '+sha+' (run 42)')],{episode,sha}));
 assert.ok(conflictingUploadIntent([log('DOPA-RELEASE-CHECKPOINT dopa-007-test youtube insert_intent\n'+JSON.stringify({sha256:sha}))],{episode,sha}));
 assert.ok(!conflictingUploadIntent([log('AW-UPLOAD-INTENT aw-006-older '+'b'.repeat(64)+' (run 42)')],{episode,sha}));
 assert.ok(!conflictingUploadIntent([{user:{login:'untrusted'},body:'AW-UPLOAD-INTENT aw-006-older '+sha}],{episode,sha}));
});
test('AW and Dopa write jobs queue on the same lock; validation skips it',()=>{
 const a=workflow('annotated-world-delivery.yml'),d=workflow('dopa-reviewed-release.yml');
 assert.match(a,/release-reviewed:\s+concurrency:\s+group: reviewed-youtube-write\s+queue: max/);
 assert.match(d,/release:\s+concurrency:\s+group: reviewed-youtube-write\s+queue: max/);
 assert.match(a,/inputs\.mode == 'upload-private' && 'reviewed-youtube-write' \|\| format\('aw-verify-\{0\}'/);
 assert.doesNotMatch(a,/\nconcurrency:/);
 assert.doesNotMatch(d,/\nconcurrency:/);
});
