// Post-run answer-key audit. Preserve the sealed key and model outputs.
const {data,today}=require('./suite.cjs');
const {parseRows}=require('./engine.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
execFileSync(process.execPath,[require.resolve('./verify.cjs'),'score']);
const {system,cases}=data('new');
const index=54;
const [,question,key]=cases[index].row;
assert.equal(question,'Ilan ang received in the past 3 days including today?');
assert.equal(key,'4');
const dates=[0,1,2].map(n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10));
const ids=parseRows(system).filter(r=>dates.includes(r.received)).map(r=>r.id);
assert.deepEqual(ids,['D312','D313','D314','D315','D316']);
console.log('Correction for new question 55:',dates,ids);
const read=name=>fs.readFileSync(__dirname+'/'+name+'.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse).slice(1,-1);
const rows=[...read('new'),...read('new-adm')];
assert.equal(rows[index].q,question);
assert.equal(rows[index].answer,String(ids.length));
assert.equal(rows[index].rulesOnly,String(ids.length));
assert(rows.every(r=>r.rulesOnly===r.answer));
const adjusted=rows.map((r,i)=>({...r,correct:i===index||r.pass}));
for(const k of ['all',...new Set(adjusted.flatMap(r=>[r.group,r.lang]))]){
  const group=adjusted.filter(r=>k==='all'||r.lang===k||r.group===k);
  console.log(k,group.filter(r=>r.correct).length,'/',group.length);
}
console.log('Misses by output',adjusted.filter(r=>!r.correct).map(r=>r.answer));
