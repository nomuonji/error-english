import { pathToFileURL } from 'node:url';

const minLead = 5 * 60_000;
export function scheduleTime(raw, now = Date.now()) {
 const m = String(raw ?? '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{3})?(Z|[+-]\d{2}:\d{2})$/);
 if (!m) throw Error('Provide YYYY-MM-DDTHH:mm:ss with an explicit offset or Z');
 const [,y,mo,d,h,mi,s,,tz] = m;
 const local = new Date(Date.UTC(+y,+mo-1,+d,+h,+mi,+s));
 if (+y < 2000 || local.toISOString().slice(0,19) !== `${y}-${mo}-${d}T${h}:${mi}:${s}` ||
     (tz !== 'Z' && (+tz.slice(1,3) > 14 || +tz.slice(4) > 59 || (+tz.slice(1,3) === 14 && +tz.slice(4) !== 0))))
  throw Error('Invalid schedule date or timezone offset');
 const at = Date.parse(raw);
 if (!Number.isFinite(at) || at < now + minLead) throw Error('Schedule must be at least five minutes in the future');
 return new Date(at).toISOString();
}

export function parseCommand(command, series, now = Date.now()) {
 if (!['aw','dopa'].includes(series)) throw Error('Unknown release series');
 const intake = typeof command==='string' && !/[\r\n]/.test(command) &&
  command.match(new RegExp('^/'+series+'-schedule-intake(-claim)? ('+series+'-[0-9]{3}-[a-z0-9-]{1,64}) ([^\\s]+) ([a-f0-9]{64}) ([a-f0-9]{64})$'));
 if(intake)return {clipId:intake[2],publishAt:scheduleTime(intake[3],now),archiveSha:intake[4],mp4Sha:intake[5],...(intake[1]?{pinnedFallback:true}:{})};
 const re = new RegExp('^/'+series+'-(release|schedule) ('+series+'-[0-9]{3}-[a-z0-9-]+)(?: ([^\\s]+))?$');
 const m = typeof command === 'string' && !/[\r\n]/.test(command) && command.match(re);
 if (!m || ((m[1] === 'schedule') !== Boolean(m[3]))) throw Error('Invalid release command');
 return {clipId:m[2], publishAt:m[3] ? scheduleTime(m[3],now) : ''};
}

function conditionalETag(v) {
 const etag=v.etag;
 // YouTube returns an opaque ETag. If-Match must use the strong, HTTP-quoted form.
 if(typeof etag!=='string' || !(/^(?:"[^"\s]+?"|[^"\s]+?)$/.test(etag)) || etag==='*' || etag.startsWith('W/'))
  throw Error('Strong ETag missing; cannot safely update this video');
 return etag.startsWith('"') ? etag : '"'+etag+'"';
}

function mutableStatus(v, privacyStatus) {
 const status={privacyStatus};
 for(const k of ['embeddable','license','publicStatsViewable','selfDeclaredMadeForKids','containsSyntheticMedia'])
  if(v.status[k] != null) status[k]=v.status[k];
 return status;
}

const definiteProcessingFailure=(v)=>v.status?.uploadStatus !== 'processed' ||
 Boolean(v.processingDetails?.processingStatus && v.processingDetails?.processingStatus !== 'succeeded');
export async function scheduleReviewed({raw, read, write, expectedId, now=Date.now, wait=(ms)=>new Promise(r=>setTimeout(r,ms))}) {
 const at = scheduleTime(raw,now());
 const check = (v)=>{
  if(v.id!==expectedId || v.status?.privacyStatus!=='private') throw Error('Only this exact private video can be scheduled');
  if(definiteProcessingFailure(v)) throw Error('YouTube has not confirmed processing; keep the existing private ID');
  if(v.status.publishAt && Date.parse(v.status.publishAt)!==Date.parse(at)) throw Error('Different existing schedule; no replacement');
  return Boolean(v.status.publishAt);
 };
 const v = await read();
 if (check(v)) return at; // no writes if this exact reservation is already present
 const status = {...mutableStatus(v,'private'),publishAt:at};
 const ifMatch=conditionalETag(v);
 // Past publishAt values turn videos public. Check again after API reads; do not retry mutations.
 scheduleTime(raw,now());
 await write(status,ifMatch);
 for(let i=0;i<18;i++){
  if(check(await read()))return at;
  if(i<17) await wait(10000);
 }
 throw Error('Reservation readback not verified; inspect this exact video ID before retry');
}

export function assertImmediateUnscheduled(v) {
 if(v.status?.publishAt && v.status?.privacyStatus==='private') throw Error('Existing reservation; immediate release refused');
}
// A fresh read and strong If-Match protect a Studio reservation made while the
// immediate command waits for processing. A conflict or timeout does not retry.
export async function publishReviewedNow({read, write, expectedId}) {
 const v=await read();
 if(v.id!==expectedId) throw Error('Only this exact reviewed video can be released');
 if(v.status?.privacyStatus==='public')return;
 assertImmediateUnscheduled(v);
 if(v.status?.privacyStatus!=='private' || definiteProcessingFailure(v)) throw Error('Only a processed private video can be released');
 await write(mutableStatus(v,'public'),conditionalETag(v));
}

// Scan known publication markers across BOTH lanes before allowing any insert.
// Multiple matches, cross-series reuse, or a different digest under this ID are not recoverable.
export async function findReviewedUpload({listIds, readVideos, series, episode, sha, channelId}) {
 const marker=(series==='aw'?'AW-CLIP:':'DOPA-EPISODE:')+episode;
 const digest=(series==='aw'?'AW-SHA256:':'DOPA-SHA256:')+sha;
 const ownDigests=new Set(['AW-SHA256:'+sha,'DOPA-SHA256:'+sha]);
 const seen=new Set(), videoIds=new Set();
 let token, match;
 do {
  const {ids, next}=await listIds(token);
  if (!Array.isArray(ids)) throw Error('Cannot verify YouTube upload history');
  for(const id of ids) {
   if(!/^[A-Za-z0-9_-]{11}$/.test(id) || videoIds.has(id)) throw Error('Ambiguous YouTube upload history');
   videoIds.add(id);
  }
  const videos=ids.length?await readVideos(ids):[];
  if(!Array.isArray(videos)||videos.length!==ids.length||new Set(videos.map(v=>v.id)).size!==ids.length||videos.some(v=>!ids.includes(v.id)))
   throw Error('Incomplete YouTube upload history; no insertion');
  for(const v of videos){
   const lines=String(v.snippet?.description||'').split(/\r?\n/);
   const labels=lines.filter(l=>/^(AW-CLIP:|DOPA-EPISODE:|AW-SHA256:|DOPA-SHA256:)/.test(l));
   if(!labels.includes(marker) && !labels.some(l=>ownDigests.has(l)))continue;
   if(labels.length!==2||!labels.includes(marker)||!labels.includes(digest)||v.snippet?.channelId!==channelId)
    throw Error('Existing episode or MP4 belongs to a different reviewed identity; no insertion');
   if(match)throw Error('Duplicate reviewed video markers; inspect Studio');
   match=v;
  }
  if(next&&seen.has(next))throw Error('Cyclic YouTube upload history; no insertion');
  if(next)seen.add(next);
  token=next;
 }while(token);
 return match;
}

export function conflictingUploadIntent(comments,{episode,sha}) {
 return comments.some(c=>{
  if(!(c.user?.login==='github-actions[bot]'||c.user?.id===63096515))return false;
  const body=String(c.body||'');
  const aw=body.match(/^AW-UPLOAD-INTENT (aw-[0-9]{3}-[a-z0-9-]+) ([a-f0-9]{64})(?: |$)/);
  if(aw)return aw[1]===episode||aw[2]===sha;
  const dopa=body.match(/^DOPA-RELEASE-CHECKPOINT (dopa-[0-9]{3}-[a-z0-9-]+) youtube insert_intent\r?\n([^\r\n]+)$/);
  if(!dopa)return false;
  if(dopa[1]===episode)return true;
  try{return JSON.parse(dopa[2]).sha256===sha}catch{return true}
 });
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
 const p=parseCommand(process.argv[3],process.argv[2]);
 console.log(JSON.stringify(p));
}
