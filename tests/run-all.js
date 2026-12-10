// Runs all of the app's automatic tests:  node tests/run-all.js   (add a name to run one, e.g. "screens")
// Also runs the pay maths release checks (checks/run-checks.js) for the test copy and the real app.
// Exits with an error if anything fails, so GitHub shows a red ✗.
'use strict';
const fs=require('fs'), path=require('path'), {spawnSync}=require('child_process');
const {results}=require('./lib');

(async function(){
  const only=process.argv[2];
  const files=fs.readdirSync(__dirname).filter(function(f){ return /\.test\.js$/.test(f)&&(!only||f.indexOf(only)===0); }).sort();
  for(const f of files){
    console.log('\n▶ '+f);
    try{ await require(path.join(__dirname,f))(); }
    catch(e){ results.push({suite:f,name:'test crashed',ok:false,detail:e.stack||String(e)}); console.log('  ✗ test crashed: '+(e.stack||e)); }
  }
  let checksOk=true;
  if(!only){
    for(const target of [[],['index.html']]){
      console.log('\n▶ pay maths release checks'+(target.length?' (real app)':' (test copy)'));
      const r=spawnSync(process.execPath,[path.join(__dirname,'..','checks','run-checks.js')].concat(target),{stdio:'inherit',env:process.env});
      if(r.status!==0) checksOk=false;
    }
  }
  const failed=results.filter(function(r){ return !r.ok; });
  console.log('\n'+(results.length-failed.length)+' of '+results.length+' tests passed'+(only?'':(checksOk?', pay checks passed':', PAY CHECKS FAILED'))+'.');
  failed.forEach(function(r){ console.log('  ✗ '+r.suite+' — '+r.name+(r.detail?'  ← '+r.detail.slice(0,400):'')); });
  process.exit(failed.length||!checksOk?1:0);
})();
