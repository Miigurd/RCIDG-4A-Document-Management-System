// Replay the synthetic Phase 0.5 suite against the packaged DMS rules.
// No database, LLM, model files, or network connection are required.
const assert = require('node:assert/strict');
const { answer } = require('../server/lib/assistant/assistant.cjs');
const { results } = require('./phase05/first.json');
const sets = {
  original: require('./phase01-cases.cjs').system.split('\n').slice(3),
  phase03: require('./phase03/questions.cjs').rows,
  phase04: require('./phase04/unseen.cjs').rows,
  fresh: require('./phase05/fresh.cjs').rows,
};
const norm = value => value.trim().toLowerCase().replace(/\.$/, '').split(',').map(s => s.trim()).sort().join(',');
assert.equal(results.length, 350);
let correct = 0;
for (const test of results) {
  const records = sets[test.name].map(line => {
    const [id, section, status, received, subject] = line.split('|');
    return { id, section, status, received, subject };
  });
  const sections = test.group === 'restricted' ? ['ADM'] : [...new Set(records.map(r => r.section))];
  const reply = answer(test.q, { records, sections, today: '2026-12-16' });
  if (norm(reply.answer) === norm(test.expected)) {
    correct++;
  } else {
    console.log(test.name, test.num, reply.answer, test.q);
    assert(!test.pass, 'Regression on a previously passing question');
    assert(['UNKNOWN', 'OUTSIDE', 'READONLY'].includes(reply.answer), 'Incorrect factual answer');
  }
}
console.log(correct + '/' + results.length + ' matches');
assert(correct >= 339);
