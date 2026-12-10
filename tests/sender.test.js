// The notification sender (functions/api/notify.js, on Cloudflare): who may send what, encryption,
// Family Sync events and shift changes, and the reminder store. Runs without a browser, with a
// pretend database, storage box and push service. The real private key is never used: a stand-in key
// is generated for each run (the module's public key is swapped for the stand-in's while testing).
'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), nodeCrypto=require('crypto');
const {suite,check,ROOT}=require('./lib');
let ece=null; try{ ece=require('http_ece'); }catch(e){ try{ ece=require(path.join(__dirname,'node_modules','http_ece')); }catch(e2){} }

module.exports=async function(){
  // Load the sender as a module (it uses export), from a temporary .mjs copy
  const tmp=path.join(os.tmpdir(),'notify-test-'+process.pid+'.mjs');
  fs.copyFileSync(path.join(ROOT,'functions','api','notify.js'),tmp);
  const m=await import('file://'+tmp);
  // Stand-in signing key in place of the real one
  const stand=nodeCrypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({format:'jwk'});
  const realImport=crypto.subtle.importKey.bind(crypto.subtle);
  crypto.subtle.importKey=function(fmt,key,alg,ext,uses){
    if(fmt==='jwk'&&key&&key.kty==='EC'&&key.d) key=Object.assign({},key,{x:stand.x,y:stand.y});
    return realImport(fmt,key,alg,ext,uses);
  };
  const env={VAPID_PRIVATE_KEY:stand.d};
  const phone=function(name){ const e=nodeCrypto.createECDH('prime256v1'); e.generateKeys(); const a=nodeCrypto.randomBytes(16);
    return {e,a,sub:{endpoint:'https://fcm.googleapis.com/fcm/send/'+name,keys:{p256dh:e.getPublicKey().toString('base64url'),auth:a.toString('base64url')}}}; };
  const read=function(ph,body){ return ece?JSON.parse(ece.decrypt(Buffer.from(body),{version:'aes128gcm',privateKey:ph.e,authSecret:ph.a.toString('base64url')}).toString()):null; };
  let sent=[], firebase={}, pushStatus=201, jwks={keys:[]};
  const realFetch=globalThis.fetch;
  globalThis.fetch=async function(url,o){ url=String(url); o=o||{};
    if(url.indexOf('service_accounts')>-1) return new Response(JSON.stringify(jwks));
    if(url.indexOf('firebasedatabase.app')>-1){ const k=decodeURIComponent(url.replace(/^.*\.app\//,'').replace(/\.json$/,''));
      if(o.method==='DELETE'){ delete firebase[k]; return new Response('null'); } return new Response(JSON.stringify(firebase[k]===undefined?null:firebase[k])); }
    sent.push({to:url.split('/').pop(),body:o.body,headers:o.headers}); return new Response('',{status:pushStatus}); };
  const call=async function(body,e){ const r=await m.onRequestPost({env:e||env,request:new Request('https://x/api/notify',{method:'POST',body:JSON.stringify(body)})}); return {status:r.status,json:await r.json()}; };
  try{
    suite('Sender: who may send what');
    const kim=phone('KIM'), cat=phone('CAT');
    let r=await call({kind:'test',sub:kim.sub,url:'https://myshiftroster.app/test/'},{});
    check('without the private key set up it refuses',r.status===503);
    sent=[]; r=await call({kind:'test',sub:kim.sub,url:'https://myshiftroster.app/test/'});
    check('anyone can send themselves the fixed test notification',r.json.ok&&sent.length===1);
    if(ece) check('the message is encrypted for that phone only',/Notifications are on/.test(read(kim,sent[0].body).title));
    check('it is signed (VAPID) and encrypted (aes128gcm)',/^vapid t=.+, k=/.test(sent[0].headers.Authorization)&&sent[0].headers['Content-Encoding']==='aes128gcm');
    r=await call({kind:'reply',sub:kim.sub,idToken:'a.b.c',title:'spoof'});
    check('a "Kim replied" message without Kim\'s sign-in is refused',r.status===403);
    // A valid sign-in token, made with a stand-in Google key
    const g=nodeCrypto.generateKeyPairSync('rsa',{modulusLength:2048}); jwks={keys:[Object.assign(g.publicKey.export({format:'jwk'}),{kid:'k1',alg:'RS256'})]};
    const now=Math.floor(Date.now()/1000);
    const tok=function(c){ const h=Buffer.from(JSON.stringify({alg:'RS256',kid:'k1'})).toString('base64url'), p=Buffer.from(JSON.stringify(c)).toString('base64url');
      return h+'.'+p+'.'+nodeCrypto.sign('sha256',Buffer.from(h+'.'+p),g.privateKey).toString('base64url'); };
    const base={aud:'qr--roster',iss:'https://securetoken.google.com/qr--roster',iat:now,exp:now+3600};
    sent=[]; r=await call({kind:'reply',sub:kim.sub,idToken:tok(Object.assign({},base,{sub:'9IlkXE87AcMpG1pzLQc6yEhnWG02'})),title:'💬 Kim replied',body:'hi',url:'https://evil.example/'});
    check('Kim\'s signed-in reply is sent',r.json.ok&&sent.length===1);
    if(ece) check('links to other websites are removed',read(kim,sent[0].body).url==='');
    r=await call({kind:'reply',sub:kim.sub,idToken:tok(Object.assign({},base,{sub:'someone-else'})),title:'x'});
    check('someone else\'s sign-in is refused',r.status===403);
    pushStatus=410; r=await call({kind:'test',sub:kim.sub}); pushStatus=201;
    check('a phone that turned notifications off is reported as gone',r.json.gone===true);

    suite('Sender: Family Sync events and shift changes');
    const P='TEST-BLUE-TRAIN-42';
    firebase['roster/'+P+'/push']={dk:{sub:kim.sub,role:'owner',events:true},dc:{sub:cat.sub,role:'partner',events:true,shifts:true},doff:{sub:phone('OFF').sub,events:false,shifts:false}};
    sent=[]; r=await call({kind:'event',path:P,fromDevice:'dc',who:'Cat',date:'2026-12-24',time:'11:30',title:'Dentist',url:'https://myshiftroster.app/test/?day=2026-12-24'});
    check('an event added by Cat goes to Kim only',r.json.sent===1&&sent.length===1&&sent[0].to==='KIM',sent.map(function(x){ return x.to; }));
    if(ece) check('it reads "Cat added an event · Dentist · Thu 24 Dec at 11:30 am"',(function(){ const x=read(kim,sent[0].body); return x.title==='📅 Cat added an event'&&x.body==='Dentist · Thu 24 Dec at 11:30 am'; })());
    r=await call({kind:'event',path:'../usage',date:'2026-12-24'});
    check('a bad sync PIN path is refused',r.status===400);
    const bris=function(n){ return new Date(Date.now()+10*3600e3+n*86400e3).toISOString().slice(0,10); };
    firebase['roster/'+P+'/shiftAlert']={on:true,days:2};
    sent=[]; r=await call({kind:'shift',path:P,fromDevice:'dk',who:'Kim',changes:[{date:bris(1),now:'07:15–15:45',was:'05:30'}]});
    check('a shift change tomorrow goes to Person 2 only',r.json.sent===1&&sent.length===1&&sent[0].to==='CAT');
    sent=[]; r=await call({kind:'shift',path:P,fromDevice:'dk',who:'Kim',changes:[{date:bris(5),now:'AL'}]});
    check('a change outside the chosen days is not sent',sent.length===0);
    firebase['roster/'+P+'/shiftAlert']={on:false,days:2};
    sent=[]; r=await call({kind:'shift',path:P,fromDevice:'dk',who:'Kim',changes:[{date:bris(1),now:'x'}]});
    check('with shift alerts off nothing is sent',sent.length===0);

    suite('Sender: reminder store and the 15-minute check');
    const store=new Map(); let lists=0;
    const KV={async put(k,v,o){ store.set(k,{v,meta:o&&o.metadata}); },async get(k,t){ const e=store.get(k); return e?(t==='json'?JSON.parse(e.v):e.v):null; },
      async delete(k){ store.delete(k); },async list(o){ lists++; return {keys:[...store.keys()].filter(function(k){ return k.indexOf(o.prefix)===0; }).map(function(n){ return {name:n,metadata:store.get(n).meta}; }),list_complete:true}; }};
    const kv=Object.assign({},env,{REMINDERS:KV}), t=Date.now();
    r=await call({kind:'due'});
    check('without the store it says so (and doesn\'t fail)',r.json.ok===false&&r.json.why==='no-store');
    r=await call({kind:'schedule',device:'dev123456',sub:kim.sub,items:[{at:t+3600e3,title:'later'},{at:t-60e3,title:'now',url:'https://evil.example'},{at:t+200*86400e3,title:'too far'}]},kv);
    check('a phone can save its reminders (far-off ones dropped)',r.json.saved===2);
    sent=[]; r=await call({kind:'due'},kv);
    check('due reminders are sent and removed, the rest kept',r.json.sent===1&&JSON.parse(store.get('r:dev123456').v).items.length===1);
    sent=[]; r=await call({kind:'due'},kv);
    check('nothing is sent twice',sent.length===0);
    lists=0; for(let i=0;i<20;i++) await call({kind:'due',nudge:true},kv);
    check('app nudges run at most once every 9 minutes',lists===0);
    r=await call({kind:'schedule',device:'../bad',sub:kim.sub,items:[]},kv);
    check('a bad device id is refused',r.status===400);
    r=await call({kind:'schedule',device:'dev123456',sub:kim.sub,items:[]},kv);
    check('an empty list removes that phone\'s reminders',!store.has('r:dev123456'));
  }finally{
    globalThis.fetch=realFetch; crypto.subtle.importKey=realImport; try{ fs.unlinkSync(tmp); }catch(e){}
  }
  if(!ece) console.log('  (http_ece not installed: message contents not decrypted; run "npm install" in tests/ to include those checks)');
};
