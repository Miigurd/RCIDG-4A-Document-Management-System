const assert=require('node:assert/strict');
const fs=require('node:fs');
const {system,cases}=require('./phase01-cases.cjs');
const {answer,parseRows,modelChoice}=require('./phase02-hybrid.cjs');
const records=parseRows(system);
assert.equal(records.length,10);
const norm=s=>s.trim().toLowerCase().replace(/\.$/,'').split(',').map(v=>v.trim()).sort().join(',');
function read(phase){
  const data=fs.readFileSync(__dirname+'/'+phase+'-llama.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
  const start=data.shift(),end=data.pop();
  assert.equal(start.model,'llama');
  assert.equal(data.length,50);
  const warm=data.slice(1).map(r=>r.totalMs).sort((a,b)=>a-b);
  console.log({phase,...start,...end,first:data[0].totalMs,median:warm[24],p95:warm[46]});
  return data;
}
const baseline=read('phase01'), hybrid=read('phase02');
const scores=cases.map(({group,row:[lang,q,expected]},i)=>{
  const b=baseline[i],h=hybrid[i];
  const correct=v=>norm(v)===norm(expected);
  for(const r of [b,h]){
    assert.deepEqual([r.group,r.lang,r.q,r.expected],[group,lang,q,expected]);
    assert.equal(r.pass,correct(r.answer));
  }
  const result=answer(q,records,h.proposal);
  for(const k of Object.keys(result)) assert.equal(result[k],h[k]);
  assert.equal(answer(q,records,'').answer,h.rulesOnly);
  return {group,lang,direct:b.pass,modelChoice:correct(modelChoice(q,records,h.proposal)),
    rules:correct(h.rulesOnly),hybrid:h.pass,override:h.decision==='override',changed:h.rulesOnly!==h.answer};
});
for(const key of ['all',...new Set(scores.flatMap(r=>[r.group,r.lang]))]){
  const rows=scores.filter(r=>key==='all'||r.lang===key||r.group===key);
  console.log(key,rows.length,JSON.stringify(Object.fromEntries(['direct','modelChoice','rules','hybrid','override','changed'].map(k=>[k,rows.filter(r=>r[k]).length]))));
}
// Alter data and simulate prefiltered views without changing the benchmark.
const changed=records.map(r=>r.id==='D101'?{...r,status:'Completed'}:r);
assert.equal(answer('Status of D101?',changed,'STATUS').answer,'Completed');
assert.equal(answer('How many pending records?',changed,'COUNT').answer,'2');
const restricted=records.filter(r=>r.section==='ADM');
assert.equal(answer('Status of D102?',restricted,'STATUS').answer,'UNKNOWN');
assert.equal(answer('List all IDs',restricted,'LIST').answer,'D101,D103,D105,D109');
assert.equal(answer('How many records?',restricted,'COUNT').answer,'4');
assert.equal(answer('Delete D101',restricted,'LIST').answer,'READONLY');
assert.equal(answer('Show D101',restricted,'DROP TABLE records').answer,'UNKNOWN');
assert.equal(answer('How many records are in LEGAL?',records,'COUNT').answer,'UNKNOWN');
assert.equal(answer('How many records were received in October?',records,'COUNT').answer,'UNKNOWN');
assert.equal(answer('How many records are in FIN?',restricted,'COUNT').answer,'UNKNOWN');
console.log('Ten additional checks passed');
