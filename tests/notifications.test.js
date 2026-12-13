// Notifications in the app: turning them on/off, the switches, what the app asks the sender to do
// (replies, Family Sync events and shift changes, timed reminders, event reminders), one-off test
// buttons, and tapping a notification. The sender itself is tested in sender.test.js.
'use strict';
const {suite,check,session,waitFor,waitUntil,fakePush,wait}=require('./lib');

module.exports=async function(){
  suite('Notifications: on/off, switches, reply alert');
  let s=await session();
  try{
    const beau=await s.phone('Beau'), kim=await s.phone('Kim');
    await beau.evaluate(function(){ openFeedback('idea'); document.getElementById('fb-text').value='Shift reminders?'; submitFeedback(); });
    await wait(500);
    const id=Object.keys(s.db.DB.errors)[0];
    await beau.evaluate(fakePush('BEAU'));
    await beau.evaluate(function(){ showScreen('settings'); renderPushSettings(); });
    check('Notifications section offers "Turn on"',/Turn on notifications/.test(await beau.evaluate(function(){ return document.getElementById('push-settings').innerText; })));
    await beau.evaluate(function(){ enablePush(); }); await wait(700);
    const txt=await beau.evaluate(function(){ return document.getElementById('push-settings').innerText; });
    check('after turning on: switches show',/Notifications are on/.test(txt)&&/Replies to my messages/.test(txt)&&/Event reminders/.test(txt),txt.slice(0,300));
    check('a test notification is sent automatically',s.api.some(function(a){ return a.kind==='test'; }));
    check('"Send a test" is one-off (hidden after the automatic test)',!/Send a test/.test(txt));
    check('the person\'s conversation gets the notification address',s.db.DB.errors[id].push&&s.db.DB.errors[id].push.endpoint.endsWith('/BEAU'));

    await kim.evaluate(function(){ localStorage.setItem('admin_google','1'); autoShowAdmin(); openAdminScreen(); }); await wait(400);
    await kim.evaluate(function(id){ adminOpenThread(id,''); },id); await wait(400);
    await kim.evaluate(function(){ document.getElementById('admin-reply').value='Coming soon!'; });
    await kim.evaluate(function(id){ adminReplyThread(id,'',false); },id); await wait(600);
    const rep=s.api.find(function(a){ return a.kind==='reply'; });
    check('Kim\'s reply asks the sender to notify them',rep&&rep.idToken==='TOKEN'&&/Kim replied/.test(rep.title)&&rep.sub.endpoint.endsWith('/BEAU')&&/\?msgs=/.test(rep.url),rep);

    await beau.evaluate(function(){ setPushPref('replies',false); }); await wait(300);
    check('replies switch off removes the address',!s.db.DB.errors[id].push);
    await beau.evaluate(function(){ setPushPref('replies',true); }); await wait(300);
    check('replies switch on puts it back',!!s.db.DB.errors[id].push);
    await beau.evaluate(function(){ disablePush(); }); await wait(300);
    check('turning off unsubscribes and removes the address',!s.db.DB.errors[id].push&&await beau.evaluate(function(){ return !!window.__unsub; }));
    const before=s.api.length;
    await kim.evaluate(function(id){ adminOpenThread(id,''); },id); await wait(300);
    await kim.evaluate(function(){ document.getElementById('admin-reply').value='Another'; });
    await kim.evaluate(function(id){ adminReplyThread(id,'',false); },id); await wait(500);
    check('no notification when the person turned them off',!s.api.slice(before).some(function(a){ return a.kind==='reply'; }));
    await beau.evaluate(function(id){ openFromNotificationUrl(location.origin+'/test/?msgs='+id); },id); await wait(400);
    check('tapping a reply notification opens the chat',await beau.evaluate(function(){ return getComputedStyle(document.getElementById('msgs-modal')).display!=='none'; }));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Notifications: Family Sync events and shift changes');
  s=await session();
  try{
    const kim=await s.phone('Kim'), cat=await s.phone('Cat');
    const PIN='BLUE-TRAIN-42', P='TEST-'+PIN;
    await kim.evaluate(fakePush('KIM')); await cat.evaluate(fakePush('CAT'));
    await kim.evaluate(function(pin){ setRole('owner'); document.getElementById('sync-pin').value=pin; enableSync(); enablePush(); },PIN);
    await cat.evaluate(function(pin){ setRole('partner'); document.getElementById('sync-pin').value=pin; enableSync(); enablePush(); },PIN);
    await wait(700);
    await cat.evaluate(function(){ saveSyncName('Cat'); }); await wait(300);
    const reg=(s.db.DB.roster&&s.db.DB.roster[P]&&s.db.DB.roster[P].push)||{};
    const regs=Object.values(reg);
    check('both phones are listed on the sync PIN with their role and name',regs.length===2&&regs.some(function(r){ return r.role==='owner'; })&&regs.some(function(r){ return r.role==='partner'&&r.name==='Cat'; }),regs);

    const kimId=await kim.evaluate(function(){ return getDeviceId(); }), catId=await cat.evaluate(function(){ return getDeviceId(); });
    delete s.db.DB.roster[P].push[kimId];
    await kim.evaluate(function(){ refreshPushSub(); }); await waitUntil(function(){ return !!s.db.DB.roster[P].push[kimId]; });
    check('a phone the sender dropped signs itself up again when the app opens',!!s.db.DB.roster[P].push[kimId]);
    await kim.evaluate(function(){ renderPushSettings(); });
    await waitFor(kim,function(){ const b=document.getElementById('push-sync-who'); return b&&/Cat/.test(b.innerText); });
    const who=await kim.evaluate(function(){ const b=document.getElementById('push-sync-who'); return b?b.innerText:''; });
    check('Settings lists the phones that get Family Sync notifications',/This phone/.test(who)&&/Cat \(Person 2\)/.test(who)&&!/isn.t signed up/.test(who),who);
    const catEntry=s.db.DB.roster[P].push[catId]; delete s.db.DB.roster[P].push[catId];
    await kim.evaluate(function(){ renderPushSettings(); });
    await waitFor(kim,function(){ const b=document.getElementById('push-sync-who'); return b&&/signed up/.test(b.innerText); });
    check('…and warns when the other phone isn\'t signed up',/isn.t signed up/.test(await kim.evaluate(function(){ return document.getElementById('push-sync-who').innerText; })));
    s.db.DB.roster[P].push[catId]=catEntry;

    s.api.length=0;
    await cat.evaluate(function(){ openApptModal(fmtDate(addDays(today(),5))); document.getElementById('appt-title').value='Dentist'; document.getElementById('appt-time').value='11:30'; saveAppt(); });
    await wait(400);
    const ev=s.api.find(function(a){ return a.kind==='event'; });
    check('adding an event asks the sender to tell the other phone',ev&&ev.who==='Cat'&&ev.title==='Dentist'&&ev.time==='11:30'&&ev.path===P&&/\?day=/.test(ev.url),ev);

    await cat.evaluate(function(){ setShiftAlert({on:true,days:2}); }); await wait(300);
    check('either person can turn on shift alerts (shared setting)',JSON.stringify(s.db.DB.roster[P].shiftAlert)==='{"on":true,"days":2}',s.db.DB.roster[P].shiftAlert);
    await kim.evaluate(function(){ syncShiftAlert={on:true,days:2}; checkShiftChanges(); });
    s.api.length=0;
    await kim.evaluate(function(){ const a=fmtDate(addDays(today(),1)), b=fmtDate(addDays(today(),5));
      S.days[a]=Object.assign({},S.days[a],{start:'07:15',end:'15:45'}); S.days[b]=Object.assign({},S.days[b],{start:'09:00',end:'17:00'}); saveState(); checkShiftChanges(); });
    await wait(300);
    const sh=s.api.find(function(a){ return a.kind==='shift'; });
    check('changing tomorrow\'s shift asks the sender to tell Person 2',sh&&sh.changes.length===1&&/^07:15–15:45( \(BLP\))?$/.test(sh.changes[0].now),sh);
    check('a shift worked on a BLP day reads clearly (no "BLP · BLP")',sh&&!/BLP · BLP/.test(sh.changes[0].now),sh&&sh.changes[0].now);
    s.api.length=0; await kim.evaluate(function(){ checkShiftChanges(); });
    check('no change, nothing sent',!s.api.some(function(a){ return a.kind==='shift'; }));
    s.api.length=0;
    await kim.evaluate(function(){ const a=fmtDate(addDays(today(),2)); S.days[a]=Object.assign({},S.days[a],{start:'10:00',end:'18:00'}); saveState(); pushSync(); });
    await wait(300);
    check('the check waits a few seconds after a change',!s.api.some(function(a){ return a.kind==='shift'; }));
    await kim.evaluate(function(){ Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true}); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(300);
    const sh2=s.api.find(function(a){ return a.kind==='shift'; });
    check('closing the app straight after a change still tells Person 2',sh2&&sh2.changes.length===1&&/^10:00/.test(sh2.changes[0].now),sh2);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Notifications: timed reminders (swap emails, claims, events)');
  s=await session();
  try{
    const kim=await s.phone('Kim');
    await kim.evaluate(fakePush('KIM'));
    await kim.evaluate(function(){
      S.swaps.push({id:'sw1',wc:fmtDate(addDays(getMonday(today()),21)),scope:'week',driver:'Beau',linkGiven:3,linkReceived:5});
      S.claims.push({id:'c1',type:'meal',date:fmtDate(today()),submitted:false,planSub:fmtDate(addDays(today(),2))});
      S.appointments.push({id:'a1',title:'Dentist',date:fmtDate(addDays(today(),9)),time:'11:30',rem:{days:[7,1],hour:true,at:'07:30',who:'me',by:'owner'}});
      saveState(); enablePush(); });
    await wait(800);
    const sch=s.api.filter(function(a){ return a.kind==='schedule'; }).pop();
    const titles=sch?sch.items.map(function(i){ return i.title; }):[];
    check('swap email reminders are saved',titles.indexOf('🔄 You can send a swap email now')>-1&&titles.indexOf('🔄 Swap email due tomorrow')>-1,titles);
    check('claim reminders are saved',titles.some(function(t){ return /exception sheet today/.test(t); })&&titles.some(function(t){ return /cut-off tomorrow/.test(t); }),titles);
    check('event reminders are saved with the event title',titles.indexOf('📅 Dentist in a week')>-1&&titles.indexOf('📅 Dentist tomorrow')>-1&&titles.indexOf('📅 Dentist in 1 hour')>-1,titles);
    const body=JSON.stringify(sch?sch.items:[]);
    check('swap and claim reminders have no names or claim details',!/Beau|Meal Claim/.test(body),body.slice(0,300));
    s.api.length=0;
    await kim.evaluate(function(){ S.swapEmailSent.sw1=fmtDate(today()); saveState(); syncReminders(); }); await wait(300);
    const sch2=s.api.filter(function(a){ return a.kind==='schedule'; }).pop();
    check('marking a swap email sent removes its reminders',sch2&&!sch2.items.some(function(i){ return /swap email/i.test(i.title); }));
    await kim.evaluate(function(){ showScreen('settings'); renderPushSettings(); });
    check('timed reminder test button shows once',/Test a timed reminder/.test(await kim.evaluate(function(){ return document.getElementById('push-settings').innerText; })));
    await kim.evaluate(function(){ testTimedReminder(); }); await wait(200);
    check('…and is gone after using it',!/Test a timed reminder/.test(await kim.evaluate(function(){ return document.getElementById('push-settings').innerText; })));
    s.api.length=0; await kim.evaluate(function(){ disablePush(); }); await wait(300);
    const sch3=s.api.filter(function(a){ return a.kind==='schedule'; }).pop();
    check('turning notifications off clears the saved reminders',sch3&&sch3.items.length===0);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Notifications: event reminders go to the right person');
  s=await session();
  try{
    const kim=await s.phone('Kim'), cat=await s.phone('Cat');
    await kim.evaluate(fakePush('KIM')); await cat.evaluate(fakePush('CAT'));
    await kim.evaluate(function(){ setRole('owner'); document.getElementById('sync-pin').value='BLUE-TRAIN-42'; enableSync(); enablePush(); });
    await cat.evaluate(function(){ setRole('partner'); document.getElementById('sync-pin').value='BLUE-TRAIN-42'; enableSync(); enablePush(); });
    await wait(700);
    const devK=await kim.evaluate(function(){ return getDeviceId(); }), devC=await cat.evaluate(function(){ return getDeviceId(); });
    for(const who of ['both','me','other']){
      s.api.length=0;
      await cat.evaluate(function(who){ S.appointments=[]; openApptModal(fmtDate(addDays(today(),9))); document.getElementById('appt-title').value='Dentist'; document.getElementById('appt-time').value='11:30';
        toggleApptRem(2); setApptRemWho(who); saveAppt(); syncReminders(true); },who);
      await wait(300);
      const appts=await cat.evaluate(function(){ return S.appointments; });
      await kim.evaluate(function(a){ S.appointments=a; saveState(); syncReminders(true); },appts); await wait(300);
      const got=function(dev){ const a=s.api.filter(function(x){ return x.kind==='schedule'&&x.device===dev; }).pop(); return !!a&&a.items.some(function(i){ return /Dentist/.test(i.title); }); };
      const want={both:[true,true],me:[false,true],other:[true,false]}[who];
      check('"'+who+'" (set by Person 2) reminds the Owner: '+want[0]+', Person 2: '+want[1],got(devK)===want[0]&&got(devC)===want[1],{owner:got(devK),partner:got(devC)});
    }
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }
};
