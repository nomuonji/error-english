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
 const re = new RegExp('^/'+series+'-(release|schedule) ('+series+'-[0-9]{3}-[a-z0-9-]+)(?: ([^\\s]+))?$');
 const m = typeof command === 'string' && !/[\r\n]/.test(command) && command.match(re);
 if (!m || ((m[1] === 'schedule') !== Boolean(m[3]))) throw Error('Invalid release command');
 return {clipId:m[2], publishAt:m[3] ? scheduleTime(m[3],now) : ''};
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
 const status = {privacyStatus:'private',publishAt:at};
 for(const k of ['embeddable','license','publicStatsViewable','selfDeclaredMadeForKids','containsSyntheticMedia'])
  if(v.status[k] != null) status[k]=v.status[k];
 if(typeof v.etag!=='string'||!v.etag || /[\r\n]/.test(v.etag)) throw Error('ETag missing; cannot safely guard this reservation');
 const ifMatch=v.etag.startsWith('"')?v.etag:'"'+v.etag+'"';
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
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
 const p=parseCommand(process.argv[3],process.argv[2]);
 console.log(JSON.stringify(p));
}
