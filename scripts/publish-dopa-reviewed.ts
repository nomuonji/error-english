// Explicit owner-reviewed Dopa release. Independent platform verification, exact media, no legacy queue.
import {google} from 'googleapis';
import { scheduleReviewed, scheduleTime, assertImmediateUnscheduled, publishReviewedNow, findReviewedUpload, conflictingUploadIntent } from './youtube-native-schedule.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {token} from './instagram-reels';
const schedule=process.env.NATIVE_PUBLISH_AT;
if(schedule) scheduleTime(schedule);
const dir='dopa-delivery', file=dir+'/final.mp4';
const m=JSON.parse(fs.readFileSync(dir+'/release.json','utf8'));
const id=process.argv[2],sha=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const need=(v:unknown,s:string)=>{if(!v)throw Error(s)};
need(m.id===id&&m.source.sha256===sha&&m.ownerAuthorization.publicReleaseAuthorized===true,'release identity mismatch');
const marker='DOPA-EPISODE:'+id, digestMarker='DOPA-SHA256:'+sha;
const caption=m.metadata.description+'\n\n'+marker+'\n'+digestMarker;
const receipt:any={episode:id,sha256:sha,runId:process.env.GITHUB_RUN_ID,youtube:{status:'not_started'},instagram:{status:schedule?'not_requested':'not_started'}};
const save=()=>fs.writeFileSync(dir+'/receipts.json',JSON.stringify(receipt,null,2));
const comment=(body:string)=>execFileSync('gh',['issue','comment','31','--body',body],{stdio:'pipe'});
const checkpoint=(platform:string,state:string,extra:any={})=>{
 receipt[platform]={...receipt[platform],status:state,...extra};save();
 comment('DOPA-RELEASE-CHECKPOINT '+id+' '+platform+' '+state+'\n'+JSON.stringify({sha256:sha,runId:process.env.GITHUB_RUN_ID,...extra}));
};
const pages=JSON.parse(execFileSync('gh',['api','--paginate','--slurp','repos/'+process.env.GITHUB_REPOSITORY+'/issues/31/comments?per_page=100'],{encoding:'utf8',maxBuffer:20000000}));
const prior=pages.flat().filter((x:any)=>x.user?.type==='Bot'||x.user?.id===63096515).map((x:any)=>String(x.body||''));
const attempted=(platform:string)=>prior.some((b:string)=>b.startsWith('DOPA-RELEASE-CHECKPOINT '+id+' '+platform+' '));
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function youtube(){
 const {YOUTUBE_CLIENT_ID,YOUTUBE_CLIENT_SECRET,YOUTUBE_REFRESH_TOKEN}=process.env;
 need(YOUTUBE_CLIENT_ID&&YOUTUBE_CLIENT_SECRET&&YOUTUBE_REFRESH_TOKEN,'YouTube credentials missing');
 const auth=new google.auth.OAuth2(YOUTUBE_CLIENT_ID,YOUTUBE_CLIENT_SECRET,'https://developers.google.com/oauthplayground');
 auth.setCredentials({refresh_token:YOUTUBE_REFRESH_TOKEN});
 const yt=google.youtube({version:'v3',auth});
 const mine=await yt.channels.list({part:['snippet','contentDetails'],mine:true});
 const ch=mine.data.items?.[0];need(mine.data.items?.length===1&&ch?.id==='UCBy9F1fD4SQTyjTK8yfZGhA'&&ch.id===m.platforms.youtube.expectedChannelId,'wrong OAuth channel');
 const historical=await yt.videos.list({part:['snippet'],id:[m.platforms.youtube.historicVideoId]});
 need(historical.data.items?.[0]?.snippet?.channelId===ch!.id,'historic Dopa channel identity mismatch');
 const playlist=ch!.contentDetails?.relatedPlaylists?.uploads;need(playlist,'missing uploads playlist');
 const found=await findReviewedUpload({series:'dopa',episode:id,sha,channelId:ch!.id,
  listIds:async(pageToken)=>{
   const page=await yt.playlistItems.list({part:['contentDetails'],playlistId:playlist!,maxResults:50,pageToken});
   return {ids:page.data.items?.map(i=>i.contentDetails?.videoId)||[],next:page.data.nextPageToken};
  },
  readVideos:async(id)=>(await yt.videos.list({part:['snippet','status'],id})).data.items
 });
 let videoId:string;
 if(found){
  need(found.snippet?.description?.split('\n').includes(digestMarker),'existing episode digest mismatch');videoId=found.id;
 }else{
  need(!attempted('youtube')&&!conflictingUploadIntent(pages.flat(),{episode:id,sha}),'prior upload attempt uncertain; inspect Studio, no duplicate upload');
  if(schedule) scheduleTime(schedule);
  checkpoint('youtube','insert_intent',{channelId:ch!.id});
  const res=await yt.videos.insert({part:['snippet','status'],requestBody:{snippet:{title:m.metadata.title,description:caption,categoryId:'27',tags:['ドパ英語','英語学習','英会話','英語クイズ'],defaultLanguage:'ja',defaultAudioLanguage:'ja'},status:{privacyStatus:'private',selfDeclaredMadeForKids:false}},media:{body:fs.createReadStream(file)}},{retry:false});
  need(res.data.id,'no video ID; do not retry blindly');videoId=res.data.id!;
  checkpoint('youtube','private_upload_response',{videoId,channelId:ch!.id});
 }
 const read=async()=>{
  const r=await yt.videos.list({part:['snippet','status','processingDetails'],id:[videoId]});
  const v=r.data.items?.[0];need(v?.snippet?.channelId===ch!.id&&v?.snippet?.description?.split('\n').includes(marker)&&v?.snippet?.description?.split('\n').includes(digestMarker),'YouTube readback identity mismatch');
  need(v?.status?.uploadStatus!=='failed'&&v?.processingDetails?.processingStatus!=='failed','YouTube processing failed');return v!;
 };
 let v=await read();
 if(schedule){
  for(let i=0;i<12&&v.processingDetails?.processingStatus==='processing';i++){await sleep(10000);v=await read()}
  const publishAt=await scheduleReviewed({raw:schedule,read,expectedId:videoId,write:(status,etag)=>yt.videos.update({
   part:['status'],requestBody:{id:videoId,status}
  },{retry:false,timeout:30_000,headers:{'If-Match':etag}})});
  checkpoint('youtube','scheduled_verified',{videoId,channelId:ch!.id,publishAt});return;
 }
 assertImmediateUnscheduled(v);
 if(v.status?.privacyStatus!=='public'){
  need(v.status?.privacyStatus==='private','unexpected privacy');
  for(let i=0;i<12&&v.processingDetails?.processingStatus==='processing';i++){await sleep(10000);v=await read()}
  assertImmediateUnscheduled(v);
  need(v.processingDetails?.processingStatus!=='processing','still processing; retain exact private ID');
  await publishReviewedNow({read,expectedId:videoId,write:(status,etag)=>yt.videos.update({
   part:['status'],requestBody:{id:videoId,status}
  },{retry:false,timeout:30_000,headers:{'If-Match':etag}})});
  for(let i=0;i<18;i++){v=await read();if(v.status?.privacyStatus==='public')break;await sleep(10000)}
 }
 need(v.status?.privacyStatus==='public','public readback not confirmed');
 checkpoint('youtube','public_verified',{videoId,channelId:ch!.id,url:'https://youtube.com/shorts/'+videoId});
}
async function instagram(){
 const t=token(),account=process.env.INSTAGRAM_ACCOUNT_ID;need(account,'Instagram account absent');
 const h=(t.startsWith('IG')?'https://graph.instagram.com':'https://graph.facebook.com')+'/v21.0';
 const api=async(method:string,p:string,body?:any)=>{
  const url=new URL(h+'/'+p);
  if(method==='GET')url.searchParams.set('access_token',t);
  const res=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify({...body,access_token:t}):undefined});
  const d:any=await res.json().catch(()=>({}));need(res.ok&&!d.error,'Instagram '+method+' '+p.split('?')[0]+' '+res.status+' '+String(d.error?.message||'').replaceAll(t,'[redacted]').slice(0,180));return d;
 };
 const me=await api('GET',account+'?fields=id,username');need(me.username,'Instagram username unavailable');
 // The latest successful historical IDs were recorded by the old Dopa uploader.
 const known=new Set(['17878651560587305','18113562716621951','18100615715422646','18494664679109657','17918013546500641']);
 let after:string|undefined, verified=false, found:any=null;
 for(let i=0;i<20;i++){
  const d=await api('GET',account+'/media?fields=id,caption,permalink,media_product_type&limit=100'+(after?'&after='+encodeURIComponent(after):''));
  need(Array.isArray(d.data),'Instagram history unavailable');
  for(const x of d.data){
   if(known.has(String(x.id)))verified=true;
   if(String(x.caption||'').split('\n').includes(marker)){need(!found,'duplicate Instagram episode marker');found=x;}
  }
  if(!d.paging?.next)break;
  after=d.paging?.cursors?.after;need(after,'Instagram pagination failed');
  need(i<19,'Instagram history incomplete; no upload');
 }
 need(verified,'Instagram account not verified against historic Dopa media');
 if(found){
  need(found.caption?.includes(digestMarker)&&found.permalink&&found.media_product_type==='REELS','Instagram existing item mismatch');
  checkpoint('instagram','public_verified',{mediaId:found.id,username:me.username,url:found.permalink});return;
 }
 need(!attempted('instagram'),'prior Instagram upload/publish uncertain; inspect recorded container before retry');
 checkpoint('instagram','insert_intent',{username:me.username});
 const c=await api('POST',account+'/media',{media_type:'REELS',upload_type:'resumable',caption,share_to_feed:'true'});
 need(c.id,'no Instagram container ID');
 checkpoint('instagram','container_created',{containerId:String(c.id),username:me.username});
 const bytes=fs.readFileSync(file);
 const up=await fetch('https://rupload.facebook.com/ig-api-upload/v21.0/'+c.id,{method:'POST',headers:{Authorization:'OAuth '+t,offset:'0',file_size:String(bytes.length)},body:bytes});
 need(up.ok,'Instagram resumable transfer failed: '+up.status);
 let finished=false;
 for(let i=0;i<30;i++){const s=await api('GET',c.id+'?fields=status_code,status');if(s.status_code==='FINISHED'){finished=true;break}need(!['ERROR','EXPIRED'].includes(s.status_code),'Instagram processing '+s.status_code);await sleep(10000)}
 need(finished,'Instagram processing timed out; do not create another container');
 checkpoint('instagram','publish_intent',{containerId:String(c.id),username:me.username});
 const p=await api('POST',account+'/media_publish',{creation_id:String(c.id)});
 need(p.id,'Instagram returned no media ID; reconcile before retry');
 checkpoint('instagram','publish_response',{mediaId:String(p.id),username:me.username});
 for(let i=0;i<12;i++){
  const v=await api('GET',p.id+'?fields=id,caption,permalink,media_product_type');
  if(v.permalink&&v.media_product_type==='REELS'&&v.caption?.includes(marker)&&v.caption?.includes(digestMarker)){
   checkpoint('instagram','public_verified',{mediaId:String(p.id),username:me.username,url:v.permalink});return;
  }
  await sleep(5000);
 }
 throw Error('Instagram publication readback not confirmed');
}
async function main(){
 save();
 if(schedule){
  await youtube();
  need(receipt.youtube.status==='scheduled_verified','schedule readback missing');
  console.log(JSON.stringify(receipt));return; // never call Instagram for a YouTube schedule
 }
 for(const [platform,fn] of [['youtube',youtube],['instagram',instagram]] as const){
  try{await fn()}catch(e:any){
   receipt[platform]={...receipt[platform],error:String(e?.message||e).slice(0,300)};save();
   console.log(platform+' incomplete: '+receipt[platform].error);
   comment('DOPA-RELEASE-INCOMPLETE '+id+' '+platform+' '+JSON.stringify(receipt[platform]));
  }
 }
 console.log(JSON.stringify(receipt));
 if(receipt.youtube.status!=='public_verified'||receipt.instagram.status!=='public_verified')process.exitCode=1;
}
main().catch(e=>{console.error(String(e?.message||e).slice(0,300));process.exitCode=1});
