import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parseCommand} from '../scripts/youtube-native-schedule.mjs';
import {validateReview} from '../scripts/prepare-private-reviewed-intake.mjs';
const media=Buffer.from('fixture');
const mp4Sha=createHash('sha256').update(media).digest('hex'),archiveSha='a'.repeat(64);
const now=Date.parse('2026-12-18T00:00:00Z'), at='2026-12-18T20:00:00+09:00';
const review=(series,episode)=>({schema:'owner-reviewed-intake/v1',series,episode,origin:'delivered-private-master',mediaSha256:mp4Sha,mediaBytes:media.length,title:'Review fixture',description:'Review credits',review:{rightsConfirmed:true,editorialPassed:true,mediaPassed:true,reviewer:'Independent review',evidence:Object.fromEntries(['source','visuals','audio','subtitles','render'].map(k=>[k,'Synthetic evidence for '+k]))}});
test('exact owner intake command is schedule-only and binds both SHA256 values',()=>{
 for(const series of ['aw','dopa']){
  const id=series+'-004-fixture', command='/'+series+'-schedule-intake '+id+' '+at+' '+archiveSha+' '+mp4Sha;
  assert.deepEqual(parseCommand(command,series,now),{clipId:id,publishAt:'2026-12-18T11:00:00.000Z',archiveSha,mp4Sha});
  assert.deepEqual(parseCommand(command.replace('-schedule-intake','-schedule-intake-claim'),series,now),{clipId:id,publishAt:'2026-12-18T11:00:00.000Z',archiveSha,mp4Sha,pinnedFallback:true});
  for(const bad of [command.replace('-schedule-intake','-release-intake'),command.replace(at,'2022-01-01T00:00:00Z'),command+' extra',command.slice(0,-1)])
   assert.throws(()=>parseCommand(bad,series,now));
 }
});
test('private package validation rejects missing evidence, changed bytes and unreviewed flags',()=>{
 for(const series of ['aw','dopa']){
  const episode=series+'-004-fixture', m=review(series,episode), opts={series,episode,mp4Sha,media};
  assert.equal(validateReview(m,opts),m);
  assert.throws(()=>validateReview(m,{...opts,media:Buffer.from('altered')}),/digest/);
  assert.throws(()=>validateReview({...m,review:{...m.review,rightsConfirmed:false}},opts),/review required/);
  assert.throws(()=>validateReview({...m,review:{...m.review,evidence:{...m.review.evidence,source:''}}},opts),/evidence/);
  assert.throws(()=>validateReview({...m,description:'Insert\nDOPA-EPISODE:dopa-007-unrelated'},opts),/Metadata/);
 }
});
test('workflow integration retains owner gates and conditionally requests OIDC only for protected workflow',()=>{
 for(const file of ['annotated-world-delivery','dopa-reviewed-release']){
  const w=readFileSync(new URL('../.github/workflows/'+file+'.yml',import.meta.url),'utf8');
  assert.match(w,/github.event.comment.user.id == 63096515/);
  assert.match(w,/id-token: write/);
  assert.match(w,/REVIEWED_MEDIA_ORIGIN: https:\/\/english-reviewed-intake\.youfree731\.workers\.dev/);
  assert.match(w,/if: env.PRIVATE_ARCHIVE_SHA != ''/);
  assert.match(w,/queue: max/);
  assert.match(w,/prepare-private-reviewed-intake.mjs delete/);
  assert.doesNotMatch(w,/actions\/upload-artifact@v4[\s\S]{0,150}path: .*final\.mp4/);
 }
});
