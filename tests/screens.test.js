// Every screen and pop-up opens without errors, for the Owner and for Person 2, in the real app
// and the test copy.
'use strict';
const {suite,check,session}=require('./lib');

const STEPS=["showScreen('dash')","showScreen('cal')","tapCalDay(fmtDate(today()))","openShiftModal(fmtDate(today()))","closeShiftModal()",
  "openApptModal(fmtDate(today()))","closeApptModal()","openApptModal(fmtDate(addDays(today(),3)),'a1')","closeApptModal()",
  "showScreen('swaps')","showScreen('claims')","showScreen('pay')","showScreen('people')","showScreen('stats')","showScreen('tools')","showScreen('settings')",
  "openFeedback('report')","closeFeedback()","openFeedback('idea')","closeFeedback()","openMyMessages()","closeMyMessages()",
  "openHelp('home')","openRules()","openDisclaimer()","openPrivacy()","renderPushSettings()","openAdminScreen()","adminShowErrors()","showScreen('dash')"];

module.exports=async function(){
  for(const copy of [['real app','/index.html'],['test copy','/test/index.html']]){
    for(const role of ['owner','partner']){
      suite('Screens: '+copy[0]+', '+role);
      const s=await session();
      try{
        const p=await s.phone('Kim',{path:copy[1],dialog:'dismiss'});
        await p.evaluate(function(role){
          S.swaps.push({id:'s1',wc:fmtDate(addDays(getMonday(today()),14)),scope:'week',driver:'Beau',linkGiven:3,linkReceived:5});
          S.claims.push({id:'c1',type:'meal',date:fmtDate(today()),submitted:false,planSub:fmtDate(addDays(today(),1)),amount:20});
          S.appointments.push({id:'a1',title:'Dentist',date:fmtDate(addDays(today(),3)),time:'10:00'});
          saveState();
          if(role==='partner'){ syncEnabled=true; syncRole='partner'; syncPin='TESTPIN123'; updateSyncUI(); }
        },role);
        const thrown=[];
        for(const t of STEPS){
          const r=await p.evaluate(function(t){ try{ (0,eval)(t); return null; }catch(e){ return e.message; } },t);
          if(r) thrown.push(t+' → '+r);
          await p.waitForTimeout(80);
          await p.evaluate(function(){ document.querySelectorAll('.modal-overlay').forEach(function(m){ m.style.display='none'; m.classList.remove('open'); }); });
        }
        await p.waitForTimeout(300);
        check('every screen and pop-up opens',!thrown.length,thrown);
        check('no page errors',!s.errors.length,s.errors);
      }finally{ await s.close(); }
    }
  }
};
