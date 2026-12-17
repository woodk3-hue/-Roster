// Release checks for Shift Roster.
// Loads the app in headless Chromium with fixed, made-up data and compares the important maths
// (pay estimate, cycle hours, CBO count, leave hours, claim amounts, rule checks) with the answers
// saved in checks/expected.json. Also checks the app's files (every local css/js file the page loads
// exists and carries ?v=APP_VERSION; when checking the live copy, it matches test/ byte for byte) and
// that the app still opens with no signal once the service worker has cached it.
// Run before every release (see CLAUDE.md):
//
//   node checks/run-checks.js              check test/index.html (the copy you're about to release)
//   node checks/run-checks.js index.html   check the live copy
//   node checks/run-checks.js --update     save the current answers as the expected ones
//                                          (only after a change you MEANT to make to the maths)
//
// Needs Playwright (pre-installed in Claude Code cloud sessions: NODE_PATH=/opt/node22/lib/node_modules).
const http=require('http'), fs=require('fs'), path=require('path');
const {chromium}=require('playwright');

const ROOT=path.resolve(__dirname,'..');
const args=process.argv.slice(2);
const UPDATE=args.includes('--update');
const PAGE=args.find(a=>!a.startsWith('--'))||'test/index.html';
const EXPECTED=path.join(__dirname,'expected.json');
const TYPES={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.png':'image/png'};

function serve(){
  return new Promise(res=>{
    const srv=http.createServer((q,r)=>{
      const f=path.join(ROOT,decodeURIComponent(q.url.split('?')[0]));
      if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){ r.writeHead(404); return r.end(); }
      r.writeHead(200,{'Content-Type':TYPES[path.extname(f)]||'application/octet-stream'}); fs.createReadStream(f).pipe(r);
    }).listen(0,'127.0.0.1',()=>res(srv));
  });
}

// Each scenario runs inside the page and returns plain numbers / text to compare
const SCENARIOS={
  // A standard roster: link 3 starts Mon 30/11/2026 (first nine-day fortnight)
  setup:`(function(){
    const R={};
    for(let l=1;l<=10;l++) R[l]=['06:00|PB0'+l+'1S','06:00|PB0'+l+'2S','14:00|PB0'+l+'3S','BLP','05:30|PB0'+l+'5S','BLP','10:00|PB0'+l+'7S'];
    ROSTER=R; localStorage.setItem('roster_data',JSON.stringify(R)); JOBCARDS={};
    S.anchorLink=3; S.anchorDate='2026-11-30'; S.swaps=[]; S.plannedLeave=[]; S.claims=[]; S.customDeductions=[]; S.days={};
    S.settings.cph=70.0042; S.settings.superRate=12.75; S.settings.cycleStart='2026-09-07'; S.altClaimsV=2;
    saveState();
  })()`,
  pay:`(function(){
    S.days={
      '2026-12-01':{type:'normal',start:'06:00',end:'14:30'},
      '2026-12-03':{type:'blp_worked',start:'08:00',end:'16:00'},
      '2026-12-05':{type:'blp_worked',start:'09:00',end:'17:00'},
      '2026-12-06':{type:'normal',start:'10:00',end:'18:00'},
      '2026-12-08':{type:'sick'},
      '2026-12-09':{type:'normal',start:'06:00',end:'14:00',alt:{kind:'brought',orig:'06:30',credit:0,paid:1}}
    };
    S.plannedLeave=[{id:'al',type:'al',start:'2026-12-10',end:'2026-12-11'}];
    S.claims=[
      {id:'c1',type:'meal',date:'2026-12-02',amount:48.38,submitted:true,subDate:'2026-12-02',payFn:'2026-11-30'},
      {id:'c2',type:'outdepot',date:'2026-12-04',amount:140.01,hours:2,depot:'Robina',submitted:true,subDate:'2026-12-04',payFn:'2026-11-30'},
      {id:'c3',type:'meal',date:'2026-12-07',amount:48.38,submitted:false,planSub:'2026-12-08',payFn:'2026-11-30'},
      {id:'c4',type:'brought',date:'2026-12-09',hours:1,amount:70,submitted:true,subDate:'2026-12-09',payFn:'2026-11-30'}
    ];
    S.customDeductions=[{id:'d1',name:'Salary sacrifice',amount:100,taxType:'pre'},{id:'d2',name:'Union fees',amount:32.5,taxType:'post'}];
    saveState();
    const p=calcPayProjection(0), r2=v=>Math.round((+v||0)*100)/100;
    return {fortnight:fmtDate(p.fn?p.fn.start:getFortnightDates(0).start),baseGross:r2(p.baseGross),blpGross:r2(p.blpGross),satGross:r2(p.satGross),sunGross:r2(p.sunGross),
      phGross:r2(p.phGross),alWkndGross:r2(p.alWkndGross),claimsGross:r2(p.claimsGross),claimsPendingN:p.claimsPendingN,totalGross:r2(p.totalGross),
      totalPreTax:r2(p.totalPreTax),totalTax:r2(p.totalTax),netPay:r2(p.netPay),sgSuper:r2(p.sgSuper),excessHrs:r2(p.excessHrs)};
  })()`,
  payBeforeNineDay:`(function(){
    S.days={}; S.claims=[]; S.customDeductions=[]; S.plannedLeave=[]; saveState();
    const p=calcPayProjection(-1), r2=v=>Math.round((+v||0)*100)/100, rt=payRatesFor(getFortnightDates(-1).start);
    return {cph:rt.cph,guar:rt.guar,baseGross:r2(p.baseGross),totalGross:r2(p.totalGross),netPay:r2(p.netPay)};
  })()`,
  cycle:`(function(){
    S.days={'2026-12-02':{type:'normal',start:'09:00',end:'17:00',alt:{kind:'deferred',orig:'06:00',credit:2.5}}};
    S.claims=[]; saveState();
    const c0=cycleHours(cycleStartFor(parseDate('2026-12-02')));
    S.claims=[{id:'a',type:'deferred',date:'2026-12-02',submitted:true,subDate:'2026-12-02'}];
    const c1=cycleHours(cycleStartFor(parseDate('2026-12-02'))), r2=v=>Math.round((+v||0)*100)/100;
    return {target:c0.target,beforeSubmit:{alt:r2(c0.alt),pending:r2(c0.altPending),total:r2(c0.total)},afterSubmit:{alt:r2(c1.alt),total:r2(c1.total)}};
  })()`,
  cbo:`(function(){
    const R={}; for(let l=1;l<=10;l++) R[l]=['06:00|X','06:00|X','06:00|X','06:00|X','06:00|X','06:00|X','06:00|X']; ROSTER=R;
    const days=['2026-12-01','2026-12-04','2026-12-07','2026-12-11','2026-12-14'];
    const run=function(setup){ S.days={}; S.plannedLeave=[]; setup(); const o=cboOutlook(parseDate('2026-11-23'),28); return days.map(d=>o.n[d]||0).join(',')+' due:'+Object.keys(o.due).join(','); };
    return {
      noLeave:run(()=>{}),
      sickPlanned:run(()=>{ S.plannedLeave=[{id:'s',type:'sl',start:'2026-12-01',end:'2026-12-03'}]; }),
      carersPlanned:run(()=>{ S.plannedLeave=[{id:'f',type:'family',start:'2026-12-01',end:'2026-12-03'}]; }),
      annualLeave:run(()=>{ S.plannedLeave=[{id:'a',type:'al',start:'2026-12-02',end:'2026-12-02'}]; }),
      sickEditShift:run(()=>{ S.days['2026-12-02']={type:'sick'}; })
    };
  })()`,
  leave:`(function(){
    return {dayBefore:leaveDayHrs('2026-11-27'),dayAfter:leaveDayHrs('2026-12-01'),across:leaveHoursBetween('2026-11-23','2026-12-04')};
  })()`,
  claims:`(function(){
    const R={}; for(let l=1;l<=10;l++) R[l]=['06:00|X','06:00|X','06:00|X','06:00|X','BLP','06:00|X','06:00|X']; ROSTER=R; S.days={}; S.swaps=[];
    return {meal:['2025-02-28','2025-03-01','2026-03-01','2027-03-01'].map(mealAllowanceFor),
      dayMult:{wed:claimDayMult('2026-12-02'),blpFri:claimDayMult('2026-12-04'),sat:claimDayMult('2026-12-05'),sun:claimDayMult('2026-12-06')},
      broughtForward:['10:00','09:20','09:19','08:20'].map(n=>Math.round(altCredit('brought','10:20',n)*100)/100),
      deferred:['11:20','12:20','14:20'].map(n=>Math.round(altCredit('deferred','10:20',n)*100)/100)};
  })()`,
  rules:`(function(){
    const R={}; for(let l=1;l<=10;l++) R[l]=['06:00|X','06:00|X','06:00|X','06:00|X','06:00|X','BLP','BLP']; ROSTER=R; S.swaps=[]; S.plannedLeave=[];
    S.days={'2026-12-01':{type:'normal',start:'14:00',end:'22:30'}}; saveState();
    return {shortGap:dayRuleIssues('2026-12-02').map(x=>x.c).sort().join(',')||'none', normalDay:dayRuleIssues('2026-12-03').map(x=>x.c).sort().join(',')||'none'};
  })()`
};

// The app's files: what the page loads must exist and carry ?v=APP_VERSION (so a browser can't mix
// releases), and a release must copy every file from test/ (manifest.json stays different)
function checkFiles(){
  const errs=[], dir=path.dirname(path.join(ROOT,PAGE)), html=fs.readFileSync(path.join(ROOT,PAGE),'utf8');
  const ver=(html.match(/const APP_VERSION='([^']+)'/)||[])[1];
  const local=[...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(m=>m[1]).filter(u=>!/^(https?:)?\/\//.test(u));
  for(const u of local){
    const [f,q]=u.split('?');
    if(f.startsWith('/')) errs.push(u+' starts with / (breaks the GitHub address under /-Roster/)');
    if(!fs.existsSync(path.join(dir,f))) errs.push(u+' is missing');
    if(q!=='v='+ver) errs.push(u+' should end ?v='+ver);
  }
  const sw=fs.readFileSync(path.join(dir,'sw.js'),'utf8'), core=((sw.match(/const CORE=\[([^\]]*)\]/)||[])[1]||'');
  for(const u of local) if(core.indexOf("'./"+u.split('?')[0]+"'")<0) errs.push(u.split('?')[0]+' is not in sw.js CORE (needed offline)');
  if(path.resolve(dir)===ROOT){
    const T=path.join(ROOT,'test'), walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)).map(x=>e.name+'/'+x):[e.name]);
    for(const f of walk(T)){ if(f==='manifest.json') continue;
      const live=path.join(ROOT,f);
      if(!fs.existsSync(live)) errs.push(f+' is in test/ but not copied to the live app');
      else if(!fs.readFileSync(live).equals(fs.readFileSync(path.join(T,f)))) errs.push(f+' differs from test/'+f); }
  }
  return errs;
}

// No signal: load once with the service worker on, then reload offline; the app must open and be styled
async function checkOffline(b,port){
  const ctx=await b.newContext({timezoneId:'Australia/Brisbane'}), errs=[];
  await ctx.route(/gstatic|firebase|cdnjs|jsdelivr|supabase|ko-fi|ntfy/,r=>r.abort());
  const p=await ctx.newPage(); p.on('pageerror',e=>errs.push(e.message));
  await p.goto('http://127.0.0.1:'+port+'/'+PAGE);
  await p.evaluate(()=>navigator.serviceWorker.ready); await p.reload(); await p.waitForTimeout(900);
  await ctx.setOffline(true); await p.reload(); await p.waitForTimeout(900);
  const ok=await p.evaluate(()=>!!document.querySelector('nav')&&document.styleSheets.length>0&&getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()!=='');
  await ctx.close();
  return ok?errs:errs.concat(['the app did not open styled with no signal']);
}

(async()=>{
  const fileErrs=UPDATE?[]:checkFiles();
  const srv=await serve(), port=srv.address().port;
  const b=await chromium.launch();
  const ctx=await b.newContext({serviceWorkers:'block',timezoneId:'Australia/Brisbane'});
  await ctx.addInitScript(()=>{ const R=Date,F=new R('2026-12-09T09:00:00+10:00').getTime(),st=R.now();
    class D extends R{ constructor(...a){ if(a.length) super(...a); else super(F+(R.now()-st)); } static now(){ return F+(R.now()-st); } } window.Date=D; });
  await ctx.route(/gstatic|firebase|cdnjs|jsdelivr|supabase|ko-fi|ntfy/,r=>r.abort());
  const p=await ctx.newPage(), pageErrors=[];
  p.on('pageerror',e=>pageErrors.push(e.message));
  await p.goto('http://127.0.0.1:'+port+'/'+PAGE); await p.waitForTimeout(900);
  await p.evaluate(()=>{ localStorage.setItem('a2hs_seen','1'); localStorage.setItem('app_version_seen',APP_VERSION); });
  await p.evaluate(SCENARIOS.setup); await p.reload(); await p.waitForTimeout(900);
  const got={};
  for(const k of Object.keys(SCENARIOS)){ if(k==='setup') continue; await p.evaluate(SCENARIOS.setup); got[k]=await p.evaluate(SCENARIOS[k]); }
  const offlineErrs=UPDATE?[]:await checkOffline(b,port);
  await b.close(); srv.close();

  if(UPDATE){ fs.writeFileSync(EXPECTED,JSON.stringify(got,null,2)+'\n'); console.log('Saved the current answers to checks/expected.json'); process.exit(pageErrors.length?1:0); }
  const want=JSON.parse(fs.readFileSync(EXPECTED,'utf8'));
  let fails=0;
  const cmp=(a,b,where)=>{
    if(a&&typeof a==='object'){ for(const k of new Set([...Object.keys(a),...Object.keys(b||{})])) cmp(a[k],(b||{})[k],where+'.'+k); return; }
    if(JSON.stringify(a)!==JSON.stringify(b)){ fails++; console.log('✗ '+where+': expected '+JSON.stringify(a)+', got '+JSON.stringify(b)); }
  };
  for(const k of Object.keys(want)) cmp(want[k],got[k],k);
  for(const e of fileErrs){ fails++; console.log('✗ files: '+e); }
  for(const e of offlineErrs){ fails++; console.log('✗ no signal: '+e); }
  if(pageErrors.length){ fails++; console.log('✗ page errors: '+pageErrors.join(' | ')); }
  console.log(fails?('\n'+fails+' check(s) FAILED for '+PAGE):('✓ All release checks passed for '+PAGE+' ('+Object.keys(want).length+' groups)'));
  process.exit(fails?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
