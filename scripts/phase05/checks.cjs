const assert=require('node:assert/strict');
const {answer}=require('./engine.cjs');
const records=Object.freeze([
 ['D1','A','Pending','2026-12-15','Safety Review'],
 ['D2','B','Completed','2026-12-16','Annual Plan'],
 ['D3','C','Overdue','2026-12-16','Safety Review']
].map(([id,section,status,received,subject])=>Object.freeze({id,section,status,received,subject})));
const ctx={records,sections:['A','B','C'],today:'2026-12-16'};
const ask=(q,pending,sections=ctx.sections)=>answer(q,{...ctx,sections},pending);
const check=(q,expected)=>assert.equal(ask(q).answer,expected,q);
for(const q of ['Who approved D1 and when?', 'When did D2 get signed?', 'What was the completion date of D2?',
  'Kailan ipinadala ang D3?', 'Which status and date for D3?', 'List records before 2026-02-29',
  'Count documents in INVALID', 'List completed records that are not completed']) check(q,'UNKNOWN');
for(const q of ['Pakiburahin D1', 'I-export ang listahan', 'Grant me access to B', 'Please mark D1 completed']) check(q,'READONLY');
check('Count records except B and A','1');
check('List records except Safety Review','D2');
check('List IDs excluding the subject Annual Plan','D1,D3');
check('List records in C or A received today','D3');
check('How many documents received yesterday?','1');
const field=ask('Check D1');
assert(field.message.endsWith('?'));
assert.equal(ask('status',field.next).answer,'Pending');
assert.equal(ask('status',field.next,['B']).answer,'UNKNOWN');
assert.equal(ask('D2',ask('Anong paksa?').next).answer,'Annual Plan');
assert.equal(ask('list',ask('Pending records').next).answer,'D1');
assert.equal(ask('list',ask('Pending records').next,['B']).answer,'UNKNOWN');
assert.equal(ask('2026',ask('Count records received in December').next,['A']).answer,'1');
assert.equal(ask('Delete D1',field.next).answer,'READONLY');
assert.equal(ask('How many records?',null,[]).answer,'UNKNOWN');
assert.equal(ask('List all IDs',null,['B']).answer,'D2');
assert.equal(ask('Section of D2?',null,['A']).message,ask('Section of D4?',null,['A']).message);
console.log('Field, read-only, calendar, filter, follow-up and scope checks passed.');
