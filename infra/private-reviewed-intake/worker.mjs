const ISSUER = 'https://token.actions.githubusercontent.com';
const REPO = 'nomuonji/error-english';
const REPO_ID = '1106372219';
const OWNER_ID = '63096515';
const MAX_BYTES = 22 * 1024 * 1024;
const MAX_TTL = 24 * 3600;
const enc = new TextEncoder(), dec = new TextDecoder();
const fail = (status) => new Response(null,{status,headers:{'Cache-Control':'private, no-store'}});
const unpack = s => {
 if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('Invalid token encoding');
 return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
};
const epoch = () => Math.floor(Date.now()/1000);
export function targetFor(p) {
 const m=p.match(/^\/v1\/(media|authorize)\/((aw|dopa)-[0-9]{3}-[a-z0-9-]{1,64})\/([a-f0-9]{64})$/);
 if(!m) return null;
 const [,kind,episode,series,sha]=m;
 const workflow=series==='aw'?'annotated-world-delivery.yml':'dopa-reviewed-release.yml';
 return {kind,episode,sha,key:episode+'/'+sha,workflow};
}
export async function verifyOidc(token, target, origin, fetcher=fetch, now=epoch()) {
 if(typeof token!=='string'||token.length>8000) return false;
 try {
  const [h,p,s,...other]=token.split('.');
  if(other.length||!s) return false;
  const header=JSON.parse(dec.decode(unpack(h))), c=JSON.parse(dec.decode(unpack(p)));
  if(header.alg!=='RS256'||!/^[-_.A-Za-z0-9]{1,160}$/.test(header.kid)) return false;
  if(c.iss!==ISSUER||c.aud!==origin+'/v1/media/'+target.key||c.repository!==REPO||c.repository_id!==REPO_ID||
     c.repository_owner_id!==OWNER_ID||c.actor_id!==OWNER_ID||c.actor!=='nomuonji'||c.event_name!=='issue_comment'||
     c.ref!=='refs/heads/main'||c.workflow_ref!==REPO+'/.github/workflows/'+target.workflow+'@refs/heads/main'||
     !['repo:'+REPO+':ref:refs/heads/main','repo:nomuonji@63096515/error-english@1106372219:ref:refs/heads/main'].includes(c.sub)||typeof c.run_id!=='string'||!/^[0-9]+$/.test(c.run_id)||
     ![c.iat,c.nbf,c.exp].every(Number.isInteger)||c.iat>now+20||c.nbf>now+20||c.exp<=now||c.exp-c.iat>600)
   return false;
  const res=await fetcher(ISSUER+'/.well-known/jwks',{redirect:'error'});
  if(!res.ok)return false;
  const jwks=await res.json();
  const matches=jwks.keys.filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
  if(matches.length!==1)return false;
  const key=await crypto.subtle.importKey('jwk',matches[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,unpack(s),enc.encode(h+'.'+p));
 }catch{return false;}
}
const hex = b=>Array.from(new Uint8Array(b),c=>c.toString(16).padStart(2,'0')).join('');
const hash = buf=>crypto.subtle.digest('SHA-256',buf);
async function matchSecret(attempt,expected){
 if(!expected||expected.length<43||!attempt||attempt.length>1024)return false;
 const [a,b]=await Promise.all([hash(enc.encode(attempt)),hash(enc.encode(expected))]);
 let diff=0;
 const x=new Uint8Array(a), y=new Uint8Array(b);
 for(let i=0;i<x.length;i++)diff|=x[i]^y[i];
 return !diff;
}
async function streamBounded(request,n){
 const bytes=new Uint8Array(n);
 let at=0;
 const reader=request.body?.getReader();
 if(!reader)return null;
 try{
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   if(at+value.byteLength>n){await reader.cancel();return null;}
   bytes.set(value,at);at+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 return at===n?bytes:null;
}
export async function handle(request, env, deps={}) {
 const now=(deps.now??epoch)(),url=new URL(request.url),target=targetFor(url.pathname);
 if(env.ENABLED!=='true'||url.origin!==env.ORIGIN||url.search||!target||!['GET','DELETE','PUT'].includes(request.method))return fail(404);
 const auth=request.headers.get('Authorization')||'';
 const grantKey='grant/'+target.key;
 if(target.kind==='authorize'){
  if(env.ALLOW_PINNED_CLAIM!=='true'||request.method!=='PUT')return fail(404);
  if(!auth.startsWith('Bearer ')||!await matchSecret(auth.slice(7),env.INGRESS_TOKEN))return fail(403);
  const length=Number(request.headers.get('Content-Length'));
  if(!Number.isSafeInteger(length)||length<=0||length>1200)return fail(400);
  const bytes=await streamBounded(request,length);
  if(!bytes)return fail(400);
  let approval;try{approval=JSON.parse(dec.decode(bytes));}catch{return fail(400);}
  if(approval?.episode!==target.episode||approval?.archiveSha!==target.sha||!/^[a-f0-9]{64}$/.test(approval?.claimSha||'')||
      !/^[0-9]{1,24}$/.test(approval?.runId||'')||!/^[0-9]{1,6}$/.test(approval?.runAttempt||'')||
      !Number.isInteger(approval?.expiresAt)||approval.expiresAt<now+60||approval.expiresAt>now+600) return fail(400);
  const stage=await env.MEDIA.getWithMetadata(target.key,{type:'arrayBuffer'});
  if(!stage.value||!stage.metadata||stage.metadata.expiresAt<approval.expiresAt)return fail(404);
  await env.MEDIA.put(grantKey,JSON.stringify(approval),{expiration:approval.expiresAt});
  return fail(201);
 }
 if(request.method==='PUT'){
  if(!auth.startsWith('Bearer ')||!await matchSecret(auth.slice(7),env.INGRESS_TOKEN))return fail(403);
  const n=Number(request.headers.get('Content-Length')), expiresAt=Number(request.headers.get('X-Expires-At'));
  if(!Number.isSafeInteger(n)||n<=0||n>MAX_BYTES||!Number.isSafeInteger(expiresAt)||expiresAt<now+60||expiresAt>now+MAX_TTL)return fail(400);
  const bytes=await streamBounded(request,n);
  if(!bytes||hex(await hash(bytes))!==target.sha)return fail(422);
  await env.MEDIA.put(target.key,bytes,{metadata:{episode:target.episode,sha:target.sha,bytes:n,expiresAt},expiration:expiresAt});
  return fail(201);
 }
 if(auth.startsWith('Claim ')&&env.ALLOW_PINNED_CLAIM==='true'){
  const raw=auth.slice(6);
  if(!/^[a-f0-9]{64}$/.test(raw))return fail(403);
  const grant=await env.MEDIA.get(grantKey,{type:'json'});
  if(!grant||grant.episode!==target.episode||grant.archiveSha!==target.sha||grant.expiresAt<=now||grant.expiresAt>now+600||
     !await matchSecret(hex(await hash(enc.encode(raw))),grant.claimSha))return fail(403);
 }else if(!auth.startsWith('Bearer ')||!await verifyOidc(auth.slice(7),target,env.ORIGIN,deps.fetcher,now)) return fail(403);
 const {value,metadata:m}=await env.MEDIA.getWithMetadata(target.key,{type:'arrayBuffer'});
 if(!value||!m||m.episode!==target.episode||m.sha!==target.sha||!Number.isInteger(m.expiresAt)||m.expiresAt<=now||
    m.expiresAt>now+MAX_TTL||m.bytes!==value.byteLength||m.bytes<=0||m.bytes>MAX_BYTES) return fail(404);
 if(request.method==='DELETE'){
  if(env.ALLOW_PINNED_CLAIM==='true')await env.MEDIA.delete(grantKey);
  await env.MEDIA.delete(target.key);
  return fail(204);
 }
 return new Response(value,{headers:{'Content-Type':'application/zip','Content-Length':String(m.bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
export default {fetch(request,env){return handle(request,env).catch(()=>fail(503));}};
