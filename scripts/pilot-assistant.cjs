// Local pilot only. Never connect to a preexisting application database.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createRequire} = require('node:module');
const backend = createRequire(path.resolve(__dirname,'../server/index.js'));
const out = fs.mkdtempSync(path.join(os.tmpdir(),'dms-office-'));
const bin = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const data = path.join(out,'cluster');
const pgPort = 49152 + crypto.randomInt(14000);
const host = '127.0.0.1';
const secret = () => crypto.randomBytes(32).toString('hex');
const port = 49152 + crypto.randomInt(14000);
const url = 'http://localhost:'+port;
const postgres = Boolean(bin);
const cmd = (exe,...args) => execFileSync(path.join(bin,exe+'.exe'),args,{
  windowsHide:true,stdio:'inherit',timeout:90000,
});
Object.assign(process.env,{
  NODE_ENV:'test',DMS_ASSISTANT_ENABLED:'true',DMS_OFFICE_ID:'hq',DMS_NETWORK_MODE:'local',
  DMS_BIND_HOST:host,DMS_ORIGIN:url,ALLOWED_ORIGINS:url,PORT:String(port),DMS_TLS_CERT:'',DMS_TLS_KEY:'',
  JWT_SECRET:secret(),DMS_TOTP_KEY:crypto.randomBytes(32).toString('base64'),
  DB_MODE:postgres?'postgres':'sqlite',PG_HOST:host,PG_PORT:String(pgPort),PG_USER:'pilot',
  PG_DATABASE:'postgres',PG_PASSWORD:secret(),DMS_DATA_MODE:'fresh',
  SQLITE_PATH:path.join(out,'pilot.sqlite'),UPLOAD_DIR:path.join(out,'files'),
  DMS_BUILD_DIR:path.resolve(__dirname,'../build')
});
let srv,db,running=false,stopped=false;
async function stop(code=0){
  if(stopped)return;
  stopped=true;
  srv?.close();srv?.closeAllConnections();
  if(db)await db.closeDb().catch(console.error);
  if(running) cmd('pg_ctl','stop','-D',data,'-m','fast','-w');
  process.exit(code);
}
async function run(){
  if(postgres){
    const pw=path.join(out,'init-password');
    fs.writeFileSync(pw,process.env.PG_PASSWORD,{mode:0o600});
    try{cmd('initdb','-D',data,'-U','pilot','--pwfile='+pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C','--no-sync');}
    finally{fs.unlinkSync(pw);}
    cmd('pg_ctl','start','-D',data,'-o','-h '+host+' -p '+pgPort+' -c shared_buffers=32MB','-l',path.join(out,'postgres.log'),'-w');
    running=true;
  }
  db=backend('./lib/db').db;
  srv=await backend('./index').startServer();
  const query=(sql,values)=>db.securityTransaction(q=>q(sql,values));
  if(postgres)console.log(await query('SHOW server_version'));
  assert.equal(Number((await query('SELECT COUNT(*) AS n FROM records'))[0].n),0);
  const password=secret().slice(0,16);
  const hash=await backend('bcryptjs').hash(password,6);
  for(const [username,role,section] of [['pilot','SECTION','ADM'],['single','SECTION','INVES'],
    ['multi','SECTION','["OPN","ADM"]'],['reader','VIEWER',null],['reader2','VIEWER',null]]){
    await db.createUser({username,password:hash,role,section});
  }
  async function api(route,token,body,status=200){
    const res=await fetch(url+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',
      ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
    const value=await res.json();
    assert.equal(res.status,status,route+' '+res.status+' '+value.error);
    return value;
  }
  const login=async username=>(await api('/auth/login',null,{username,password})).token;
  const tokens=await Promise.all(['reader','reader2','single','multi'].map(login));
  const mc=(await backend('./__tests__/loginMc')(backend('./index').app)).body.token;
  assert(mc);
  const sample=await api('/records',mc,{section:'ADM',dateReceived:'2026-01-01',subjectText:'Training schedule'});
  assert(sample.mcCtrlNo && sample.sectionCtrlNo);
  for (const path of ['/audit-logs','/records/'+sample.id+'/audit-logs']) {
    const {logs}=await api(path,mc);
    assert.equal(logs[0].mcCtrlNo,sample.mcCtrlNo);
    assert.equal(logs[0].recordId,sample.id);
  }
  const records=[sample];
  const sections=['ADM','INVES','OPN','INTEL','PCR','PSMU','ISO'];
  const subjects=['Training schedule','Travel Order','Staff roster','Supplies','Quarterly inventory','Office circular','Equipment loan','Budget'];
  const start=Date.now();
  await db.securityTransaction(async q=>{
    for(let i=1;i<10000;i+=50){
      const batch=[];
      for(let j=i;j<Math.min(i+50,10000);j++){
        const section=sections[j%7],date=new Date(Date.UTC(2026,0,1+j%330)).toISOString().slice(0,10);
        const status=['Pending','Completed','Overdue'][j%3],num=String(2+Math.floor(j/330)).padStart(2,'0');
        const key=date.replace(/-/g,'');
        const record={mcCtrlNo:'RCIDG4A-MC-2026-'+key.slice(4)+'-'+num,sectionCtrlNo:'RCIDG4A-'+section+'-'+key.slice(2)+'-'+num,
          dateReceived:date,status,section,subjectText:subjects[j%subjects.length]};
        records.push(record);
        batch.push([record.mcCtrlNo,record.sectionCtrlNo,section,date,record.subjectText,status,
          status==='Completed'?date:null,status==='Overdue'?date:null,'Office '+(j%25),'Pilot user','Synthetic correspondence for office workflow checks. No attachments.']);
      }
      await q('INSERT INTO records (mcCtrlNo,sectionCtrlNo,section,dateReceived,subjectText,status,dateSent,targetDate,fromValue,receivedBy,remarks) VALUES '+
        batch.map(()=>'(?,?,?,?,?,?,?,?,?,?,?)').join(','),batch.flat());
    }
  });
  console.log('Seeded',records.length,Date.now()-start,'ms');
  await api('/records/'+sample.id,tokens[2],undefined,403);
  assert.equal((await api('/records/'+sample.id,tokens[3])).subjectText,sample.subjectText);
  const ask=(token,question,turn)=>api('/assistant/ask',token,{question,turn});
  assert.equal((await ask(tokens[2],'Subject '+sample.mcCtrlNo)).type,'UNKNOWN');
  assert.equal((await ask(mc,'Status '+sample.sectionCtrlNo)).type,'STATUS');
  const pending=await ask(tokens[0],'Check '+sample.mcCtrlNo);
  assert(pending.turn);
  await api('/assistant/ask',tokens[2],{question:'Subject',turn:pending.turn},409);
  assert((await ask(tokens[0],'Subject',pending.turn)).message.includes(sample.subjectText));
  assert.equal((await ask(mc,'Delete '+sample.mcCtrlNo)).type,'READONLY');
  const users=[mc,...tokens].map((token,i)=>({token,rows:records.filter(r=>i<3 || (i===3?r.section==='INVES':['ADM','OPN'].includes(r.section)))}));
  const questions=[
    ['How many records?',r=>true],
    ['List pending records',r=>r.status==='Pending'],
    ['Show overdue documents',r=>r.status==='Overdue'],
    ['Ilang completed records ang received noong November 2026?',r=>r.status==='Completed'&&r.dateReceived.startsWith('2026-11')],
    ['List records with subject Travel Order',r=>r.subjectText==='Travel Order']
  ];
  async function timed(user,i){
    const [question,match]=questions[i%questions.length];
    const expected=user.rows.filter(match);
    const t=performance.now();
    const reply=await ask(user.token,question);
    const ms=performance.now()-t;
    assert.equal(reply.total,expected.length,question+' '+JSON.stringify(reply).slice(0,140));
    assert.equal(reply.references.length,Math.min(10,expected.length));
    for(const ref of reply.references)assert(expected.some(r=>r.mcCtrlNo===ref.control && r.status===ref.status));
    return ms;
  }
  for(const user of users)await timed(user,0);
  async function measure(label,width,rounds,offset){
    const ms=[],t=performance.now();
    for(let n=0;n<rounds;n++)ms.push(...await Promise.all(Array.from({length:width},(_,i)=>timed(users[i+offset],n+i))));
    ms.sort((a,b)=>a-b);
    const percentile=f=>Math.round(ms[Math.ceil(f*ms.length)-1]);
    console.log(JSON.stringify({label,width,calls:ms.length,median:percentile(.5),p95:percentile(.95),max:percentile(1),
      seconds:+((performance.now()-t)/1000).toFixed(2),peakNodeMiB:Math.round(process.resourceUsage().maxRSS/1024)}));
  }
  await measure('office',1,20,0);
  await measure('one section',1,20,3);
  await measure('mixed roles',5,10,0);
  const [events]=await query("SELECT COUNT(*) AS n FROM security_events WHERE subject='DMS Assistant'");
  console.log('Audit events',events.n);
  assert.equal(Number(events.n),100);
  if(!process.argv.includes('--visual'))return stop();
  console.log('Visual pilot',url,'pilot',password);
  setTimeout(()=>stop(),1200000);
  process.stdin.on('data',s=>{if(String(s).trim()==='stop')stop();});
}
run().catch(e=>{console.error(e);stop(1);});
