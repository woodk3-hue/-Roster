// Messages: a report/suggestion becomes a chat. The person and Kim can reply back and forth,
// Kim sees an inbox with NEW and Seen, sending with no signal says "Unable to send", and messages
// from the test copy are tagged TEST and hidden from the real app's Admin.
'use strict';
const {suite,check,session,wait,waitFor,waitUntil}=require('./lib');

module.exports=async function(){
  suite('Messages: chat between a person and Kim');
  let s=await session();
  try{
    const beau=await s.phone('Beau'), kim=await s.phone('Kim');
    await beau.evaluate(function(){ openFeedback('idea'); document.getElementById('fb-text').value='Is there a list of QR numbers?'; submitFeedback(); });
    await wait(500);
    const ids=Object.keys(s.db.DB.errors||{}), id=ids[0], r0=id&&s.db.DB.errors[id];
    check('suggestion is stored as a conversation',ids.length===1&&r0.type==='Suggestion'&&r0.status==='open'&&r0.msg==='Is there a list of QR numbers?',r0);
    check('suggestion from the test copy is tagged TEST',r0&&r0.test===true,r0&&r0.test);
    check('Kim is alerted (ntfy)',s.api.some(function(a){ return a.kind==='ntfy'; }));

    await kim.evaluate(function(){ localStorage.setItem('admin_google','1'); localStorage.removeItem('admin_err_seen'); autoShowAdmin(); checkNewReports(); });
    await wait(500);
    check('Kim gets the 🛡 Admin button with a count',await kim.evaluate(function(){ return document.body.classList.contains('is-admin')&&document.getElementById('admin-pill-count').textContent==='1'; }));
    await kim.evaluate(function(){ openAdminScreen(); }); await wait(500);
    const inbox=await kim.evaluate(function(){ return document.getElementById('admin-content').innerText; });
    check('Kim\'s inbox lists it as new',/Messages\s*1 new/.test(inbox)&&/Beau/.test(inbox),inbox.slice(0,200));

    await kim.evaluate(function(id){ adminOpenThread(id,''); },id); await wait(400);
    await kim.evaluate(function(){ document.getElementById('admin-reply').value='Not built in, a template is coming.'; });
    await kim.evaluate(function(id){ adminReplyThread(id,'',false); },id); await wait(500);
    const r1=s.db.DB.errors[id], m1=Object.values(r1.msgs||{});
    check('Kim\'s reply is stored and marked unread for the person',m1.length===1&&m1[0].from==='kim'&&r1.unreadUser===true,r1);
    check('Kim\'s view shows "Delivered"',await kim.evaluate(function(){ return /Delivered/.test(document.getElementById('admin-content').innerText); }));

    await beau.evaluate(function(){ checkFixedReports(); }); await wait(400);
    check('person sees "Kim replied" on the Dashboard',/Kim replied/.test(await beau.evaluate(function(){ return document.getElementById('report-fixed').innerText; })));
    await beau.evaluate(function(id){ openMyMessages(id); },id); await wait(500);
    check('opening the chat tells Kim it was seen',!!s.db.DB.errors[id].seenUserTs);
    check('the person doesn\'t see Seen or Delivered under Kim\'s reply',!/Seen|Delivered/.test(await beau.evaluate(function(){ return document.getElementById('msgs-body').innerText; })));
    await wait(500);
    check('Kim\'s open chat changes to "Seen" by itself',await kim.evaluate(function(){ return /Seen/.test(document.getElementById('admin-content').innerText)&&!/Delivered/.test(document.getElementById('admin-content').innerText); }));
    await kim.evaluate(function(id){ adminOpenThread(id,''); },id); await wait(400);
    check('Kim sees "Seen" under her reply',await kim.evaluate(function(){ return /Seen/.test(document.getElementById('admin-content').innerText); }));
    await beau.evaluate(function(){ document.getElementById('my-reply').value='Thanks!'; });
    await beau.evaluate(function(id){ sendMyReply(id); },id); await wait(600);
    const r2=s.db.DB.errors[id];
    check('person\'s reply is stored and Kim is alerted',Object.values(r2.msgs).length===2&&r2.unreadKim===true,r2);
    const bt=await beau.evaluate(function(){ return document.getElementById('msgs-body').innerText; });
    check('the person sees "Delivered" (never "Seen") under their own message',/Delivered/.test(bt)&&!/Seen/.test(bt),bt.slice(-120));
    check('reply box stays at the bottom of the chat',await beau.evaluate(function(){ const b=document.querySelector('#msgs-modal .chat-bar'); return !!b&&getComputedStyle(b).position==='sticky'; }));

    await kim.evaluate(function(id){ adminOpenThread(id,''); },id); await wait(400);
    await kim.evaluate(function(id){ adminReplyThread(id,'',true); },id); await wait(400);
    check('Mark Done keeps the conversation on record',s.db.DB.errors[id]&&s.db.DB.errors[id].status==='done');

    // No signal
    await beau.evaluate(function(){ window.__offline=true; openFeedback('idea'); document.getElementById('fb-text').value='offline idea'; submitFeedback(); });
    await wait(6800);
    const toast=await beau.evaluate(function(){ return document.getElementById('toast').innerText; });
    check('no signal: "Unable to send" shows',/Unable to send/.test(toast),toast);
    check('no signal: the typed text is kept',(await beau.evaluate(function(){ return document.getElementById('fb-text').value; }))==='offline idea');
    check('no signal: nothing is stored',Object.keys(s.db.DB.errors).length===1);
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }

  suite('Messages: test copy messages are hidden from the real app\'s Admin');
  s=await session();
  try{
    const sam=await s.phone('Sam',{path:'/live/'}), beau=await s.phone('Beau');
    await sam.evaluate(function(){ openFeedback('idea'); document.getElementById('fb-text').value='Real idea'; submitFeedback(); });
    await beau.evaluate(function(){ openFeedback('idea'); document.getElementById('fb-text').value='Test idea'; submitFeedback(); });
    await waitUntil(function(){ return Object.keys((s.db.DB.errors)||{}).length>=2; });
    check('both messages are stored (one from each copy)',Object.keys((s.db.DB.errors)||{}).length===2,Object.keys(s.db.DB.errors||{}));
    const kimLive=await s.phone('Kim',{path:'/live/'}), kimTest=await s.phone('Kim');
    for(const k of [kimLive,kimTest]) await k.evaluate(function(){ localStorage.setItem('admin_google','1'); autoShowAdmin(); openAdminScreen(); });
    await waitFor(kimLive,function(){ return /Sam/.test(document.getElementById('admin-content').innerText); });
    await waitFor(kimTest,function(){ const t=document.getElementById('admin-content').innerText; return /Sam/.test(t)&&/Beau/.test(t); });
    const live=await kimLive.evaluate(function(){ return document.getElementById('admin-content').innerText; });
    const test=await kimTest.evaluate(function(){ return document.getElementById('admin-content').innerText; });
    check('real app Admin shows only the real message',/Sam/.test(live)&&!/Beau/.test(live),live.slice(0,200));
    check('test copy Admin shows both, tagged REAL and TEST',/Sam\s*REAL/.test(test)&&/Beau\s*TEST/.test(test),test.slice(0,200));
    check('no page errors',!s.errors.length,s.errors);
  }finally{ await s.close(); }
};
