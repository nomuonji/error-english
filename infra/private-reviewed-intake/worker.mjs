const ISSUER = 'https://token.actions.githubusercontent.com';
// Public issuer keys retrieved 2026-12-17 from the discovery-pinned HTTPS JWKS URL.
const REVIEWED_FALLBACK = {
 expiresAt: Math.floor(Date.parse('2026-12-24T21:00:00Z') / 1000),
 keys: [{"kty":"RSA","alg":"RS256","use":"sig","kid":"cc413527-173f-5a05-976e-9c52b1d7b431","n":"w4M936N3ZxNaEblcUoBm-xu0-V9JxNx5S7TmF0M3SBK-2bmDyAeDdeIOTcIVZHG-ZX9N9W0u1yWafgWewHrsz66BkxXq3bscvQUTAw7W3s6TEeYY7o9shPkFfOiU3x_KYgOo06SpiFdymwJflRs9cnbaU88i5fZJmUepUHVllP2tpPWTi-7UA3AdP3cdcCs5bnFfTRKzH2W0xqKsY_jIG95aQJRBDpbiesefjuyxcQnOv88j9tCKWzHpJzRKYjAUM6OPgN4HYnaSWrPJj1v41eEkFM1kORuj-GSH2qMVD02VklcqaerhQHIqM-RjeHsN7G05YtwYzomE5G-fZuwgvQ","e":"AQAB"},{"kty":"RSA","alg":"RS256","use":"sig","kid":"38826b17-6a30-5f9b-b169-8beb8202f723","n":"5Manmy-zwsk3wEftXNdKFZec4rSWENW4jTGevlvAcU9z3bgLBogQVvqYLtu9baVm2B3rfe5onadobq8po5UakJ0YsTiiEfXWdST7YI2Sdkvv-hOYMcZKYZ4dFvuSO1vQ2DgEkw_OZNiYI1S518MWEcNxnPU5u67zkawAGsLlmXNbOylgVfBRJrG8gj6scr-sBs4LaCa3kg5IuaCHe1pB-nSYHovGV_z0egE83C098FfwO1dNZBWeo4Obhb5Z-ZYFLJcZfngMY0zJnCVNmpHQWOgxfGikh3cwi4MYrFrbB4NTlxbrQ3bL-rGKR5X318veyDlo8Dyz2KWMobT4wB9U1Q","e":"AQAB"},{"kty":"RSA","alg":"RS256","use":"sig","kid":"38E9B30B3A023A1B72309921A69A42FCC496C42C","n":"tEq2Fp9HcdT5MwMsB_UTm8j_woJJLi3sA-y0RX2tioTm581seyfvOH6lJ5JmHVtS-_fb8B2tRT1pznHQSNq14PsJdu9bp5egbWmIz-5RvhqoM-oKem_MJENCNFuqXijRLT47FRdfH3inqde1vJlA_JJHCqYMKIpHH7kqNFYcCpwr0vk80Hc2rTyL0uBXI7NqBZbtUgNoyucWO5O7QQrPNOmlr-GI8aFckFRfobCaCOiH9qW02FtkV74fwBGVCNhNf3a1CK81-O8xEGimvVydI_pQA5B8QqVuQjY_ntOu555HdirA0hKkY6fsE9eZCMFmWDHZ2kSWLjhabxWxIzSzXQ","e":"AQAB"},{"kty":"RSA","alg":"RS256","use":"sig","kid":"4F3E9AD8C9A6F5EB3173006F4FA630E28F43DCE9","n":"tGevqhkBGn8NB0dKxs8Ddxhn-xZPm55svcSlkJZEOwDOXDLl_0-iVOVKNJfcHHLHvMqa6zh2DDcpAWZi2FpeBAJupsrymqwzllxOODWKWoVIoaIjOO7h1JLiF9Knwuq-o6BPtKdwOT-bOrXRzChMtQsc5C1Auex-D0Z6loObBuK1Lkm0RK9ISQsLqBEwq8g0OOupI_shU1r2rT2G0nkZ0CvxVlQeUGShFi8Mdys2s5LPqBwjC4LKwjk8moWQV32KEccbTPKxnG_539DxRglHJgHPHisSVGsfZIUXi2chtXdQHZPdVve8ZRmknCykZtkJ6K87llSUXi7oyzhCIZdiUQ","e":"AQAB"}]
};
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
 const m=p.match(/^\/v1\/media\/((aw|dopa)-[0-9]{3}-[a-z0-9-]{1,64})\/([a-f0-9]{64})$/);
 if(!m) return null;
 const [,episode,series,sha]=m;
 const workflow=series==='aw'?'annotated-world-delivery.yml':'dopa-reviewed-release.yml';
 return {episode,sha,key:episode+'/'+sha,workflow};
}
export async function verifyOidc(token, target, origin, fetcher=fetch, now=epoch(), fallback=REVIEWED_FALLBACK) {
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
  let keys;
  try {
   const res=await fetcher(ISSUER+'/.well-known/jwks',{redirect:'error',signal:AbortSignal.timeout(5000)});
   if(res.ok) {
    const jwks=await res.json();
    // A valid online keyset is authoritative, including revocation or unknown kid.
    if(!Array.isArray(jwks.keys))return false;
    keys=jwks.keys;
   }else if (![429,500,502,503,504].includes(res.status))return false;
  } catch(e){
   // A malformed response is not a network outage; fail closed.
   if(e instanceof SyntaxError)return false;
  }
  if(!keys){
   if(!Number.isInteger(fallback?.expiresAt)||fallback.expiresAt<=now||!Array.isArray(fallback.keys))return false;
   keys=fallback.keys;
  }
  const matches=keys.filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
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
 if(request.method==='PUT'){
  if(!auth.startsWith('Bearer ')||!await matchSecret(auth.slice(7),env.INGRESS_TOKEN))return fail(403);
  const n=Number(request.headers.get('Content-Length')), expiresAt=Number(request.headers.get('X-Expires-At'));
  if(!Number.isSafeInteger(n)||n<=0||n>MAX_BYTES||!Number.isSafeInteger(expiresAt)||expiresAt<now+60||expiresAt>now+MAX_TTL)return fail(400);
  const bytes=await streamBounded(request,n);
  if(!bytes||hex(await hash(bytes))!==target.sha)return fail(422);
  await env.MEDIA.put(target.key,bytes,{metadata:{episode:target.episode,sha:target.sha,bytes:n,expiresAt},expiration:expiresAt});
  return fail(201);
 }
 if(!auth.startsWith('Bearer ')||!await verifyOidc(auth.slice(7),target,env.ORIGIN,deps.fetcher,now)) return fail(403);
 const {value,metadata:m}=await env.MEDIA.getWithMetadata(target.key,{type:'arrayBuffer'});
 if(!value||!m||m.episode!==target.episode||m.sha!==target.sha||!Number.isInteger(m.expiresAt)||m.expiresAt<=now||
    m.expiresAt>now+MAX_TTL||m.bytes!==value.byteLength||m.bytes<=0||m.bytes>MAX_BYTES) return fail(404);
 if(request.method==='DELETE'){
  await env.MEDIA.delete(target.key);
  return fail(204);
 }
 return new Response(value,{headers:{'Content-Type':'application/zip','Content-Length':String(m.bytes),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
export default {fetch(request,env){return handle(request,env).catch(()=>fail(503));}};
