const { randomUUID } = require('node:crypto');
const { answer } = require('./assistant.cjs');

const manila = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
});
const missing = { type: 'UNKNOWN', message: 'No matching record was found in your accessible records. Please check the control number.' };
const limit = 10;

function guidance(question, role) {
  if (/^(help|tulong|what can you do)\??$/i.test(question))
    return 'Ask for counts, pending or overdue lists, or the status, section, subject or received date of a control number. I search your accessible records, regardless of table filters.';
  if (!/^(how (do|can) i|how to|paano|where (can|do) i)\b/i.test(question)) return null;
  if (/\b(delete|send|export|share|remove|approve)\b/i.test(question)) return null;
  if (/\b(add|register|create|new record|magdagdag)\b/i.test(question))
    return role === 'VIEWER' ? 'Your viewer account can only read records.' :
      'Open a records table and choose + New Record. Complete the required fields and save the record.';
  if (/\b(search|find|look up|hanapin)\b/i.test(question))
    return 'Use Search records above the table. Enter ctrl: followed by the control number or subject: followed by a keyword. Clear All resets the filters.';
  return null;
}

// Resolve control numbers against the authorized rows only. Never fall back to
// another user's record or silently pick the first ambiguous control number.
function resolveControl(question, rows) {
  const lower = question.toLowerCase();
  const hits = [];
  for (const row of rows) {
    for (const number of [row.mcCtrlNo, row.sectionCtrlNo]) {
      const value = number?.trim().toLowerCase();
      if (!value || !/\d/.test(value)) continue;
      const start = lower.indexOf(value);
      if (start < 0 || /[\w/-]/.test(lower[start - 1] || '') ||
          /[\w/-]/.test(lower[start + value.length] || '')) continue;
      hits.push({ row, start, end: start + value.length });
    }
  }
  if (!hits.length) return /\b\w+-\w+-\d{4,}/.test(question) ? null : question;
  if (new Set(hits.map(hit => hit.row.id)).size > 1) return null;
  const {row,start,end} = hits[0];
  const input = question.slice(0,start) + 'D' + row.id + question.slice(end);
  return input.replace(/\b(?:mc |section )?(?:control|ctrl) (?:no|number)\.?\s*(?=D\d+)/gi, '');
}

function describe(result) {
  const { operation, matches, message } = result;
  if (!operation) return { type: result.answer, message };
  const references = matches.slice(0, limit).map(row => ({
    id: row.key, control: row.control, section: row.section, status: row.status,
  }));
  const count = matches.length;
  const noun = count === 1 ? 'record' : 'records';
  const labels = { STATUS: 'Status', SUBJECT: 'Subject', DATE: 'Date received', SECTION: 'Section' };
  let text = labels[operation] + ' · ' + message;
  if (operation === 'DISTINCT') text = message + ' matching section' + (message === '1' ? '' : 's') + '.';
  if (operation === 'COUNT' || operation === 'LIST') text = count + ' matching ' + noun + '.';
  return { type: operation, message: text, references, total: count };
}

function createHandler({read, audit, sections}) {
  const turns = new Map();
  function remember(user, next) {
    if (!next) return undefined;
    if (turns.size >= 500) {
      const oldest = turns.keys().next().value;
      clearTimeout(turns.get(oldest).timer);
      turns.delete(oldest);
    }
    const id = randomUUID();
    const timer = setTimeout(() => turns.delete(id), 300000);
    timer.unref();
    turns.set(id, { userId: user.id, session: user.sid, timer, expires: Date.now() + 300000, next });
    return id;
  }

  return async (req, res) => {
    const {user,body} = req;
    if (!body || typeof body.question !== 'string' || !body.question.trim() || body.question.length > 300 ||
        Object.keys(body).some(k => k !== 'question' && k !== 'turn') || Object.keys(req.query).length ||
        (body.turn !== undefined && (typeof body.turn !== 'string' || body.turn.length !== 36))) {
      return res.status(400).json({ error: 'Send a question of 1–300 characters.' });
    }
    const allowed = user.role === 'SECTION' ? user.sections.filter(s=>sections.includes(s)) : sections;
    if (!allowed.length) return res.status(403).json({error:'No assigned sections.'});
    const prior = turns.get(body.turn);
    if (body.turn) {
      if (!prior || prior.expires <= Date.now() || prior.userId !== user.id || prior.session !== user.sid)
        return res.status(409).json({error:'This follow-up has expired. Please ask the full question again.'});
      clearTimeout(prior.timer);
      turns.delete(body.turn);
    }
    const question = body.question.trim();
    const help = guidance(question, user.role);
    if (help) {
      await audit(user, 'HELP');
      return res.json({type:'HELP', message:help});
    }
    const rows = await read(req);
    const input = resolveControl(question,rows);
    const records = rows.map(row => ({
      key: row.id, id: 'D'+row.id, control: row.mcCtrlNo, section: row.section,
      subject: row.subjectText || '', status: row.status || 'Pending', received: row.dateReceived || '',
    }));
    const scope = user.role === 'SECTION' ? allowed : [...new Set([...allowed,...rows.map(row=>row.section)])];
    const result = input && answer(input, {records,sections:scope,today:manila.format(new Date())}, prior?.next);
    const response = !result || result.reason === 'Record unavailable' ? missing : describe(result);
    await audit(user, response.type);
    return res.json({...response,turn:remember(user,result?.next)});
  };
}

module.exports = {createHandler};
