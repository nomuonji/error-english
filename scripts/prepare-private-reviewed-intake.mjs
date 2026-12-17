import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const ORIGIN='https://english-reviewed-intake.youfree731.workers.dev';
const CHANNEL='UCBy9F1fD4SQTyjTK8yfZGhA';
const MAX_BYTES=22*1024*1024;
const hash=(b)=>createHash('sha256').update(b).digest('hex');
const need=(x,msg)=>{if(!x)throw Error(msg)};
const idOK=(series,episode)=>['aw','dopa'].includes(series)&&typeof episode==='string'&&new RegExp('^'+series+'-[0-9]{3}-[a-z0-9-]{1,64}$').test(episode);
const digestOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function validateReview(m,{series,episode,mp4Sha,media}) {
 const text=(s,min=1,max=1600)=>typeof s==='string'&&s.trim().length>=min&&s.length<=max;
 need(m?.schema==='owner-reviewed-intake/v1'&&m.series===series&&m.episode===episode&&idOK(series,episode),'Reviewed package identity invalid');
 need(digestOK(mp4Sha)&&m.mediaSha256===mp4Sha&&m.mediaBytes===media.length&&media.length>0&&media.length<=MAX_BYTES&&hash(media)===mp4Sha,'Exact approved MP4 digest/size mismatch');
 need(m.origin==='delivered-private-master'&&m.review?.rightsConfirmed===true&&m.review?.editorialPassed===true&&m.review?.mediaPassed===true&&text(m.review?.reviewer,3,150),'Documented independent review required');
 for(const k of ['source','visuals','audio','subtitles','render']) need(text(m.review?.evidence?.[k],12),'Missing concrete review evidence: '+k);
 need(text(m.title,1,100)&&text(m.description,1,series==='aw'?4700:1700)&&!/(?:^|\n)(?:AW-CLIP:|AW-SHA256:|DOPA-EPISODE:|DOPA-SHA256:)/.test(m.description),'Metadata invalid or injection in review markers');
 return m;
}

async function oidc(aud) {
 const endpoint=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL??'');
 need(endpoint.protocol==='https:'&&Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN),'GitHub OIDC unavailable');
 endpoint.searchParams.set('audience',aud);
 const r=await fetch(endpoint,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)});
 need(r.ok,'GitHub OIDC issuance failed');
 const {value}=await r.json(); need(typeof value==='string'&&value.length<8001,'Invalid OIDC response');return value;
}
// Print only boolean matches after a denial, never the JWT, headers, or raw claims.
function denialDiagnostics(token,url,episode) {
 const series=episode.startsWith('aw-')?'aw':'dopa';
 const workflow=series==='aw'?'annotated-world-delivery.yml':'dopa-reviewed-release.yml';
 const repo='nomuonji/error-english', owner='63096515', expectedRepo='1106372219';
 const ref='refs/heads/main', issuer='https://token.actions.githubusercontent.com';
 try {
  const [header,payload]=token.split('.'), h=JSON.parse(Buffer.from(header,'base64url')), c=JSON.parse(Buffer.from(payload,'base64url')), now=Math.floor(Date.now()/1000);
  console.log('OIDC deny token-field matches (not authorization): '+JSON.stringify({
   header:h.alg==='RS256'&&/^[-_.A-Za-z0-9]{1,160}$/.test(h.kid), issuer:c.iss===issuer,audience:c.aud===url, repository:c.repository===repo,
   repositoryId:c.repository_id===expectedRepo, repositoryIdNumeric:c.repository_id===Number(expectedRepo),
   ownerId:c.repository_owner_id===owner, ownerIdNumeric:c.repository_owner_id===Number(owner),
   actor:c.actor==='nomuonji',actorId:c.actor_id===owner,actorIdNumeric:c.actor_id===Number(owner),
   event:c.event_name==='issue_comment',ref:c.ref===ref,workflow:c.workflow_ref===repo+'/.github/workflows/'+workflow+'@'+ref,
   subjectLegacy:c.sub==='repo:'+repo+':ref:'+ref, subjectImmutable:c.sub==='repo:nomuonji@63096515/error-english@1106372219:ref:'+ref,
   runIdString:typeof c.run_id==='string'&&/^[0-9]+$/.test(c.run_id),runIdNumber:Number.isSafeInteger(c.run_id),
   clock:[c.iat,c.nbf,c.exp].every(Number.isInteger)&&c.iat<=now+20&&c.nbf<=now+20&&c.exp>now&&c.exp-c.iat<=600
  }));
 } catch { console.log('OIDC deny token-field matches: unavailable'); }
}
function claimState(episode,archiveSha){
 const tmp=process.env.RUNNER_TEMP;
 need(tmp&&path.isAbsolute(tmp),'Protected Actions runner temporary directory missing');
 return path.join(tmp,'reviewed-media-claim-'+episode+'-'+archiveSha+'.json');
}
async function waitForClaim(url,episode,archiveSha,mp4Sha){
 const runId=process.env.GITHUB_RUN_ID,runAttempt=process.env.GITHUB_RUN_ATTEMPT;
 need(process.env.GITHUB_REPOSITORY==='nomuonji/error-english'&&process.env.GITHUB_EVENT_NAME==='issue_comment'&&
      /^[0-9]+$/.test(runId??'')&&/^[0-9]+$/.test(runAttempt??'')&&process.env.GH_TOKEN,'Protected GitHub owner workflow required');
 const raw=randomBytes(32).toString('hex');
 const scope={episode,archiveSha,mp4Sha,runId,runAttempt,claimSha:hash(raw)};
 fs.writeFileSync(claimState(episode,archiveSha),JSON.stringify({raw,runId,runAttempt}),{mode:0o600,flag:'wx'});
 const proof='REVIEWED-MEDIA-CLAIM/v1 '+JSON.stringify(scope);
 // Comment/log contain only a hash of a randomly generated preimage.
 execFileSync('gh',['issue','comment','31','--repo','nomuonji/error-english','--body',proof],{stdio:'pipe'});
 console.log(proof);
 const end=Date.now()+300_000;
 while(Date.now()<end){
  const r=await fetch(url,{headers:{Authorization:'Claim '+raw},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(r.ok)return r;
  if(![403,404].includes(r.status))throw Error('Protected claim intake failed ('+r.status+')');
  await new Promise(ok=>setTimeout(ok,8000));
 }
 throw Error('Protected claim approval did not arrive; no media consumed');
}
async function fetchRelay(method,episode,archiveSha,mp4Sha){
 const origin=process.env.REVIEWED_MEDIA_ORIGIN;
 need(origin===ORIGIN,'Private reviewed intake not enabled for the agreed origin');
 const url=origin+'/v1/media/'+episode+'/'+archiveSha;
 if(method==='DELETE'&&fs.existsSync(claimState(episode,archiveSha))){
  const state=JSON.parse(fs.readFileSync(claimState(episode,archiveSha),'utf8'));
  need(/^[a-f0-9]{64}$/.test(state.raw)&&state.runId===process.env.GITHUB_RUN_ID&&state.runAttempt===process.env.GITHUB_RUN_ATTEMPT,'Claim lineage mismatch');
  return fetch(url,{method,headers:{Authorization:'Claim '+state.raw},redirect:'error',signal:AbortSignal.timeout(15000)});
 }
 const credential=await oidc(url);
 const response=await fetch(url,{method,headers:{Authorization:'Bearer '+credential},redirect:'error',signal:AbortSignal.timeout(90000)});
 if(response.status===403){
  denialDiagnostics(credential,url,episode);
  if(method==='GET'&&process.env.REVIEWED_MEDIA_PINNED_FALLBACK==='true')return waitForClaim(url,episode,archiveSha,mp4Sha);
 }
 return response;
}
async function limitedBody(r){
 const n=Number(r.headers.get('Content-Length'));
 need(Number.isInteger(n)&&n>0&&n<=MAX_BYTES,'Private archive length outside bounds');
 const out=Buffer.alloc(n);let at=0;
 for await(const chunk of r.body){
  need(at+chunk.byteLength<=n,'Private archive exceeds advertised size');
  out.set(chunk,at);at+=chunk.byteLength;
 }
 need(at===n,'Private archive size mismatch');return out;
}

async function main(){
 const [operation,series,episode,archiveSha,mp4Sha]=process.argv.slice(2);
 need(idOK(series,episode)&&digestOK(archiveSha)&&digestOK(mp4Sha),'Invalid private relay claim');
 if(operation==='delete'){
  const q=await fetchRelay('DELETE',episode,archiveSha,mp4Sha);
  need(q.status===204||q.status===404,'Private archive cleanup not confirmed; expiry remains active');
  return;
 }
 need(operation==='prepare','Unknown relay operation');
 const r=await fetchRelay('GET',episode,archiveSha,mp4Sha);
 need(r.ok,'Private archive inaccessible ('+r.status+')');
 const zip=await limitedBody(r);
 need(hash(zip)===archiveSha,'Private archive hash mismatch');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-intake-')), archive=path.join(tmp,'archive.zip');
 try{
  fs.writeFileSync(archive,zip,{mode:0o600});
  const names=execFileSync('unzip',['-Z1',archive],{encoding:'utf8',maxBuffer:1<<16}).trim().split(/\r?\n/).sort();
  need(names.length===2&&names[0]==='final.mp4'&&names[1]==='review.json','Unexpected private archive members');
  const json=execFileSync('unzip',['-p',archive,'review.json'],{maxBuffer:65536});
  const media=execFileSync('unzip',['-p',archive,'final.mp4'],{maxBuffer:MAX_BYTES});
  const m=validateReview(JSON.parse(json),{series,episode,mp4Sha,media});
  const dir=series==='aw'?'aw-delivery':'dopa-delivery';
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(series==='aw'){
   // sourceSha is a manifest digest in this explicitly labelled transport, not a Git revision.
   const delivery={format:'annotated-world-delivery/v1',clipId:episode,sourceSha:hash(json),sourceKind:'owner-reviewed-intake',sha256:mp4Sha,title:m.title,description:m.description,publicationApproved:true,rightsReviewed:true,reviewer:m.review.reviewer};
   fs.writeFileSync(path.join(dir,'delivery.json'),JSON.stringify(delivery),{mode:0o600});
   fs.writeFileSync(path.join(dir,'annotated-short.mp4'),media,{mode:0o600});
  }else{
   const release={id:episode,source:{sha256:mp4Sha},sourceKind:'owner-reviewed-intake',ownerAuthorization:{publicReleaseAuthorized:true,platforms:['YouTube']},metadata:{title:m.title,description:m.description},platforms:{youtube:{expectedChannelId:CHANNEL,historicVideoId:'7u0H0AkkLD4'}}};
   fs.writeFileSync(path.join(dir,'release.json'),JSON.stringify(release),{mode:0o600});
   fs.writeFileSync(path.join(dir,'final.mp4'),media,{mode:0o600});
  }
  console.log(JSON.stringify({prepared:episode,sha256:mp4Sha,sourceKind:'owner-reviewed-intake'}));
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)main().catch(e=>{console.error(String(e?.message||e).slice(0,200));process.exitCode=1});
