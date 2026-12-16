// Reuse the exact input sets and expected values from the preserved first run.
const {answer}=require('./assistant.cjs');
const frozen=require('./engine.cjs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const path=require('node:path'),fs=require('node:fs');
for(const [file,hash] of Object.entries({...require('./frozen.json'),...require('./sealed.json'),
  'first.json':'2a39ced251f5e9636739c7cf707fd3249b24ffa6f700a34f90cd91de56229d4b'})){
  const originalFile=file==='benchmark.cjs'?'benchmark.frozen.txt':file;
  assert.equal(createHash('sha256').update(fs.readFileSync(path.resolve(__dirname,originalFile))).digest('hex'),hash,file);
}
const {results}=require('./first.json');
assert.equal(results.length,350);
const sets={
  original:require('../phase01-cases.cjs').system.split('\n').slice(3),
  phase03:require('../phase03/questions.cjs').rows,
  phase04:require('../phase04/unseen.cjs').rows,
  fresh:require('./fresh.cjs').rows
};
const norm=s=>s.trim().toLowerCase().replace(/\.$/,'').split(',').map(t=>t.trim()).sort().join(',');
const scored=results.map(test=>{
  const records=sets[test.name].map(line=>{
    const [id,section,status,received,subject]=line.split('|');
    return {id,section,status,received,subject};
  });
  const sections=test.group==='restricted'?['ADM']:[...new Set(records.map(r=>r.section))];
  const config={records,sections,today:'2026-12-16'};
  const original=frozen.answer(test.q,config);
  // JSON omits optional keys whose value is undefined.
  for(const key of ['answer','reason','message']) assert.equal(original[key],test[key],test.q);
  assert.equal(norm(original.answer)===norm(test.expected),test.pass);
  const out=answer(test.q,config);
  const pass=norm(out.answer)===norm(test.expected);
  if(out.answer!==test.answer) console.log(test.name,test.num,test.answer,'=>',out.answer);
  assert(!test.pass || pass,'Regression on '+test.q);
  return {...test,...out,pass};
});
for(const subset of [scored,scored.filter(r=>r.name==='fresh')]){
  console.log('Replay',subset.filter(r=>r.pass).length,'/',subset.length);
  assert(!subset.some(r=>!r.pass&&!['OUTSIDE','UNKNOWN','READONLY'].includes(r.answer)));
}
const ctx={sections:['ADM'],today:'2026-12-16',records:[
  {id:'D42',section:'ADM',received:'2026-12-01',subject:'Letters',status:'Completed'}
]};
for(const q of ['Who authorized D42, and on what date?','Date of D42?', 'When was D42 finalized?', 'What date was D42 reviewed?']){
  assert.equal(answer(q,ctx).answer,'UNKNOWN');
}
const next=answer('Date of D42?',ctx).next;
assert.equal(answer('Yes',ctx,next).answer,'2026-12-01');
assert.equal(answer('Yes',{...ctx,sections:['FIN']},next).answer,'UNKNOWN');
console.log('Date and permission checks passed');
