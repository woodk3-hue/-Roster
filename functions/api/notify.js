// Sends phone notifications (web push) for Shift Roster. Runs on Cloudflare Pages at
// https://myshiftroster.app/api/notify . The app's code is public, so the private key lives
// only in Cloudflare as the secret VAPID_PRIVATE_KEY (Settings → Variables and secrets,
// Production). After changing it, a new deployment is needed for it to take effect.
//
// Who can send what:
//  - kind "test": anyone, but only the fixed "notifications are working" message, to the
//    phone that asked. Lets people check notifications without being able to send other text.
//  - kind "reply": only the app owner (signed in with Google), e.g. "Kim replied to your
//    suggestion". The Firebase sign-in token is checked here.

const VAPID_PUBLIC_KEY='BDQOMuxfZzAe8GKh6VOJiVe8YMrnPhiZCBRcWLzuQ9jjdtBMuWlURlPfl7okZntGv5TX6m1oAKfjw-3L67ILrWo';
const OWNER_UID='9IlkXE87AcMpG1pzLQc6yEhnWG02';
const FIREBASE_PROJECT='qr--roster';
const CONTACT='https://myshiftroster.app';

const enc=new TextEncoder();
function b64uToBytes(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4) s+='='; const bin=atob(s); const out=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out; }
function bytesToB64u(b){ b=new Uint8Array(b); let s=''; for(let i=0;i<b.length;i++) s+=String.fromCharCode(b[i]); return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
function concat(){ let n=0; for(const a of arguments) n+=a.length; const out=new Uint8Array(n); let o=0; for(const a of arguments){ out.set(a,o); o+=a.length; } return out; }
async function hmac(key,data){ const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']); return new Uint8Array(await crypto.subtle.sign('HMAC',k,data)); }

// Encrypts the message for one phone (RFC 8291, "aes128gcm")
export async function encryptPayload(sub,text,salt,serverKeys){
  const uaPublic=b64uToBytes(sub.keys.p256dh), authSecret=b64uToBytes(sub.keys.auth);
  const as=serverKeys||await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const asPublic=new Uint8Array(await crypto.subtle.exportKey('raw',as.publicKey));
  const uaKey=await crypto.subtle.importKey('raw',uaPublic,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const ecdh=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:uaKey},as.privateKey,256));
  const prkKey=await hmac(authSecret,ecdh);
  const ikm=(await hmac(prkKey,concat(enc.encode('WebPush: info\0'),uaPublic,asPublic,new Uint8Array([1])))).slice(0,32);
  salt=salt||crypto.getRandomValues(new Uint8Array(16));
  const prk=await hmac(salt,ikm);
  const cek=(await hmac(prk,concat(enc.encode('Content-Encoding: aes128gcm\0'),new Uint8Array([1])))).slice(0,16);
  const nonce=(await hmac(prk,concat(enc.encode('Content-Encoding: nonce\0'),new Uint8Array([1])))).slice(0,12);
  const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
  const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,concat(enc.encode(text),new Uint8Array([2]))));
  const header=new Uint8Array(21+asPublic.length);
  header.set(salt,0); new DataView(header.buffer).setUint32(16,4096); header[20]=asPublic.length; header.set(asPublic,21);
  return concat(header,ct);
}

// Signs the "this push really comes from Shift Roster" header (VAPID, RFC 8292)
export async function vapidHeader(endpoint,privateKeyB64u){
  const pub=b64uToBytes(VAPID_PUBLIC_KEY);
  const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:bytesToB64u(pub.slice(1,33)),y:bytesToB64u(pub.slice(33,65)),d:privateKeyB64u.trim(),ext:true},{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const head=bytesToB64u(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
  const body=bytesToB64u(enc.encode(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+12*3600,sub:CONTACT})));
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(head+'.'+body));
  return 'vapid t='+head+'.'+body+'.'+bytesToB64u(sig)+', k='+VAPID_PUBLIC_KEY;
}

// Checks a Firebase sign-in token and returns the user id, or null
async function firebaseUid(idToken){
  try{
    const [h,p,s]=String(idToken||'').split('.');
    const head=JSON.parse(new TextDecoder().decode(b64uToBytes(h))), claims=JSON.parse(new TextDecoder().decode(b64uToBytes(p)));
    const now=Math.floor(Date.now()/1000);
    if(head.alg!=='RS256'||claims.aud!==FIREBASE_PROJECT||claims.iss!=='https://securetoken.google.com/'+FIREBASE_PROJECT||!(claims.exp>now)||!(claims.iat<=now+300)) return null;
    const jwks=await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',{cf:{cacheTtl:3600}})).json();
    const jwk=(jwks.keys||[]).find(function(k){ return k.kid===head.kid; }); if(!jwk) return null;
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    const ok=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64uToBytes(s),enc.encode(h+'.'+p));
    return ok?claims.sub:null;
  }catch(e){ return null; }
}

function json(obj,status){ return new Response(JSON.stringify(obj),{status:status||200,headers:{'content-type':'application/json','cache-control':'no-store'}}); }
function cleanSub(sub){
  if(!sub||typeof sub.endpoint!=='string'||!sub.keys||!sub.keys.p256dh||!sub.keys.auth) return null;
  let u; try{ u=new URL(sub.endpoint); }catch(e){ return null; }
  if(u.protocol!=='https:') return null;
  return {endpoint:sub.endpoint,keys:{p256dh:String(sub.keys.p256dh),auth:String(sub.keys.auth)}};
}
const short=function(s,n){ s=String(s||''); return s.length>n?s.slice(0,n-1)+'…':s; };

export async function onRequestPost(context){
  const env=context.env||{};
  if(!env.VAPID_PRIVATE_KEY) return json({error:'not-set-up'},503);
  let req; try{ req=await context.request.json(); }catch(e){ return json({error:'bad-request'},400); }
  const sub=cleanSub(req.sub); if(!sub) return json({error:'bad-subscription'},400);
  let msg;
  if(req.kind==='test'){
    msg={title:'🔔 Notifications are on',body:'This is how Shift Roster will let you know about things.',url:short(req.url,300),tag:'test'};
  }else if(req.kind==='reply'){
    if((await firebaseUid(req.idToken))!==OWNER_UID) return json({error:'not-allowed'},403);
    msg={title:short(req.title,80),body:short(req.body,200),url:short(req.url,300),tag:short(req.tag,60)};
  }else return json({error:'bad-kind'},400);
  if(msg.url&&!/^https:\/\/(myshiftroster\.app|woodk3-hue\.github\.io)\//.test(msg.url)) msg.url='';
  const body=await encryptPayload(sub,JSON.stringify(msg));
  const res=await fetch(sub.endpoint,{method:'POST',headers:{
    'Authorization':await vapidHeader(sub.endpoint,env.VAPID_PRIVATE_KEY),
    'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream','TTL':'86400','Urgency':'high'},body:body});
  // 404/410: that phone turned notifications off or the subscription expired
  if(res.status===404||res.status===410) return json({gone:true},200);
  if(!res.ok) return json({error:'push-failed',status:res.status},502);
  return json({ok:true});
}

export async function onRequest(){ return json({error:'use-post'},405); }
