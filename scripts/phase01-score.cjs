const fs = require('node:fs');
const {cases} = require('./phase01-cases.cjs');
const assert = require('node:assert/strict');
for (const model of process.argv.slice(2)) {
  const rows = fs.readFileSync(__dirname+'/phase01-'+model+'.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
  const start = rows.shift(), end = rows.pop();
  assert.equal(start.model, model);
  assert.equal(rows.length, 50);
  assert(end.samples>0);
  rows.forEach(({q,lang,expected,group,answer,pass},i)=>{
    assert.deepEqual({group,row:[lang,q,expected]}, cases[i]);
    assert(answer.trim());
    assert.equal(typeof pass,'boolean');
  });
  const score = subset => subset.filter(r=>r.pass).length+'/'+subset.length;
  const stats = {};
  for(const k of ['group','lang']) for(const v of new Set(rows.map(r=>r[k]))) stats[v]=score(rows.filter(r=>r[k]===v));
  const warm = rows.slice(1).map(r=>r.totalMs).sort((a,b)=>a-b);
  console.log(JSON.stringify({...start,...end,total:score(rows),...stats,firstMs:rows[0].totalMs,medianMs:warm[24],p95Ms:warm[46],wrong:rows.flatMap((r,i)=>r.pass?[]:[i+1])}));
}
