// No server, inference runtime, network requests or subprocesses.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {answer}=require('./engine.cjs');
const file=f=>path.resolve(__dirname,f);
const read=f=>fs.readFileSync(file(f),'utf8');
const write=(f,obj)=>fs.writeFileSync(file(f),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const mode=process.argv[2];
assert(['dev','freeze','seal','run','check'].includes(mode));
function seal(name,files,create){
  // The initial runner is archived byte for byte. Only the check below has changed.
  const h=Object.fromEntries(files.map(f=>[f,crypto.createHash('sha256').update(read(f==='benchmark.cjs'?'benchmark.frozen.txt':f)).digest('hex')]));
  if(create)write(name,h);
  assert.deepEqual(h,JSON.parse(read(name)));
}
if(mode!=='dev')seal('frozen.json',['engine.cjs','language.cjs','calendar.cjs','benchmark.cjs','../phase01-cases.cjs','../phase03/questions.cjs','../phase04/unseen.cjs'],mode==='freeze');
const prior=require('../phase01-cases.cjs');
const sets=[['original',{rows:prior.system.split('\n').slice(3),cases:prior.cases}],
 ['phase03',require('../phase03/questions.cjs')],['phase04',require('../phase04/unseen.cjs')]];
if(!['dev','freeze'].includes(mode)){
  seal('sealed.json',['fresh.cjs'],mode==='seal');
  sets.push(['fresh',require('./fresh.cjs')]);
}
const unique=new Set(),items=[];
const norm=s=>s.trim().toLowerCase().replace(/\.$/,'').split(',').map(t=>t.trim()).sort().join(',');
for(const [name,set] of sets){
  const records=set.rows.map(line=>{
    const [id,section,status,received,subject]=line.split('|');
    assert(subject && received && section && status);
    return Object.freeze({id,section,status,received,subject});
  });
  const cases=set.cases||Object.entries(set.groups).flatMap(([group,list])=>list.map(row=>({group,row})));
  assert.equal(cases.length,name==='original'?50:100);
  assert.equal(new Set(records.map(r=>r.id)).size,records.length);
  cases.forEach(({group,row:[lang,q,key]},index)=>{
    const num=index+1;
    const canonical=q.toLowerCase().replace(/[^a-z0-9]/g,'');
    assert(!unique.has(canonical),q);unique.add(canonical);
    assert(key && q && ['FIL','MIX','EN'].includes(lang));
    // Phase 0.4 audit established that Dec 14–16 has five records.
    const expected=name==='phase04' && num===55?'5':key;
    const sections=group==='restricted'?['ADM']:[...new Set(records.map(r=>r.section))];
    items.push({name,num,group,lang,q,expected,context:{records,sections,today:'2026-12-16'}});
  });
}
console.log(unique.size,'distinct questions');
if(mode==='seal'||mode==='freeze')process.exit(0);
const start=performance.now(),cpu=process.cpuUsage();
const results=items.map(({context,...test})=>{
  const t=performance.now();
  const {answer:value,message,reason}=answer(test.q,context);
  const ms=performance.now()-t;
  assert(message && value);
  const pass=norm(value)===norm(test.expected);
  return {...test,answer:value,reason,message,pass,ms};
});
const elapsed=performance.now()-start,usage=process.cpuUsage(cpu);
const sorted=results.map(r=>r.ms).sort((a,b)=>a-b);
const stats={elapsedMs:elapsed,cpuMs:(usage.user+usage.system)/1000,peakMiB:process.resourceUsage().maxRSS/1024,
 medianMs:sorted[Math.floor(sorted.length/2)],p95Ms:sorted[Math.ceil(.95*sorted.length)-1]};
if(mode==='run')write('first.json',{stats,results});
if(mode==='check'){
  const saved=JSON.parse(read('first.json'));
  const strip=({ms,...r})=>r;
  assert.deepEqual(JSON.parse(JSON.stringify(results.map(strip))),saved.results.map(strip));
}
for(const r of results)if(!r.pass)console.log(r.name,r.num,r.q,r.expected,'=>',r.answer,r.reason||'');
function show(label,list){
 const n=fn=>list.filter(fn).length;
 console.log(label,n(r=>r.pass)+'/'+list.length,'wrong values',n(r=>!r.pass&&!['READONLY','UNKNOWN','OUTSIDE'].includes(r.answer)));
}
show('total',results);
for(const [name] of sets)show(name,results.filter(r=>r.name===name));
const fresh=results.filter(r=>r.name==='fresh');
for(const label of new Set(fresh.flatMap(r=>[r.group,r.lang])))show(label,fresh.filter(r=>r.group===label||r.lang===label));
console.log(stats);
