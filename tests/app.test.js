// Everyday parts of the app: Pay History, Guaranteed Hours, recording a swap, the What's new card,
// the Admin button and signing out, and the Settings layout.
'use strict';
const {suite,check,session,wait,waitFor}=require('./lib');

const fmtMoney=function(n){ return '$'+n.toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2}); };
module.exports=async function(){
  suite('Pay: Pay History and Guaranteed Hours');
  let s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    await p.evaluate(function(){ showScreen('pay'); }); await wait(300);
    await p.evaluate(function(){ document.getElementById('actual-pay-input').value='3100'; saveActualPay(); }); await wait(300);
    await p.reload(); await wait(1000);
    await p.evaluate(function(){ showScreen('stats'); }); await wait(400);
    const list=await p.evaluate(function(){ return document.getElementById('pay-history-list').innerText; });
    check('Pay History still shows after the app is reopened',/Actual: \$3,100\.00/.test(list),list.slice(0,200));
    await p.evaluate(function(){ document.querySelector('#pay-history-list > div > div').click(); }); await wait(200);
    const det=await p.evaluate(function(){ return document.getElementById('pay-history-list').innerText; });
    check('tapping a pay opens its breakdown with the right hours',/Ordinary Time \(76h\)/.test(det)&&/ATO 20\d\d/.test(det),det.slice(0,300));
    await p.evaluate(function(){ showScreen('settings'); loadSettingsUI(); });
    check('Guaranteed Hours is filled with 76',(await p.evaluate(function(){ return document.getElementById('set-guar').value; }))==='76');
    await p.evaluate(function(){ document.getElementById('set-guar').value='72'; savePaySettings(); });
    await p.reload(); await wait(1000);
    await p.evaluate(function(){ showScreen('settings'); loadSettingsUI(); });
    check('a changed Guaranteed Hours stays after reopening',(await p.evaluate(function(){ return document.getElementById('set-guar').value; }))==='72');
    check('the pay estimate uses it',(await p.evaluate(function(){ return calcPayProjection(0).baseGross.toFixed(2); }))===(72*70.0042).toFixed(2));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Swaps: recording a swap');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    await p.evaluate(function(){ showScreen('swaps'); setSwapForm('rec'); document.getElementById('sw-wc').value=fmtDate(addDays(getMonday(today()),14));
      document.getElementById('sw-received').value='5'; document.getElementById('sw-driver').value='Beau'; saveSwapInline(); });
    await wait(400);
    check('the swap is saved',(await p.evaluate(function(){ return S.swaps.length===1&&S.swaps[0].driver==='Beau'&&S.swaps[0].linkReceived===5; })));
    await p.evaluate(function(){ showScreen('dash'); });
    check('the Dashboard shows its swap email',/Swap Emails/i.test(await p.evaluate(function(){ return document.getElementById('dash-swap-emails').innerText; })));
    await p.evaluate(function(){ showScreen('swaps'); toggleBlpSwapSection(); });
    check('the BLP swap section opens',await p.evaluate(function(){ return document.getElementById('swap-card-blp').style.display!=='none'; }));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Dashboard: What\'s new card and the one-line notice');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    await p.evaluate(function(){ localStorage.setItem('app_version_seen','2000-01-01'); }); await p.reload(); await wait(1000);
    check('What\'s new shows after an update',await p.evaluate(function(){ return !!document.querySelector('#whats-new .whats-new'); }));
    await p.reload(); await wait(1000);
    check('…and is still there after a refresh',await p.evaluate(function(){ return !!document.querySelector('#whats-new .whats-new'); }));
    await p.evaluate(function(){ dismissWhatsNew(); }); await p.reload(); await wait(1000);
    check('…and stays gone once dismissed',await p.evaluate(function(){ return !document.querySelector('#whats-new .whats-new'); }));
    check('guide notice is one line with Read more',await p.evaluate(function(){ const g=document.querySelector('.guide-notice'); return !!g&&g.getBoundingClientRect().height<50&&/Read more/.test(g.innerText); }));
    const order=await p.evaluate(function(){ showScreen('settings'); return [...document.querySelectorAll('#screen-settings .settings-section > .settings-section-title')].filter(function(t){ return t.offsetParent; }).map(function(t){ return t.childNodes[0].textContent.trim(); }); });
    check('Settings starts with Notifications, Family Sync, My Roster Link, Pay Settings',order.slice(0,4).join('|')==='🔔 Notifications|Family Sync|My Roster Link|Pay Settings',order);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Calendar: Add to Calendar');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    await p.evaluate(function(){ let d2=null; for(let i=1;i<7&&!d2;i++){ const ds=fmtDate(addDays(today(),i)); if(/\|/.test(String(rosterRawFor(ds)||''))) d2=ds; } S.days[d2]=Object.assign({},S.days[d2],{start:'07:15',end:'15:45'});
      S.plannedLeave=[{type:'al',start:fmtDate(addDays(today(),10)),end:fmtDate(addDays(today(),10))}];
      S.appointments=[{id:'a1',title:'Dentist, 2nd floor; level 3',date:fmtDate(addDays(today(),3)),time:'11:30'}]; saveState(); });
    const r=await p.evaluate(function(){ return buildCalendarIcs({weeks:4,leave:true,events:true,alert:60,name:'Kim'}); });
    const t=r.text;
    check('the file has shifts, leave and events',r.shifts>10&&r.leave>=1&&r.events===1,{shifts:r.shifts,leave:r.leave,events:r.events});
    check('it is a valid calendar file (start/end, lines ≤75, Windows line ends)',/^BEGIN:VCALENDAR\r\n/.test(t)&&/END:VCALENDAR\r\n$/.test(t)&&t.split('\r\n').every(function(l){ return l.length<=75; }),t.slice(0,80));
    check('an edited shift reads "Kim 0715-1545"',/SUMMARY:Kim 0715-1545\r\n/.test(t));
    check('no job numbers in the shifts',!/SUMMARY:[^\r]*PB0/.test(t));
    check('without a name it is just the times',/SUMMARY:0715-1545\r\n/.test(await p.evaluate(function(){ return buildCalendarIcs({weeks:1,leave:true,events:false,alert:0,name:''}).text; })));
    check('commas and semicolons in titles are escaped',/SUMMARY:📅 Dentist\\, 2nd floor\\; level 3/.test(t));
    check('leave is an all-day item',/DTSTART;VALUE=DATE:\d{8}\r\nDTEND;VALUE=DATE:\d{8}\r\nSUMMARY:Kim Annual leave/.test(t));
    check('BLP/SLP days are all-day items',/DTEND;VALUE=DATE:\d{8}\r\nSUMMARY:Kim (BLP|SLP)\r\n/.test(t));
    check('one item per day, so a new file replaces that day (shift, leave or BLP)',(function(){ const u=t.match(/UID:sr-day-[\d-]+/g)||[]; return u.length===r.shifts+r.leave&&new Set(u).size===u.length; })());
    check('each item has a SEQUENCE so a newer file wins',(t.match(/SEQUENCE:\d+/g)||[]).length===r.shifts+r.leave+r.events);
    check('shifts have no extra notes',!/DESCRIPTION:(Finish|From Shift Roster)/.test(t));
    check('the alert is set on each shift',(t.match(/TRIGGER:-PT60M/g)||[]).length===r.shifts);
    check('times are Brisbane time',/DTSTART;TZID=Australia\/Brisbane:\d{8}T\d{6}/.test(t)&&/TZOFFSETTO:\+1000/.test(t));
    await p.evaluate(function(){ showScreen('cal'); openCalExport(); });
    const cx=await p.evaluate(function(){
      let blp=null, sp=null;
      for(let i=1;i<14;i++){ const ds=fmtDate(addDays(today(),i)); const raw=String(rosterRawFor(ds)||''); if(!blp&&raw==='BLP') blp=ds; else if(!sp&&/\|/.test(raw)&&!S.days[ds]) sp=ds; }
      S.days[blp]={type:'blp_worked',start:'06:00',end:'14:00'};
      const d=parseDate(sp); ROSTER[getLinkForWeek(getMonday(d))][dayIdx(d)]='AM1'; saveState();
      const t=buildCalendarIcs({weeks:2,leave:true,events:false,alert:0,name:'Kim'}).text;
      const one=function(ds){ const m=new RegExp('UID:sr-day-'+ds+'[\\s\\S]*?SUMMARY:([^\\r]*)').exec(t); return m?m[1]:''; };
      return {blp:one(blp),am:one(sp)};
    });
    check('a BLP you work shows "Kim BLP 0600-1400"',cx.blp==='Kim BLP 0600-1400',cx);
    check('a spare day with no times shows "Kim AM1"',cx.am==='Kim AM1',cx);
    const oc=await p.evaluate(function(){
      localStorage.removeItem('calx_last'); openCalExport();
      const out={rowBefore:getComputedStyle(document.getElementById('calx-changes-row')).display};
      document.getElementById('calx-weeks').value='2'; document.getElementById('calx-name').value='Kim'; makeCalExport();
      out.saved=!!calxLast(); openCalExport(); out.rowAfter=getComputedStyle(document.getElementById('calx-changes-row')).display; closeCalExport();
      const base={weeks:2,leave:true,events:true,alert:0,name:'Kim',onlyChanges:true};
      out.same=buildCalendarIcs(Object.assign({last:calxLast()},base));
      let wk=null; for(let i=1;i<14;i++){ const ds=fmtDate(addDays(today(),i)); if(/\|/.test(String(rosterRawFor(ds)||''))&&!S.days[ds]){ wk=ds; break; } }
      S.days[wk]={type:'normal',start:'09:00',end:'17:00'}; S.appointments=(S.appointments||[]).filter(function(a){ return a.id!=='a1'; }); saveState();
      const r=buildCalendarIcs(Object.assign({last:calxLast()},base));
      out.changed={shifts:r.shifts,leave:r.leave,events:r.events,del:r.del.map(function(o){ return o.d+' '+o.l; }),has:/SUMMARY:Kim 0900-1700/.test(r.text),unchanged:r.unchanged,wk:wk};
      out.noLeave=buildCalendarIcs(Object.assign({last:calxLast()},base,{leave:false})).del.length;
      openCalExport(); return out; });
    check('"Only what\'s changed" shows only after a first file is made',oc.rowBefore==='none'&&oc.saved&&oc.rowAfter==='flex',oc);
    check('nothing changed: an empty file and nothing to delete',oc.same.shifts+oc.same.leave+oc.same.events===0&&oc.same.del.length===0,oc.same.del);
    check('a changed shift is the only shift in the new file',oc.changed.shifts===1&&oc.changed.has&&oc.changed.unchanged>5,oc.changed);
    check('the old entry for the changed day and the removed event are listed to delete',oc.changed.del.length===2&&oc.changed.del.some(function(x){ return x.indexOf(oc.changed.wk)===0; })&&oc.changed.del.some(function(x){ return /Dentist/.test(x); }),oc.changed.del);
    check('leaving out leave this time doesn\'t ask to delete the leave already there',oc.noLeave===2,oc.noLeave);
    check('the button opens the choices',await p.evaluate(function(){ return getComputedStyle(document.getElementById('calx-modal')).display!=='none'; }));
    check('the window says to make a new file after every change and delete the old shifts first',await p.evaluate(function(){ const t=document.getElementById('calx-modal').innerText; return /does not update by itself/.test(t)&&/Delete the old shifts first/.test(t)&&!/won.t double up/.test(t)&&/Add to Calendar/.test(t); }));
    check('the name box shows an example',/Shows as: .*0600-1400/.test(await p.evaluate(function(){ document.getElementById('calx-name').value='Kim'; calxExample(); return document.getElementById('calx-eg').textContent; })));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Claims: Deferred shows how it is paid; Edit Shift: Guard or Driver worked with');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    const r=await p.evaluate(function(){
      let wk=null, blp=null;
      for(let i=1;i<21;i++){ const ds=fmtDate(addDays(today(),i)); if(!blp&&dayIsLeisureRoster(ds)) blp=ds; else if(!wk&&!dayIsLeisureRoster(ds)&&/\|/.test(String(rosterRawFor(ds)||''))) wk=ds; }
      S.days[wk]={type:'normal',start:'08:00',end:'16:00',alt:{kind:'deferred',orig:'06:00',credit:2}};
      S.days[blp]={type:'blp_worked',start:'08:00',end:'16:00',alt:{kind:'deferred',orig:'06:00',credit:2}}; saveState();
      const look=function(ds){ openClaimModal_real(); document.getElementById('cm-type').value='deferred'; document.getElementById('cm-date').value=ds; onClaimTypeChange();
        const o={amountShown:document.getElementById('cm-amount-wrap').style.display!=='none',note:document.getElementById('cm-alt-pay').innerText}; closeClaimModal(); return o; };
      const meal=(function(){ openClaimModal_real(); document.getElementById('cm-type').value='meal'; onClaimTypeChange(); const v=document.getElementById('cm-amount-wrap').style.display!=='none'; closeClaimModal(); return v; })();
      return {wk:look(wk),blp:look(blp),meal:meal};
    });
    check('a Deferred claim has no $ box',!r.wk.amountShown&&!r.blp.amountShown,r);
    check('on a normal day it says the hours go to cycle time',/2h.*credited to your cycle time/.test(r.wk.note),r.wk.note);
    check('on a BLP it shows the BLP rate (175%) and a $ amount',/BLP rate \(175%\).*\$\d+\.\d\d/.test(r.blp.note),r.blp.note);
    check('other claims (e.g. meal) still have the $ box',r.meal);
    const bf=await p.evaluate(function(){
      const fn0=fnStartFor(fmtDate(today())); let blp=null;
      for(let i=1;i<=14;i++){ const ds=fmtDate(addDays(fn0,-i)); if(dayIsLeisureRoster(ds)){ blp=ds; break; } }
      recordBroughtFwdOntoLeis(fmtDate(addDays(parseDate(blp),1)),'20:00','04:00','04:00',2,0,null,0);
      const cl=S.claims.find(function(x){ return x.date===blp&&x.type==='brought'; });
      const before={now:calcPayProjection(0).altLeisHrs,prev:calcPayProjection(-1).altLeisHrs};
      cl.submitted=true; cl.subDate=fmtDate(today()); cl.payFn=claimPayFor(fmtDate(today())).fn; delete cl.planSub; saveState();
      return {before:before,now:calcPayProjection(0).altLeisHrs,prev:calcPayProjection(-1).altLeisHrs};
    });
    check('brought forward onto a BLP isn\'t paid until its claim is submitted',bf.before.now===0&&bf.before.prev===0,bf);
    check('…and is paid in the fortnight the claim is submitted for (not the one the BLP was in)',bf.now===2&&bf.prev===0,bf);
    const c=await p.evaluate(function(){
      setMyRole('driver'); const ds=fmtDate(addDays(today(),1)), out={};
      openShiftModal(ds); out.def=document.getElementById('sm-crew-label').textContent;
      setCrewPick('driver'); document.getElementById('sm-guards').value='Smith J'; out.picked=document.getElementById('sm-crew-label').textContent; saveShift();
      out.saved=S.days[ds].crew; renderDayPanel(ds); out.panel=(document.getElementById('day-panel')||document.body).innerText;
      openShiftModal(ds); out.reopen=document.getElementById('sm-crew-label').textContent; closeShiftModal();
      return out; });
    check('a driver gets "Guard(s) Worked With" by default',c.def==='Guard(s) Worked With',c);
    check('it can be switched to "Driver(s) Worked With" for that shift, and is remembered',c.picked==='Driver(s) Worked With'&&c.saved==='driver'&&c.reopen==='Driver(s) Worked With',c);
    check('the day shows "Driver" over the name',/DRIVER\s*Smith J/i.test(c.panel),c.panel.slice(0,300));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Events: several days and repeating');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    const r=await p.evaluate(function(){
      // kids every second weekend: Fri to Sun, every 2 weeks, starting the next Friday
      let fri=addDays(today(),1); while(fri.getDay()!==5) fri=addDays(fri,1);
      const F=fmtDate(fri), Sun=fmtDate(addDays(fri,2));
      openApptModal(F); document.getElementById('appt-title').value='Kids'; document.getElementById('appt-end').value=Sun;
      document.getElementById('appt-every').value='w2'; apptRepeatUI(); saveAppt();
      const a=S.appointments.find(function(x){ return x.title==='Kids'; }), on=function(n){ return apptOn(a,fmtDate(addDays(fri,n))); };
      const out={saved:{end:a.end,every:a.every},days:[on(-1),on(0),on(1),on(2),on(3),on(7),on(14),on(15),on(16),on(17),on(28)]};
      // a 14-day block every 4 weeks (one fortnight on, one off)
      const b={id:'b',title:'Fortnight',date:F,end:fmtDate(addDays(fri,13)),every:4}; out.block=[apptOn(b,F),apptOn(b,fmtDate(addDays(fri,13))),apptOn(b,fmtDate(addDays(fri,14))),apptOn(b,fmtDate(addDays(fri,27))),apptOn(b,fmtDate(addDays(fri,28)))];
      const u={id:'u',title:'Stop',date:F,every:1,until:fmtDate(addDays(fri,7))}; out.until=[apptOn(u,F),apptOn(u,fmtDate(addDays(fri,7))),apptOn(u,fmtDate(addDays(fri,14)))];
      out.bad=(function(){ openApptModal(F); document.getElementById('appt-title').value='Too long'; document.getElementById('appt-end').value=fmtDate(addDays(fri,10)); document.getElementById('appt-every').value='w1'; saveAppt(); return !S.appointments.some(function(x){ return x.title==='Too long'; }); })(); closeApptModal();
      const ics=buildCalendarIcs({weeks:8,leave:false,events:true,alert:0,name:''}).text;
      out.ics=(ics.match(/SUMMARY:📅 Kids/g)||[]).length; out.icsSpan=new RegExp('DTSTART;VALUE=DATE:'+F.replace(/-/g,'')+'\\r\\nDTEND;VALUE=DATE:'+fmtDate(addDays(fri,3)).replace(/-/g,'')).test(ics);
      renderDayPanel(fmtDate(addDays(fri,15))); out.panel=(document.getElementById('day-panel')||document.body).innerText;
      a.rem={days:[1],hour:false,extra:null,at:'08:00',who:'me',by:'owner'}; localStorage.setItem('push_prefs',JSON.stringify({eventrem:true}));
      localStorage.setItem('push_on','1'); localStorage.setItem('push_sub','{"endpoint":"https://x.invalid/","keys":{}}');
      out.rems=buildReminders().filter(function(x){ return /Kids tomorrow/.test(x.title); }).map(function(x){ return x.url.slice(-10); });
      localStorage.removeItem('push_on'); localStorage.removeItem('push_sub'); localStorage.removeItem('push_prefs');
      return out; });
    check('an event can last several days and repeat every 2 weeks',r.saved.end&&r.saved.every===2,r.saved);
    check('it shows on each of its days, every second weekend, and not in between',JSON.stringify(r.days)==='[false,true,true,true,false,false,true,true,true,false,true]',r.days);
    check('a 14-day block every 4 weeks covers one fortnight on, one off',JSON.stringify(r.block)==='[true,true,false,false,true]',r.block);
    check('"Stop repeating after" stops it',JSON.stringify(r.until)==='[true,true,false]',r.until);
    check('an event longer than its repeat is refused',r.bad);
    check('a reminder comes before each weekend (next 60 days)',r.rems.length>=4&&new Set(r.rems).size===r.rems.length,r.rems);
    check('Add to Calendar has each weekend as one all-day item (Fri–Sun)',r.ics===4&&r.icsSpan,{n:r.ics,span:r.icsSpan});
    check('the day panel shows it with "3 days (Fri–Sun), every 2 weeks"',/Kids/.test(r.panel)&&/3 days \(Fri–Sun\), every 2 weeks/.test(r.panel),r.panel.slice(0,300));
    const m=await p.evaluate(function(){
      const out={};
      const mk=function(date,choice,cust){ openApptModal(date); document.getElementById('appt-title').value='T'+date+choice; document.getElementById('appt-end').value='';
        apptRepeatOptions(); document.getElementById('appt-every').value=choice; apptRepeatUI();
        if(cust){ document.getElementById('appt-cust-n').value=cust[0]; document.getElementById('appt-cust-u').value=cust[1]; }
        out.opts=out.opts||{}; out.opts[date]=[...document.getElementById('appt-every').options].map(function(o){ return o.textContent; });
        saveAppt(); return S.appointments.find(function(x){ return x.title==='T'+date+choice; }); };
      const starts=function(a,from,to){ return apptStarts(a,from,to); };
      const f=mk('2027-01-01','mwk'); out.firstFri=starts(f,'2027-01-01','2027-05-31'); out.firstFriText=apptRepeatText(f);
      const l=mk('2027-01-29','mlast'); out.lastFri=starts(l,'2027-01-01','2027-04-30');
      const d31=mk('2027-01-31','mday'); out.d31=starts(d31,'2027-01-01','2027-04-30');
      const y=mk('2027-02-14','year'); out.year=starts(y,'2027-01-01','2029-12-31'); out.yearText=apptRepeatText(y);
      const c10=mk('2027-01-04','custom',['10','day']); out.c10=starts(c10,'2027-01-01','2027-02-05'); out.c10Text=apptRepeatText(c10);
      const c3=mk('2027-01-15','custom',['3','month']); out.c3=starts(c3,'2027-01-01','2027-12-31');
      const c6=mk('2027-01-05','custom',['6','week']); out.c6=[c6.every,apptRepeatText(c6)];
      openApptModal(f.date,f.id); out.reopen=document.getElementById('appt-every').value; closeApptModal();
      out.on=[apptOn(f,'2027-02-05'),apptOn(f,'2027-02-12')];
      return out; });
    check('the Repeats list offers the first Friday, the 1st, every year and Custom (from the date)',m.opts['2027-01-01'].indexOf('Monthly on the first Friday')>-1&&m.opts['2027-01-01'].indexOf('Monthly on the 1st')>-1&&m.opts['2027-01-01'].indexOf('Every year on 1 Jan')>-1&&m.opts['2027-01-01'].indexOf('Custom…')>-1,m.opts['2027-01-01']);
    check('first Friday of every month: 1/1, 5/2, 5/3, 2/4, 7/5',JSON.stringify(m.firstFri)==='["2027-01-01","2027-02-05","2027-03-05","2027-04-02","2027-05-07"]'&&m.firstFriText==='the first Friday of every month',m);
    check('…on the calendar it\'s on the first Friday only',m.on[0]&&!m.on[1],m.on);
    check('last Friday of every month',JSON.stringify(m.lastFri)==='["2027-01-29","2027-02-26","2027-03-26","2027-04-30"]',m.lastFri);
    check('the 31st every month uses the last day in shorter months',JSON.stringify(m.d31)==='["2027-01-31","2027-02-28","2027-03-31","2027-04-30"]',m.d31);
    check('every year on 14 Feb',JSON.stringify(m.year)==='["2027-02-14","2028-02-14","2029-02-14"]'&&m.yearText==='every year on 14 Feb',m);
    check('custom: every 10 days',JSON.stringify(m.c10)==='["2027-01-04","2027-01-14","2027-01-24","2027-02-03"]'&&m.c10Text==='every 10 days',m);
    check('custom: every 3 months',JSON.stringify(m.c3)==='["2027-01-15","2027-04-15","2027-07-15","2027-10-15"]',m.c3);
    check('custom: every 6 weeks',m.c6[0]===6&&m.c6[1]==='every 6 weeks',m.c6);
    check('editing a monthly event opens on its choice',m.reopen==='mwk',m.reopen);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Roster import: a home-made 4-week table (Week 1–4, MON…SUN)');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    const items=JSON.parse(require('fs').readFileSync(require('path').join(__dirname,'fixtures-4week-table.json'),'utf8'));
    const r=await p.evaluate(async function(items){
      // the PDF reader with this file's text and positions (taken from the real PDF)
      window.loadPdfJs=function(){ return Promise.resolve({getDocument:function(){ return {promise:Promise.resolve({numPages:1,getPage:function(){ return Promise.resolve({getTextContent:function(){ return Promise.resolve({items:items}); }}); }})}; }}); };
      const tp=await readTableRosterPDF(new ArrayBuffer(8)); return tp.roster; },items);
    check('all 4 weeks are read as links 1–4',Object.keys(r).join()==='1,2,3,4',Object.keys(r));
    const k=await p.evaluate(function(){ const ds=fmtDate(addDays(getMonday(today()),14)); const f=ruleRawFacts(ds,'EX'), o=ruleRawFacts(ds,'OFF'); return {ex:f.att,off:o.att||o.leisure,exHrs:(function(){ const d=parseDate(ds), l=getLinkForWeek(getMonday(d)); const R=rosterFor(d), keep=R[l][dayIdx(d)]; R[l][dayIdx(d)]='EX'; const h=masterRosterHours(ds); R[l][dayIdx(d)]=keep; return h; })()}; });
    check('EX counts as a working day, OFF as a day off (not leisure)',k.ex&&!k.off&&k.exHrs>0,k);
    check('each day lands in the right column (centred cells)',JSON.stringify(r[1])==='["BLP","BLP","OFF","OFF","PM3","PM3","PM3"]'&&JSON.stringify(r[2])==='["PM2","EX","OFF","AM2","AM2","BLP","BLP"]'&&JSON.stringify(r[4])==='["AM2","OFF","BLP","BLP","PM3","PM3","EX"]',r);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Pay: a pre-tax deduction as a percentage');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    const r=await p.evaluate(function(){
      S.customDeductions=[]; saveState();
      const before=calcPayProjection(0);
      openDedModal(null,'pre'); document.getElementById('ded-name').value='Salary sacrifice (super)';
      setDedKind('pct'); document.getElementById('ded-amount').value='5'; dedPctPreview(); window.__prev=document.getElementById('ded-pct-amt').textContent; saveDedModal();
      const d=S.customDeductions[0], after=calcPayProjection(0), ote=after.baseGross+after.satGross+after.sunGross+(after.alWkndGross||0)+after.phGross+after.phLabGross;
      openDedModal(d.id); const reopened={kind:document.getElementById('ded-kind-pct').classList.contains('btn-accent'),val:document.getElementById('ded-amount').value}; closeDedModal();
      setDedOf('gross'); 
      renderPayProjection(); const shown=document.getElementById('pay-projection-card').innerText;
      return {preview:window.__prev,saved:d,amt:after.deds[0].amount,ote:ote,taxBefore:before.taxableIncome,taxAfter:after.taxableIncome,reopened:reopened,shown:shown};
    });
    check('a deduction can be saved as a % (of ordinary time earnings)',r.saved.pct===5&&r.saved.pctOf==='ote',r.saved);
    check('its amount is that % of this fortnight\'s ordinary time earnings',Math.abs(r.amt-Math.round(r.ote*5)/100)<0.011,{amt:r.amt,ote:r.ote});
    check('it lowers the taxable income by that amount (pre-tax)',Math.abs((r.taxBefore-r.taxAfter)-r.amt)<0.011,r);
    check('while typing the %, the pop-up shows the $ it comes to this fortnight',r.preview.indexOf(fmtMoney(r.amt))>-1&&/this fortnight/.test(r.preview),{preview:r.preview,amt:r.amt});
    check('editing it opens on % with 5 filled in',r.reopened.kind&&r.reopened.val==='5',r.reopened);
    check('the pay breakdown says "5% of ordinary time earnings" with a TRIAL badge',/5% of ordinary time earnings TRIAL/.test(r.shown),r.shown.slice(0,0));
    const q=await p.evaluate(function(){
      const out={};
      [['5','post'],['5','pre'],['7','pre']].forEach(function(x){ openDedModal(null,'pre'); toggleQsuper(); document.getElementById('ded-qs-rate').value=x[0]; applyQsuper(x[1]);
        out[x[0]+x[1]]={name:document.getElementById('ded-name').value,val:document.getElementById('ded-amount').value,type:dedType,kind:dedKind,of:dedOf}; closeDedModal(); });
      return out; });
    check('QSuper shortcut: 5% after tax fills "QSuper (member)" 5% of OTE, after tax',q['5post'].name==='QSuper (member)'&&q['5post'].val==='5'&&q['5post'].type==='post'&&q['5post'].kind==='pct'&&q['5post'].of==='ote',q['5post']);
    check('…5% salary sacrificed becomes QSuper\'s 5.88% before tax',q['5pre'].val==='5.88'&&q['5pre'].type==='pre',q['5pre']);
    check('…and a higher rate works too (7% → 8.24% before tax)',q['7pre'].val==='8.24',q['7pre']);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Swaps: Copy email in the swap\'s own card');
  s=await session();
  try{
    const p=await s.phone('Kim',{firebase:false});
    const r=await p.evaluate(function(){
      const mon=addDays(getMonday(today()),14), wc=fmtDate(mon), out={};
      S.myName='Kim'; const link=getLinkForWeek(mon);
      S.swaps.push({id:'swx',scope:'week',wc:wc,linkGiven:String(link),linkReceived:'34',driver:'Smith J'}); saveState();
      showScreen('swaps'); document.getElementById('sff-type').value='am'; renderSwaps(); setSFFYear(mon.getFullYear());  /* the swap can fall in next year's tab */
      const res=document.getElementById('sff-results'), btn=res.querySelector('[data-swapid="swx"]');
      out.inFinder=!!btn; out.card=btn?btn.closest('.swap-email-btns').parentNode.innerText:'';
      out.oldBox=!!document.getElementById('blp-email-due-section');
      const card=btn.closest('.swap-email-btns').parentNode, exp=card.lastElementChild;
      out.collapsed=getComputedStyle(exp).display==='none'; card.querySelector('.sw-exp-hint').click(); out.opened=getComputedStyle(exp).display!=='none';
      window.__lastEmail=''; if(btn) btn.click(); out.email=window.__lastEmail||'';
      const sent=[...res.querySelectorAll('[data-swapid="swx"]')].find(function(b){ return b.textContent==='Sent'; }); if(sent) sent.click();
      out.after=!!document.querySelector('#sff-results [data-swapid="swx"]'); return out; });
    check('the swapped week\'s card in the Shift Finder has Copy email and Sent',r.inFinder&&/Copy email/.test(r.card)&&/Sent/.test(r.card),r.card.slice(0,200));
    check('there\'s no separate email box any more',!r.oldBox);
    check('the swapped week starts folded up, and tapping shows the week',r.collapsed&&r.opened,r);
    check('Copy email makes the swap email in Kim\'s wording, with the week commencing',/^Hi Roster Team,\n\nCould I please request a link swap between myself and Smith J for the week commencing Monday \d\d\/\d\d\/\d\d\./.test(r.email)&&/– from link \d+ to link 34/.test(r.email)&&/Thanks for your help in advance\.\n\nKind Regards,\nKim$/.test(r.email),r.email);
    check('Sent takes the buttons away',!r.after);
    const pw=await p.evaluate(function(){
      const mon=addDays(getMonday(today()),21), wc=fmtDate(mon), R=rosterFor(mon); S.myName='Kim';
      R['278']=['PM1','SLP','PM1','14:02|PB278A','13:52|PB278B','BLP','BLP']; R['195']=['BLP','05:33|PB195A','AM2','05:11|PB195B','AM2','04:30|PB195C','SLP'];
      const mk=function(){ window.__lastEmail=''; generateSwapEmail({id:'p',scope:'monfri',wc:wc,linkGiven:'278',linkReceived:'195',driver:'Corina Rolston'}); return window.__lastEmail; };
      const a=mk(); R['195'][5]='PM2'; const b=mk(); return {a:a,b:b}; });
    check('Mon–Fri email: week commencing, "Monday to Friday swap only" and both weeks',/week commencing Monday \d\d\/\d\d\/\d\d\./.test(pw.a)&&/This will be a Monday to Friday swap only\./.test(pw.a)&&/Kim's week would be:\nBLP 05:33 AM2 05:11 AM2 \(BLP\) BLP/.test(pw.a)&&/Corina Rolston's week would be:\nPM1 SLP PM1 14:02 13:52 \(PM\) SLP/.test(pw.a),pw.a);
    check('…asks for a PM sign on on the Saturday when the rest would be under 12 hours',/And a PM sign on for Corina Rolston on the Saturday to make the swap work please/.test(pw.a),pw.a);
    check('…and doesn\'t when it isn\'t needed',!/PM sign on/.test(pw.b)&&/13:52 \(PM2\) SLP/.test(pw.b),pw.b);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Admin: button, screen and signing out');
  s=await session();
  try{
    const kim=await s.phone('Kim',{}), beau=await s.phone('Beau');
    await kim.evaluate(function(){ localStorage.setItem('admin_google','1'); autoShowAdmin(); }); await wait(400);
    const vis=function(p,sel){ return p.evaluate(function(sel){ const e=document.querySelector(sel); return !!e&&getComputedStyle(e).display!=='none'; },sel); };
    check('Kim sees 🛡 Admin instead of Help',await vis(kim,'.admin-pill')&&!(await vis(kim,'.help-pill')));
    const slow=await s.phone('Kim (Google slow to load)',{firebase:false});
    await slow.evaluate(function(){ localStorage.setItem('admin_google','1'); }); await slow.reload(); await wait(300);
    check('on opening, 🛡 Admin shows straight away (no waiting for Google sign-in)',await vis(slow,'.admin-pill')&&!(await vis(slow,'.help-pill')));
    check('others see Help, not Admin',await vis(beau,'.help-pill')&&!(await vis(beau,'.admin-pill')));
    await kim.evaluate(function(){ openAdminScreen(); });
    await waitFor(kim,function(){ const a=document.querySelector('.screen.active'); return a&&a.id==='screen-admin'&&/Messages/.test(document.getElementById('admin-content').innerText); });
    check('Admin opens on Messages',await kim.evaluate(function(){ return document.querySelector('.screen.active').id==='screen-admin'&&/Messages/.test(document.getElementById('admin-content').innerText); }));
    await kim.evaluate(function(){ window.confirm=function(){ return true; }; adminSignOut(); }); await wait(300);
    check('signing out hides the Admin button',!(await vis(kim,'.admin-pill'))&&await vis(kim,'.help-pill'));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }
};
