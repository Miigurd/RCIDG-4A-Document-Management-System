const {known,fresh,data,today}=require('./suite.cjs');
const {answer,parseRows}=require('./engine.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const mode=process.argv[2];
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function lock(file,files,create){
  const hashes=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(read(f)).digest('hex')]));
  if(create) fs.writeFileSync(path.join(__dirname,file),JSON.stringify(hashes,null,2),{flag:'wx'});
  assert.deepEqual(hashes,JSON.parse(read(file)));
}
lock('engine.json',['engine.cjs','calendar.cjs','suite.cjs','load.cjs','verify.cjs','../benchmark-local-ai.cjs','../phase02-hybrid.cjs','../phase01-cases.cjs','../phase03/questions.cjs'],mode==='freeze');
const full=['seal','score'].includes(mode);
const names=full?[...known,...fresh]:known;
const norm=s=>s.trim().toLowerCase().replace(/\.$/,'').split(',').map(t=>t.trim()).sort().join(',');
const unique=new Set(),all=[],timings=[];
for(const name of names){
  const {system,cases}=data(name);
  const rows=parseRows(system);
  assert.equal(cases.length,name==='original'?50:name.endsWith('-adm')?10:90);
  for(const {row:[lang,q,expected]} of cases){
    assert(['MIX','FIL','EN'].includes(lang) && expected && q);
    const key=q.toLowerCase().replace(/[^a-z0-9]/g,'');
    assert(!unique.has(key),q); unique.add(key);
  }
  if(mode==='freeze'||mode==='seal') continue;
  const entries=read(name+'.jsonl').trim().split(/\r?\n/).map(JSON.parse);
  const head=entries.shift(), end=entries.pop();
  assert.equal(head.model,'llama');assert.equal(head.mode,'hybrid');
  assert.equal(entries.length,cases.length);assert(end.samples>0);
  entries.forEach((r,i)=>{
    assert.deepEqual({group:r.group,row:[r.lang,r.q,r.expected]},cases[i]);
    assert.equal(r.pass,norm(r.answer)===norm(r.expected));
    const replay=answer(r.q,rows,r.proposal,today);
    for(const key of Object.keys(replay))assert.equal(r[key],replay[key]);
    assert.equal(answer(r.q,rows,'',today).answer,r.rulesOnly);
    const rules=norm(r.rulesOnly)===norm(r.expected);
    all.push({...r,rules,name,fresh:fresh.includes(name)});
    if(i)timings.push(r.totalMs);
    if(!r.pass || !rules)console.log(name,i+1,r.q,'expected',r.expected,'got',r.answer,r.reason||'',r.decision);
  });
  console.log(name,head.readyMs,entries[0].totalMs,JSON.stringify(end));
}
if(full) lock('holdout.json',['unseen.cjs'],mode==='seal');
console.log(unique.size,'unique questions');
function show(label,rows){
  const n=f=>rows.filter(f).length;
  console.log(label,rows.length,'hybrid',n(r=>r.pass),'rules',n(r=>r.rules),'wrong values',n(r=>!r.pass&&!['UNKNOWN','READONLY','OUTSIDE'].includes(r.answer)),'model',n(r=>r.decision==='model'));
}
if(all.length){
  show('overall',all);
  timings.sort((a,b)=>a-b);
  console.log('median, p95 ms',timings[Math.floor(timings.length/2)],timings[Math.ceil(.95*timings.length)-1]);
  for(const name of names)show(name,all.filter(r=>r.name===name));
  const test=all.filter(r=>r.fresh);
  if(test.length){
    show('holdout',test);
    for(const k of new Set(test.flatMap(r=>[r.group,r.lang])))show(k,test.filter(r=>r.group===k||r.lang===k));
  }
}
