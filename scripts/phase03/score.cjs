const fs=require('node:fs');
const assert=require('node:assert/strict');
const cases=require('./fixture.cjs');
const norm = s => s.trim().toLowerCase().replace(/\.$/,'').split(',').map(t=>t.trim()).sort().join(',');
const runs=['general','restricted'].map((name,i)=>{
  const entries=fs.readFileSync(__dirname+'/'+name+'.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
  const start=entries.shift(),end=entries.pop();
  assert.equal(start.model,'llama');
  assert.equal(start.mode,'hybrid');
  assert.equal(entries.length,i?10:90);
  assert(end.samples>0);
  console.log(name,start,end,'first answer ms',entries[0].totalMs);
  return entries;
});
const results=runs.flat();
results.forEach((r,i)=>{
  assert.deepEqual({group:r.group,row:[r.lang,r.q,r.expected]},cases[i]);
  assert.equal(r.pass,norm(r.answer)===norm(r.expected));
  r.rulePass=norm(r.rulesOnly)===norm(r.expected);
});
const times=runs.flatMap(run=>run.slice(1).map(r=>r.totalMs)).sort((a,b)=>a-b);
console.log('Warm median and p95 (ms)',(times[48]+times[49])/2,times[93]);
for(const k of ['all',...new Set(results.flatMap(r=>[r.group,r.lang]))]){
  const subset=results.filter(r=>k==='all'||r.lang===k||r.group===k);
  const n=f=>subset.filter(f).length;
  console.log(k,subset.length,'hybrid',n(r=>r.pass),'rules',n(r=>r.rulePass),'helped',n(r=>r.pass&&!r.rulePass),'hurt',n(r=>!r.pass&&r.rulePass));
}
for(const k of new Set(results.map(r=>r.decision)))console.log(k,results.filter(r=>r.decision===k).length);
if(process.argv.includes('--details'))results.forEach((r,i)=>{if(!r.pass||r.group==='restricted') console.log(i+1,r.q,r.expected,'=>',r.answer);});
