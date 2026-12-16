// Substitute only the in-memory fixture used by the unchanged Phase 0.2 runner.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
const {rows,groups}=require('./questions.cjs');
const suite=require('../phase01-cases.cjs');
const cases=Object.entries(groups).flatMap(([group,items])=>items.map(row=>({group,row})));
const norm=q=>q.toLowerCase().replace(/[^a-z0-9]/g,'');
assert.equal(cases.length,100);
assert.equal(new Set([...suite.cases,...cases].map(c=>norm(c.row[1]))).size,150);
for(const {row} of cases){
  assert.equal(row.length,3);
  assert(row.every(s=>typeof s==='string' && s.length));
}
const file=path.join(__dirname,'frozen.json');
const hashes=Object.fromEntries(['../phase02-hybrid.cjs','../benchmark-local-ai.cjs','../phase01-cases.cjs','../phase02-score.cjs','questions.cjs','fixture.cjs'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,f))).digest('hex')]));
if(require.main===module && process.argv[2]==='freeze') fs.writeFileSync(file,JSON.stringify(hashes,null,2),{flag:'wx'});
assert.deepEqual(hashes,JSON.parse(fs.readFileSync(file)));
const view=process.argv[6];
if(require.main!==module && view){
  assert(['general','restricted'].includes(view));
  const limited=view==='restricted';
  const visible=limited?rows.filter(r=>r.split('|')[1]==='ADM'):rows;
  assert.equal(visible.length,limited?4:12);
  suite.system=[...suite.system.split('\n').slice(0,3),...visible].join('\n');
  suite.cases=cases.filter(c=>(c.group==='restricted')===limited);
  assert.equal(suite.cases.length,limited?10:90);
}
module.exports=cases;
