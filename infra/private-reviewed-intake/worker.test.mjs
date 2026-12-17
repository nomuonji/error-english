import test from 'node:test';
import assert from 'node:assert/strict';
import {handle} from './worker.mjs';
const enc=new TextEncoder(), b64=(b)=>Buffer.from(b).toString('base64url');
const {privateKey, publicKey}=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const publicJwk=await crypto.subtle.exportKey('jwk',publicKey);
const bytes=enc.encode('test fixture—not actual media');
const digest=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
const origin='https://test.example', ep='aw-004-example', url=origin+'/v1/media/'+ep+'/'+digest;
const ingress='a'.repeat(43), now=1800000000;
async function jwt(extra={}){
 const h=b64(JSON.stringify({alg:'RS256',kid:'foo'}));
 const p=b64(JSON.stringify({iss:'https://token.actions.githubusercontent.com',aud:url,repository:'nomuonji/error-english',repository_id:'1106372219',repository_owner_id:'63096515',actor_id:'63096515',actor:'nomuonji',event_name:'issue_comment',ref:'refs/heads/main',workflow_ref:'nomuonji/error-english/.github/workflows/annotated-world-delivery.yml@refs/heads/main',sub:'repo:nomuonji/error-english:ref:refs/heads/main',run_id:'123',iat:now-5,nbf:now-5,exp:now+300,...extra}));
 return h+'.'+p+'.'+b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',privateKey,enc.encode(h+'.'+p)));
}
const deps={now:()=>now,fetcher:async(u)=>{assert.equal(u,'https://token.actions.githubusercontent.com/.well-known/jwks');return Response.json({keys:[{...publicJwk,kid:'foo'}]})}};
const req=(method,token,body,options={})=>new Request(options.url??url,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Length':options.size??body.byteLength,'X-Expires-At':options.expires??now+600}:{})},body});
function context(){
 let entry;
 return {ORIGIN:origin,ENABLED:'true',INGRESS_TOKEN:ingress,MEDIA:{
  async put(k,v,o){entry={value:v.buffer,metadata:o.metadata}},
  async getWithMetadata(){return entry??{value:null,metadata:null}},
  async delete(){entry=null}
 }};
}
test('private signed bearer GET+DELETE; object never GETs with ingress or no bearer',async()=>{
 const c=context(); assert.equal((await handle(req('PUT',ingress,bytes),c,deps)).status,201);
 for(const t of ['',ingress,'a.b.c'])assert.equal((await handle(req('GET',t),c,deps)).status,403);
 const t=await jwt(),get=await handle(req('GET',t),c,deps);
 assert.equal(get.status,200);assert.equal(get.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(new Uint8Array(await get.arrayBuffer()),bytes);
 assert.equal((await handle(req('DELETE',t),c,deps)).status,204);
 assert.equal((await handle(req('GET',t),c,deps)).status,404);
});
test('wrong digest/size, expired/excess TTL or wrong ingress fails before staging',async()=>{
 const c=context();
 assert.equal((await handle(req('PUT','x',bytes),c,deps)).status,403);
 assert.equal((await handle(req('PUT',ingress,bytes,{size:1}),c,deps)).status,422);
 assert.equal((await handle(req('PUT',ingress,enc.encode('wrong')),c,deps)).status,422);
 assert.equal((await handle(req('PUT',ingress,bytes,{expires:now+86401}),c,deps)).status,400);
 assert.equal((await handle(req('PUT',ingress,bytes,{expires:now+5}),c,deps)).status,400);
});
test('signed JWT with wrong audience, actor, repo, branch, event, workflow or expired is denied',async()=>{
 const c=context(); await handle(req('PUT',ingress,bytes),c,deps);
 for(const e of [{aud:origin},{actor_id:'1'},{repository_id:'1'},{ref:'refs/heads/feature'},{event_name:'pull_request'},{workflow_ref:'nomuonji/error-english/.github/workflows/dopa-reviewed-release.yml@refs/heads/main'},{exp:now}])
  assert.equal((await handle(req('GET',await jwt(e)),c,deps)).status,403,e);
 const [h,p,s]=(await jwt()).split('.'); const bad=(s[0]==='A'?'B':'A')+s.slice(1);
 assert.equal((await handle(req('GET',[h,p,bad].join('.')),c,deps)).status,403);
 c.ENABLED='false';assert.equal((await handle(req('GET',await jwt()),c,deps)).status,404);
});

test('owner-pinned short-lived preimage claim authorizes only the exact episode/package',async()=>{
 const c=context();
 const db=new Map();
 c.MEDIA={async put(k,v,o){ db.set(k,{v,m:o.metadata}) },async get(k){return db.has(k)?JSON.parse(db.get(k).v):null},
  async getWithMetadata(k){const e=db.get(k);return e?{value:e.v.buffer,metadata:e.m}:{value:null,metadata:null}},async delete(k){db.delete(k)}};
 c.ALLOW_PINNED_CLAIM='true';
 assert.equal((await handle(req('PUT',ingress,bytes),c,deps)).status,201);
 const raw='b'.repeat(64), claimSha=Buffer.from(await crypto.subtle.digest('SHA-256',enc.encode(raw))).toString('hex');
 const approval={episode:ep,archiveSha:digest,claimSha,runId:'123',runAttempt:'1',expiresAt:now+150};
 const admin=(x,token=ingress)=>req('PUT',token,enc.encode(JSON.stringify(x)),{url:url.replace('/media/','/authorize/')});
 const claim=(method='GET',v=raw)=>new Request(url,{method,headers:{Authorization:'Claim '+v}});
 assert.equal((await handle(claim(),c,deps)).status,403);
 assert.equal((await handle(admin(approval,raw),c,deps)).status,403);
 assert.equal((await handle(admin({...approval,expiresAt:now+601}),c,deps)).status,400);
 assert.equal((await handle(admin(approval),c,deps)).status,201);
 assert.equal((await handle(claim('GET','c'.repeat(64)),c,deps)).status,403);
 assert.equal((await handle(claim(),c,{...deps,now:()=>now+160})).status,403);
 assert.equal((await handle(claim(),c,deps)).status,200);
 assert.equal((await handle(claim('DELETE'),c,deps)).status,204);
 assert.equal(db.size,0);
});
