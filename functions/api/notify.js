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
//  - kind "event": Family Sync. "Cat added an event on Wed 24 Dec at 11:30 am". The phones to tell
//    are read here from that sync PIN's own area (roster/<PIN>/push), never taken from the request,
//    so only someone who knows the PIN can reach those phones, and only with an event message.
//  - kind "shift": Family Sync. "Kim changed a shift · Fri 12 Dec: now 05:30–14:00 (was RDO)", to
//    Person 2's phones on that PIN, only while the PIN's shared switch (roster/<PIN>/shiftAlert) is
//    on and only for shifts within its number of days (Brisbane time).
//  - kind "schedule": a phone saves its own upcoming reminders (swap emails, claims) in the
//    Cloudflare KV store bound as REMINDERS (namespace shiftroster-reminders, set up in the
//    project's Settings → Bindings), under its device id. Empty list = delete.
//  - kind "due": sends the reminders whose time has come and removes them. Called every 15
//    minutes by .github/workflows/reminders.yml. Safe to call any time: it only sends what's due.

const VAPID_PUBLIC_KEY='BDQOMuxfZzAe8GKh6VOJiVe8YMrnPhiZCBRcWLzuQ9jjdtBMuWlURlPfl7okZntGv5TX6m1oAKfjw-3L67ILrWo';
const OWNER_UID='9IlkXE87AcMpG1pzLQc6yEhnWG02';
const FIREBASE_PROJECT='qr--roster';
const CONTACT='https://myshiftroster.app';
const DB_URL='https://qr--roster-default-rtdb.asia-southeast1.firebasedatabase.app';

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
const short=function(s,n){ s=String(s||'').replace(/[\u0000-\u001f]/g,' ').trim(); return s.length>n?s.slice(0,n-1)+'…':s; };
const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function niceDate(ds){ const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(ds||''); if(!m) return ''; const d=new Date(Date.UTC(+m[1],+m[2]-1,+m[3])); if(isNaN(d)) return ''; return DAYS[d.getUTCDay()]+' '+d.getUTCDate()+' '+MONTHS[d.getUTCMonth()]; }
function niceTime(t){ const m=/^(\d{1,2}):(\d{2})$/.exec(t||''); if(!m) return ''; let h=+m[1]; const ap=h>=12?'pm':'am'; h=h%12||12; return h+':'+m[2]+' '+ap; }
function validPath(p){ return typeof p==='string'&&p.length>=8&&p.length<=70&&!/[.#$\[\]\/\u0000-\u001f]/.test(p); }

async function sendOne(sub,msg,env){
  const body=await encryptPayload(sub,JSON.stringify(msg));
  const res=await fetch(sub.endpoint,{method:'POST',headers:{
    'Authorization':await vapidHeader(sub.endpoint,env.VAPID_PRIVATE_KEY),
    'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream','TTL':'86400','Urgency':'high'},body:body});
  return res.status;
}

// Timed reminders (swap emails, claims), kept per device in KV
const DAY_MS=86400000;
function validDevice(d){ return typeof d==='string'&&/^[A-Za-z0-9_-]{6,64}$/.test(d); }
async function saveSchedule(req,env){
  if(!env.REMINDERS) return json({error:'no-store'},503);
  if(!validDevice(req.device)) return json({error:'bad-device'},400);
  const key='r:'+req.device, now=Date.now();
  const items=(Array.isArray(req.items)?req.items:[]).slice(0,30).map(function(it){
    return {at:+it.at,title:short(it.title,80),body:short(it.body,200),tag:short(it.tag,60),url:short(it.url,300)};
  }).filter(function(it){ return it.at>now-3600000&&it.at<now+90*DAY_MS&&it.title; }).sort(function(a,b){ return a.at-b.at; });
  if(!items.length){ await env.REMINDERS.delete(key); return json({ok:true,saved:0}); }
  const sub=cleanSub(req.sub); if(!sub) return json({error:'bad-subscription'},400);
  items.forEach(function(it){ if(it.url&&!/^https:\/\/(myshiftroster\.app|woodk3-hue\.github\.io)\//.test(it.url)) it.url=''; });
  await env.REMINDERS.put(key,JSON.stringify({sub:sub,items:items}),{metadata:{next:items[0].at},expirationTtl:Math.ceil((items[items.length-1].at-now)/1000)+7*86400});
  return json({ok:true,saved:items.length});
}
// Also nudged by the app whenever someone opens it (nudge:true). Nudges run at most once every
// 9 minutes for everyone together, so the store's free daily limits aren't used up.
async function sendDue(env,nudge){
  if(!env.REMINDERS) return json({ok:false,why:'no-store'});
  const now=Date.now(); let cursor, sent=0, checked=0;
  const last=+(await env.REMINDERS.get('meta:last_due'))||0;
  if(nudge&&now-last<9*60000) return json({ok:true,skipped:true});
  await env.REMINDERS.put('meta:last_due',String(now));
  do{
    const page=await env.REMINDERS.list({prefix:'r:',cursor:cursor});
    for(const k of page.keys){
      checked++;
      if(!k.metadata||!(k.metadata.next<=now)) continue;
      const rec=await env.REMINDERS.get(k.name,'json'); if(!rec||!rec.items){ await env.REMINDERS.delete(k.name); continue; }
      const due=rec.items.filter(function(it){ return it.at<=now; }), rest=rec.items.filter(function(it){ return it.at>now; });
      // Save first, so a second run at the same moment can't send the same reminder twice
      if(rest.length) await env.REMINDERS.put(k.name,JSON.stringify({sub:rec.sub,items:rest}),{metadata:{next:rest[0].at},expirationTtl:Math.ceil((rest[rest.length-1].at-now)/1000)+7*86400});
      else await env.REMINDERS.delete(k.name);
      for(const it of due){
        if(it.at<now-36*3600000) continue;   // too old to be useful
        const st=await sendOne(rec.sub,{title:it.title,body:it.body,url:it.url,tag:it.tag},env).catch(function(){ return 0; });
        if(st===404||st===410){ await env.REMINDERS.delete(k.name); break; }
        if(st>=200&&st<300) sent++;
      }
    }
    cursor=page.list_complete?null:page.cursor;
  }while(cursor);
  return json({ok:true,checked:checked,sent:sent});
}

// Family Sync: tell Person 2 that the Owner changed a shift coming up soon
function brisbaneToday(){ const d=new Date(Date.now()+10*3600*1000); return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()); }
async function sendShift(req,env){
  if(!validPath(req.path)) return json({error:'bad-path'},400);
  const base=DB_URL+'/roster/'+encodeURIComponent(req.path);
  const [list,setting]=await Promise.all([
    fetch(base+'/push.json').then(function(r){ return r.json(); }).catch(function(){ return null; }),
    fetch(base+'/shiftAlert.json').then(function(r){ return r.json(); }).catch(function(){ return null; })]);
  if(!setting||!setting.on) return json({ok:true,sent:0,why:'off'});
  const days=Math.max(1,Math.min(7,parseInt(setting.days,10)||2)), t0=brisbaneToday();
  const changes=(Array.isArray(req.changes)?req.changes:[]).slice(0,7).filter(function(c){
    const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(c&&c.date||''); if(!m) return false;
    const diff=Math.round((Date.UTC(+m[1],+m[2]-1,+m[3])-t0)/86400000); return diff>=0&&diff<=days; });
  if(!changes.length||!list||typeof list!=='object') return json({ok:true,sent:0});
  const who=short(req.who,30)||'Your partner';
  const lines=changes.map(function(c){ return niceDate(c.date)+': now '+(short(c.now,30)||'nothing')+(c.was?' (was '+short(c.was,30)+')':''); });
  const msg={title:'🚆 '+who+' changed '+(changes.length>1?changes.length+' shifts':'a shift'),body:lines.join('\n'),
    url:short(req.url,300),tag:'shift-'+changes[0].date};
  if(msg.url&&!/^https:\/\/(myshiftroster\.app|woodk3-hue\.github\.io)\//.test(msg.url)) msg.url='';
  let sent=0;
  for(const id of Object.keys(list).slice(0,10)){
    const e=list[id]; if(!e||id===req.fromDevice||e.role!=='partner'||e.shifts===false) continue;
    const sub=cleanSub(e.sub); if(!sub) continue;
    const st=await sendOne(sub,msg,env).catch(function(){ return 0; });
    if(st===404||st===410) await fetch(base+'/push/'+encodeURIComponent(id)+'.json',{method:'DELETE'}).catch(function(){});
    else if(st>=200&&st<300) sent++;
  }
  return json({ok:true,sent:sent});
}

// Family Sync: tell the other phones on this PIN that an event was added
async function sendEvent(req,env){
  if(!validPath(req.path)) return json({error:'bad-path'},400);
  const date=niceDate(req.date); if(!date) return json({error:'bad-date'},400);
  const time=niceTime(req.time), who=short(req.who,30)||'Someone', what=short(req.title,60);
  const base=DB_URL+'/roster/'+encodeURIComponent(req.path)+'/push';
  const list=await (await fetch(base+'.json')).json().catch(function(){ return null; });
  if(!list||typeof list!=='object') return json({ok:true,sent:0});
  const msg={title:'📅 '+who+' added an event',body:(what?what+' · ':'')+date+(time?' at '+time:''),
    url:short(req.url,300),tag:'event-'+short(req.date,10)};
  if(msg.url&&!/^https:\/\/(myshiftroster\.app|woodk3-hue\.github\.io)\//.test(msg.url)) msg.url='';
  let sent=0;
  for(const id of Object.keys(list).slice(0,10)){
    const e=list[id]; if(!e||id===req.fromDevice||e.events===false) continue;
    const sub=cleanSub(e.sub); if(!sub) continue;
    const st=await sendOne(sub,msg,env).catch(function(){ return 0; });
    if(st===404||st===410) await fetch(base+'/'+encodeURIComponent(id)+'.json',{method:'DELETE'}).catch(function(){});
    else if(st>=200&&st<300) sent++;
  }
  return json({ok:true,sent:sent});
}

export async function onRequestPost(context){
  const env=context.env||{};
  if(!env.VAPID_PRIVATE_KEY) return json({error:'not-set-up'},503);
  let req; try{ req=await context.request.json(); }catch(e){ return json({error:'bad-request'},400); }
  if(req&&req.kind==='event') return sendEvent(req,env);
  if(req&&req.kind==='shift') return sendShift(req,env);
  if(req&&req.kind==='schedule') return saveSchedule(req,env);
  if(req&&req.kind==='due') return sendDue(env,!!req.nudge);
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
