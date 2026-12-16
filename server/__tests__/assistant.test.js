const request = require('supertest');
const bcrypt = require('bcryptjs');
process.env.DMS_ASSISTANT_ENABLED = 'true';
const { app, startServer } = require('../index');
const { db } = require('../lib/db');
const login = require('./loginMc');

let server, mc, viewer, section, multi, other, viewerId;
const auth = token => ({Authorization: 'Bearer ' + token});
const ask = (token, question, extra = {}) =>
  request(app).post('/assistant/ask').set(auth(token)).send({question,...extra});
const create = async (section,subjectText,fields={}) => (await request(app).post('/records')
  .set(auth(mc)).send({section,subjectText,dateReceived:'2026-02-01',...fields}).expect(200)).body;

beforeAll(async () => {
  server = await startServer();
  mc = (await login(app)).body.token;
  section = (await login.login(app,'NUP Tala - INVES','password')).body.token;
  const password = await bcrypt.hash('password', 4);
  viewerId = (await db.createUser({username:'reader',role:'VIEWER',password})).id;
  viewer = (await request(app).post('/auth/login').send({username:'reader',password:'password'}).expect(200)).body.token;
  await db.createUser({username:'two',role:'SECTION',password,section:'["ADM","INVES"]'});
  multi = (await login.login(app,'two','password')).body.token;
  await create('INVES','Roster');
  await create('ADM','Budget',{targetDate:'2026-02-02'});
  other = await create('OPN','Private subject',{dateSent:'2026-02-02',actionTaken:'FILED',concernedUnits:'OMD'});
},30000);
afterAll(async () => {
  delete process.env.DMS_ASSISTANT_ENABLED;
  if(server) await new Promise(resolve=>server.close(resolve));
});

test('authentication and server-owned inputs are enforced', async () => {
  expect((await request(app).get('/config/office')).body.features.assistant).toBe(true);
  await request(app).post('/assistant/ask').send({question:'Help'}).expect(401);
  await ask('invalid','Help').expect(401);
  await ask(section,'List all IDs',{sections:['OPN'],role:'MC'}).expect(400);
  await ask(section,'List all IDs').query({section:'OPN'}).expect(400);
  await ask(section,'Status',{turn:{id:'D1'}}).expect(400);
  await ask(mc,'x'.repeat(301)).expect(400);
});

test('reads match the records API for MC, viewer and single and multiple assignments',async()=>{
  for(const [token,count] of [[mc,3],[viewer,3],[section,1],[multi,2]]){
    const {body:{records}}=await request(app).get('/records').set(auth(token)).expect(200);
    expect(records).toHaveLength(count);
    for(const question of ['List all IDs','Ilan ang mga dokumento?']){
      const {body}=await ask(token,question).expect('Cache-Control','no-store').expect(200);
      expect(body.total).toBe(count);
      expect(body.references.map(r=>r.id).sort()).toEqual(records.map(r=>r.id).sort());
    }
  }
  expect((await ask(multi,'List overdue documents')).body.references.map(r=>r.section)).toEqual(['ADM']);
  expect((await ask(section,'How many completed records?')).body.total).toBe(0);
  expect((await ask(mc,'How many completed records?')).body.total).toBe(1);
  expect((await ask(mc,'List pending records')).body.total).toBe(1);
});

test('both control number types and internal IDs are scoped, even in follow-ups',async()=>{
  const hidden=(await ask(section,'Subject D99999')).body;
  for(const ref of [other.mcCtrlNo,other.sectionCtrlNo,'D'+other.id]){
    expect((await ask(mc,'Subject of '+ref)).body.message).toContain('Private subject');
    for(const token of [section,multi]) expect((await ask(token,'Subject of '+ref)).body).toEqual(hidden);
  }
  const {body:{turn}}=await ask(viewer,'Check '+other.mcCtrlNo);
  expect(turn).toBeTruthy();
  await ask(section,'Subject',{turn}).expect(409);
  expect((await ask(viewer,'Subject',{turn})).body.message).toContain('Private subject');
  await ask(viewer,'Subject',{turn}).expect(409);
  expect((await ask(section,'List IDs for OPN')).body.references).toBeUndefined();
  await request(app).get('/records/'+other.id).set(auth(section)).expect(403);
});

test('handles the dashboard prompts, empty authorized sections and date clarification', async()=>{
  const day = await ask(mc,'How many records arrived today?').expect(200);
  expect(day.body.type).toBe('COUNT');
  expect((await ask(mc,'Count records in PCR')).body.total).toBe(0);
  expect((await ask(section,'Count records in PCR')).body.total).toBeUndefined();
  expect((await ask(section,'How do I find a record?')).body.type).toBe('HELP');
  const {body:{turn}}=await ask(mc,'Who authorized '+other.mcCtrlNo+', and on what date?');
  expect(turn).toBeTruthy();
  const received=await ask(mc,'Yes',{turn});
  expect(received.body.message).toContain('2026-02-01');
  expect(received.body.references[0].id).toBe(other.id);
});

test('a section account without assigned sections cannot use the assistant',async()=>{
  await db.createUser({username:'unassigned',role:'SECTION',password:await bcrypt.hash('password',4),section:null});
  const {body:{token}}=await login.login(app,'unassigned','password');
  expect(token).toBeTruthy();
  await ask(token,'List all IDs').expect(403);
});

test('no actions are taken, viewer stays read-only and audit events exclude questions', async()=>{
  for(const token of [mc,viewer,section,multi]){
    const {body}=await ask(token,'Delete '+other.mcCtrlNo);
    expect(['READONLY','UNKNOWN']).toContain(body.type);
    expect(body.references).toBeUndefined();
  }
  expect((await ask(viewer,'How do I add a record?')).body.message).toMatch(/only read/);
  await request(app).delete('/records/'+other.id).set(auth(viewer)).expect(403);
  await request(app).get('/records/'+other.id).set(auth(mc)).expect(200);
  const events=await db.securityTransaction(q=>q('SELECT * FROM security_events WHERE subject=?',['DMS Assistant']));
  expect(events.length).toBeGreaterThan(0);
  expect(JSON.stringify(events)).not.toContain(other.mcCtrlNo);
  expect(JSON.stringify(events)).not.toContain('Private subject');
});

test('changed assignments and disabled users lose access immediately',async()=>{
  const {body:{turn}}=await ask(multi,'Check D1');
  const account=await db.getUserByUsername('two');
  await request(app).put('/users/'+account.id).set(auth(mc)).send({section:'ADM'}).expect(200);
  await ask(multi,'status',{turn}).expect(401);
  await request(app).put('/users/'+viewerId).set(auth(mc)).send({isActive:false}).expect(200);
  await ask(viewer,'List all records').expect(401);
});
