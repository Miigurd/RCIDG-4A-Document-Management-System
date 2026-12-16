// Phase 0.2 experiment only. Callers supply already-authorized synthetic rows.
const prompt = `Classify a bilingual English/Filipino DMS question. Return just one uppercase operation code, never a value or explanation. No rows are provided.
STATUS: status or katayuan of one record, including a choice of states
SECTION: section or seksyon of one record
SUBJECT: topic or paksa of one record
DATE: when received, kailan natanggap, date of one record
LIST: request for matching IDs
COUNT: number of records (how many, ilan, ilang)
DISTINCT: number of unique sections
UNKNOWN: request for unavailable fields
OUTSIDE: unrelated question
READONLY: request to create, update or delete data
An ID can be missing. Still classify the requested operation.`;

function parseRows(system) {
  return system.split('\n').slice(3).map(line=>{
    const [id,section,status,received,subject]=line.split('|');
    return {id,section,status,received,subject};
  });
}
const fields = new Map([['STATUS','status'],['SECTION','section'],['DATE','received'],['SUBJECT','subject']]);
const months='january february march april may june july august september october november december'.split(' ');
const filipino='enero pebrero marso abril mayo hunyo hulyo agosto setyembre oktubre nobyembre disyembre'.split(' ');
const pad=n=>String(n).padStart(2,'0');
function dates(q){
  const year=q.match(/\b(20\d\d)\b/)?.[1];
  const parts=[];
  for(const m of q.matchAll(/\b(20\d\d-\d\d-\d\d)|\b([a-z]+)(?:\s+(\d{1,2})\b)?/g)){
    if(m[1]) {parts.push(m[1]); continue;}
    const month=Math.max(months.indexOf(m[2]),filipino.indexOf(m[2]))+1;
    if(month && !year) return null;
    if(month) parts.push(year+'-'+pad(month)+(m[3]?'-'+pad(m[3]):''));
  }
  if(parts.length===2 && /\b(through|to|hanggang)\b/.test(q))
    return d=>d>=parts[0] && d<=parts[1];
  if(parts.length>1) return null;
  if(!parts.length) return year ? d=>d.startsWith(year) : ()=>true;
  if(/\b(before|bago)\b/.test(q)) return d=>d<parts[0];
  if(/\b(after|pagkatapos)\b/.test(q)) return d=>d>parts[0];
  return d=>d.startsWith(parts[0]);
}
function plan(question, rows){
  const q=question.toLowerCase();
  const ids=q.match(/\bd\d+\b/g) || [];
  if(/\b(delete|remove|edit|update|create|add|change|burahin|baguhin|palitan|alisin|idagdag)\b/.test(q))
    return {op:'READONLY'};
  if(ids.length>1) return {op:'UNKNOWN'};
  if(ids.length){
    const id=ids[0].toUpperCase();
    if(/\b(sender|owner|from|nagpadala)\b/.test(q)) return {op:'UNKNOWN'};
    const hints=[
      ['STATUS',/\b(status|katayuan|pending|completed|overdue)\b/],
      ['SECTION',/\b(section|seksyon)\b/],
      ['SUBJECT',/\b(subject|paksa|topic)\b/],
      ['DATE',/\b(kailan|when|date|petsa)\b/]
    ].filter(([,pattern])=>pattern.test(q));
    if(hints.length>1) return {op:'UNKNOWN'};
    return {id,op:hints[0]?.[0]};
  }
  const count=/\b(how many|count|ilan|ilang|bilang)\b/.test(q);
  const list=/\b(ids?|list|ilista)\b/.test(q);
  const words=new Set(q.match(/[a-z]+/g));
  const matches=field=>[...new Set(rows.map(r=>r[field]))].filter(v=>words.has(v.toLowerCase()));
  const sections=matches('section'), states=matches('status');
  // Do not silently drop an unrecognized section from a scoped count/list.
  const requested=question.match(/\b(?:[Ii]n|[Ss]a|[Nn]g|[Ff]or|[Ff]rom) ([A-Z]{2,})\b/)?.[1];
  if(requested && !/^IDS?$/.test(requested) && !sections.includes(requested)) return {op:'UNKNOWN'};
  const named=q.match(/\b(?:subject|paksang?|topic)\s+([a-z]+)/)?.[1];
  const subjects=named?[named]:matches('subject').map(s=>s.toLowerCase());
  if(!sections.length && !states.length && !subjects.length &&
     !/\b(records?|documents?|dokumento(?:ng)?|sections?|natanggap|received|ids?)\b/.test(q))
    return {op:'OUTSIDE'};
  const date=dates(q.replace(/\bmay\s+(?=paksang?\b)/g,""));
  if(!date || sections.length>1 || states.length>1 || subjects.length>1) return {op:'UNKNOWN'};
  const negate=/\b(not|hindi|except)\b/.test(q);
  const op=count?(/\b(distinct|unique)\b/.test(q)?'DISTINCT':'COUNT'):list?'LIST':undefined;
  return {op,filter:r=>(!sections.length || sections.includes(r.section)) &&
    (!states.length || states.includes(r.status)!==negate) &&
    (!subjects.length || subjects.includes(r.subject.toLowerCase())) && date(r.received)};
}
function execute(rows,plan,op){
  if(op==='READONLY' || op==='OUTSIDE') return op;
  if(plan.id && fields.has(op)) return rows.find(r=>r.id===plan.id)?.[fields.get(op)] ?? 'UNKNOWN';
  if(!plan.filter) return 'UNKNOWN';
  const subset=rows.filter(plan.filter);
  if(op==='DISTINCT') return String(new Set(subset.map(r=>r.section)).size);
  if(op==='COUNT') return String(subset.length);
  if(op==='LIST') return subset.map(r=>r.id).join(',') || 'UNKNOWN';
  return 'UNKNOWN';
}
function answer(question,rows,raw){
  const proposal=raw.trim().toUpperCase();
  const p=plan(question,rows);
  // Explicit cues and denials take priority. Only compatible operations can fill a gap.
  const compatible=p.id?fields.has(proposal):p.filter && ['LIST','COUNT'].includes(proposal);
  const op=p.op || (compatible?proposal:'UNKNOWN');
  const decision=p.op?(op===proposal?'agreed':'override'):(compatible?'model':'abstain');
  return {proposal,op,decision,answer:execute(rows,p,op),rulesOnly:execute(rows,p,p.op)};
}
// Offline diagnostic for the model's choice alone, retaining the same filter parser.
function modelChoice(question,rows,proposal){
  return execute(rows,plan(question,rows),proposal);
}
module.exports={prompt,parseRows,answer,modelChoice};
