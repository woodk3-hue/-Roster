// Shared helpers for the app's automatic tests (run with: node tests/run-all.js).
// Each test opens the app in headless Chromium on a tiny local web server, with pretend versions
// of the online services (Firebase database, the notification sender, phone notifications), so
// nothing real is touched and no network is needed.
'use strict';
const http=require('http'), fs=require('fs'), path=require('path');
let pw; try{ pw=require('playwright'); }catch(e){ pw=require(path.join(__dirname,'node_modules','playwright')); }
const {chromium,devices}=pw;
const ROOT=path.resolve(__dirname,'..');

// ── Results ──
const results=[];
let current='';
function suite(name){ current=name; console.log(' '+name); }
function check(name,ok,detail){
  results.push({suite:current,name,ok:!!ok,detail:ok?'':(detail===undefined?'':String(detail))});
  console.log((ok?'  ✓ ':'  ✗ ')+name+(ok?'':'  ← '+(detail===undefined?'':JSON.stringify(detail))));
}

// ── Local web server for the repo (serves /index.html, /test/index.html, …) ──
const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
function startServer(){
  return new Promise(function(res){
    const srv=http.createServer(function(req,resp){
      let u=decodeURIComponent(req.url.split('?')[0]); if(u.endsWith('/')) u+='index.html';
      const f=path.join(ROOT,u);
      if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){ resp.writeHead(404); resp.end(); return; }
      resp.writeHead(200,{'content-type':TYPES[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(resp);
    });
    srv.listen(0,'127.0.0.1',function(){ res({srv,base:'http://127.0.0.1:'+srv.address().port}); });
  });
}

// ── A pretend Firebase database shared by every "phone" in a test ──
function makeDB(){
  const DB={};
  const get=function(p){ return p.split('/').reduce(function(o,k){ return o==null?o:o[k]; },DB); };
  const set=function(p,v){ const ks=p.split('/'); let o=DB; ks.slice(0,-1).forEach(function(k){ o[k]=o[k]||{}; o=o[k]; });
    if(v==null) delete o[ks[ks.length-1]]; else o[ks[ks.length-1]]=JSON.parse(JSON.stringify(v)); };
  return {DB,get,set};
}
// Replaces the app's Firebase with one that reads and writes the shared pretend database
const FAKE_FIREBASE=`(function(){
  const user={uid:'9IlkXE87AcMpG1pzLQc6yEhnWG02',email:'owner@example.com',getIdToken:()=>Promise.resolve('TOKEN')};
  let n=0;
  const ref=p=>({
    child:c=>ref(p+'/'+c),
    push:v=>{const k='k'+Date.now()+'_'+(n++)+'_'+Math.random().toString(36).slice(2,8);  // unique across phones, like real Firebase
    const pr=window.__dbSet(p+'/'+k,v==null?null:JSON.stringify(v));pr.key=k;return pr;},
    set:v=>window.__dbSet(p,v==null?null:JSON.stringify(v)),
    update:o=>Promise.all(Object.keys(o).map(k=>window.__dbSet(p+'/'+k,o[k]==null?null:JSON.stringify(o[k])))),
    remove:()=>window.__dbSet(p,null),
    once:(ev,cb)=>{const pr=window.__dbGet(p).then(j=>({val:()=>j==null?null:JSON.parse(j)}));if(cb){pr.then(cb);return;}return pr;},
    on:(ev,cb)=>{ if(p==='.info/connected') setTimeout(()=>cb({val:()=>!window.__offline}),5);
      else { let last;const poll=()=>window.__dbGet(p).then(j=>{ if(j!==last){ last=j; cb({val:()=>j==null?null:JSON.parse(j)}); } });
        poll(); (window.__fbOn=window.__fbOn||{})[p]=setInterval(poll,200); } return cb; },
    off:()=>{ if(window.__fbOn&&window.__fbOn[p]){ clearInterval(window.__fbOn[p]); delete window.__fbOn[p]; } }, orderByChild:()=>ref(p), limitToLast:()=>ref(p)
  });
  const auth={currentUser:user,onAuthStateChanged:cb=>{setTimeout(()=>cb(user));return()=>{};},signOut:()=>Promise.resolve()};
  window.firebase={apps:[{}],database:()=>({ref}),auth:()=>auth};
  window.initFirebase=()=>{fbDb=firebase.database();return true;};
  fbDb=firebase.database();
})()`;
// Pretend phone notifications (push subscription + permission), with real encryption keys if given
function fakePush(name,keys){
  return `(function(){
    const sub={endpoint:'https://fcm.googleapis.com/fcm/send/${name}',keys:${JSON.stringify(keys||{p256dh:'P',auth:'A'})},
      toJSON(){return {endpoint:this.endpoint,keys:this.keys};},unsubscribe(){window.__unsub=true;return Promise.resolve(true);}};
    let has=null;const reg={pushManager:{getSubscription:()=>Promise.resolve(has),subscribe:o=>{window.__subOpts=o;has=sub;return Promise.resolve(sub);}}};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve(reg),addEventListener(){},controller:null}});
    let perm='default';window.Notification={get permission(){return perm;},requestPermission:()=>{perm='granted';return Promise.resolve('granted');}};
  })()`;
}

const ROSTER_JS=`(function(){const R={};for(let l=1;l<=440;l++)R[l]=['05:00|PB0'+l+'0S','05:10|PB0'+l+'1S','BLP','05:20|PB0'+l+'2S','05:30|PB0'+l+'3S','BLP','06:00|PB0'+l+'4S'];return R;})()`;

// ── A test session: browser + server + shared database + captured calls to /api/notify ──
async function session(){
  const {srv,base}=await startServer();
  const browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{});
  const db=makeDB(), api=[], errors=[], contexts=[];
  // Open the app as one person. path '/test/index.html' (test copy) or '/live/' (the test copy's code
  // served at a non-test address, so it behaves as the real app does).
  async function phone(label,opts){
    opts=opts||{};
    const ctx=await browser.newContext(Object.assign({},devices['Pixel 7'],{serviceWorkers:'block'},opts.context||{}));
    contexts.push(ctx);
    const p=await ctx.newPage();
    p.on('pageerror',function(e){ errors.push(label+': '+e.message); });
    p.on('dialog',function(d){ (opts.dialog==='dismiss'?d.dismiss():d.accept()).catch(function(){}); });
    await ctx.route(/gstatic|firebaseio|firebasedatabase|cdnjs|jsdelivr|supabase|ko-fi|googleapis/,function(r){ return r.abort(); });
    await ctx.route(/ntfy\.sh/,function(r){ api.push({who:label,kind:'ntfy',url:r.request().url()}); return r.fulfill({status:200,body:'{}'}); });
    await ctx.route(/\/api\/notify/,function(r){ let b={}; try{ b=JSON.parse(r.request().postData()||'{}'); }catch(e){} b.who=label; api.push(b);
      return r.fulfill({status:200,contentType:'application/json',body:'{"ok":true}'}); });
    await ctx.route(/\/live\/(index\.html)?(\?.*)?$/,function(r){ return r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(ROOT,'test','index.html'),'utf8')}); });
    await p.exposeFunction('__dbGet',function(pa){ const v=db.get(pa); return v==null?null:JSON.stringify(v); });
    await p.exposeFunction('__dbSet',function(pa,j){ db.set(pa,j==null?null:JSON.parse(j)); });
    const url=base+(opts.path||'/test/index.html');
    await p.goto(url); await p.waitForTimeout(500);
    await p.evaluate(function(a){
      const R=eval(a.R);
      localStorage.setItem('roster_data',JSON.stringify(R)); localStorage.setItem('TEST:roster_data',JSON.stringify(R)); ROSTER=R;
      S.anchorLink=3; S.anchorDate=fmtDate(getMonday(today())); S.myName=a.name; S.settings.cph=70.0042;
      ['app_version_seen'].forEach(function(k){ localStorage.setItem(k,APP_VERSION); });
      ['a2hs_seen','kofi_never'].forEach(function(k){ localStorage.setItem(k,'1'); });
      localStorage.setItem('last_export',String(Date.now()));
      saveState();
    },{R:ROSTER_JS,name:label});
    await p.reload(); await p.waitForTimeout(900);
    // The app keeps its roster in its own store, so give the reopened app the pretend roster again
    await p.evaluate(function(R){ ROSTER=eval(R); },ROSTER_JS);
    await p.evaluate(function(){ document.querySelectorAll('.modal-overlay').forEach(function(m){ m.style.display='none'; m.classList.remove('open'); }); });
    if(opts.firebase!==false) await p.evaluate(FAKE_FIREBASE);
    return p;
  }
  async function close(){ for(const c of contexts) await c.close().catch(function(){}); await browser.close(); srv.close(); }
  return {phone,db,api,errors,close,base};
}
const wait=function(ms){ return new Promise(function(r){ setTimeout(r,ms); }); };
// Wait (up to 8 seconds) until something is true in the page, instead of a fixed pause: GitHub's machines are slower
const waitFor=function(page,fn,arg){ return page.waitForFunction(fn,arg,{timeout:8000,polling:100}).catch(function(){}); };
// Same, for something outside the page (e.g. the pretend database)
const waitUntil=async function(fn){ for(let i=0;i<80&&!fn();i++) await wait(100); };

module.exports={suite,check,results,session,fakePush,wait,waitFor,waitUntil,ROOT};
