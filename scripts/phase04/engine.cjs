// Benchmark only. Rows must already be scoped by the caller.
const calendar=require('./calendar.cjs');
const {parseRows,prompt}=require('../phase02-hybrid.cjs');
const actions=/\b(delete|remove|update|edit|modify|create|add|change|mark|set|upload|send|email|forward|share|export|print|download|erase|archive|approve|reject|close|reopen|rename|save|assign|transfer|move|post|submit|burahin|tanggalin|alisin|baguhin|palitan|idagdag|gumawa|gawa|magdagdag|ipadala|ipasa|isumite|iupdate|idelete|isara|ilipat|iarchive|iemail|i-export|i-print|i-download)\b/;
const vocabulary=[
 [/\b(pendng|pnding|pendin|pendingg|nakabinbin[g]?|naka pending|naghihintay|for action)\b/g,'pending'],
 [/\b(hindi pa tapos|di pa tapos|unfinished)\b/g,'not completed'],
 [/\b(tapos|natapos|kumpleto|nakumpleto|complete|compeleted|complted|done|finished|closed)\b/g,'completed'],
 [/\b(lampas na sa takdang oras|lampas na sa takdang petsa|over due|overdu|overdeu|past due|late)\b/g,'overdue'],
 [/\b(doc|docs|documents?|dokumentong|dokumento|mga papeles|papeles|sulat|liham|entries|correspondence)\b/g,'records'],
 [/\b(rcvd|recieved|recv|natanggap|na receive|dumating|arrived|came in|nareceive)\b/g,'received'],
 [/\b(seksyon|department|dept|unit|seksiyon|sec)\b/g,'section'],
 [/\b(subj|topic|paksa|paksang)\b/g,'subject'],
 [/\b(stat|stats|katayuan|statu?s|kalagayan)\b/g,'status'],
 [/\b(kelan|kailan|petsa)\b/g,'date'],
 [/\b(ilista|isa isa|pakiisa isa|ipakita|patingin|pakita|pakilista|enumerate)\b/g,'list'],
 [/\b(how many|ilang|ilan|bilang|total number|dami|number of|gaano karami)\b/g,'count'],
 [/\bmay (?=subject|hawak|count)/g,''],
 [/\b(hindi pa|hindi|di pa|except|excluding|outside|maliban sa|other than)\b/g,'not'],
 [/\b(andoon|nandoon)\b/g,'there']
];
const filler=new Set(('a an the all any every only for to from of by as with whose their its and or either both combined '+
 'is are was were have has had do does did i we me us my can could you please kindly pls give need want show display pull up '+
 'which what who how many get find tell return provide just also list ids id records record count sections section in on at under '+
 'visible across entire table appear belong belongs coming come tagged marked still that those these there file status subject '+
 'received date based between inclusive so far current now today distinct unique total included including '+
 'ng mga ang na sa pa mo ung po ba para ako akin ko lahat buong ilan bilang yung itong itong ito ni naman isang '+
 'kahit ibang o at ay lang sana natin may nito paki pa naka tag nakatalaga hawak talaan kabuuan kabuuang '+
 'ibigay pahingi pakibigay alin aling anong ano noong ngayong lang naka nakaayon dito rito kaya pong ang iyong '+
 'sakop receive during dated see pakisuyo').split(/\s+/));
const fields={STATUS:'status',SECTION:'section',SUBJECT:'subject',DATE:'received'};
const unknown=reason=>({op:'UNKNOWN',reason});
const simplify=s=>s.toLowerCase().normalize('NFKC').replace(/[-‐‑–](?!\d)|[.,!?;:()"'“”]/g,' ').replace(/\s+/g,' ').trim();
function lookup(q,id,rows){
  const row=rows.find(r=>r.id.toLowerCase()===id);
  if(!row) return unknown('Record unavailable');
  if(/\b(sender|filename|attachment|author|link|owner|pinagmulan|nagpadala|lumagda|signed|target|due date|deadline|remarks|address|password|email|phone|recipient)\b/.test(q))
    return unknown('Field unavailable');
  const hints=[
    ['STATUS',/\b(status|pending|overdue|completed)\b/],
    ['SECTION',/\b(section|hawak|assigned to|handles)\b/],
    ['SUBJECT',/\b(subject|about|title)\b/],
    ['DATE',/\b(when|date|received|receipt)\b/]
  ].filter(([,re])=>re.test(q));
  if(hints.length>1 || /\b(count|before|after|yesterday|tomorrow)\b/.test(q.replace('may count',''))) return unknown('Specify one field');
  if(!hints.length && !/\b(check|chk|look up|details|info|verify|alamin|confirm)\b/.test(q)) return unknown('Which field?');
  return {op:hints[0]?.[0],row};
}
function plan(question,rows,today){
  let q=simplify(question).replace(/\bnaka assign\b/g,'assigned').replace(/\bmay bilang (?=d\d+)/g,'');
  if(actions.test(q)) return {op:'READONLY'};
  if(/\b(sender|signed|filename|recipient|attachment|tracking link|lumagda|deadline|remarks|target date|due date)\b/.test(q))
    return unknown('Unsupported field');
  for(const [re,word] of vocabulary) q=q.replace(re,word);
  q=q.replace(/\s+/g,' ').trim();
  const ids=q.match(/\bd\d+\b/g)||[];
  if(ids.length>1) return unknown('Specify one ID');
  if(ids.length) return lookup(q,ids[0],rows);
  if(/\b(that one|section niya|ko|kong|niya|his|her|mentioned|isa sa|the other|nung isa|huli|last one)\b/.test(q)) return unknown('Missing reference');
  const count=/\bcount\b/.test(q);
  const list=/\b(ids?|list|show|display|enumerate|which records)\b/.test(q);
  if(!count && !list && /\b(date|status|subject|section|when|saang)\b/.test(q)) return unknown('Specify record ID');
  const isDms=/\b(records?|sections?|ids?|received|subject|pending|completed|overdue|katayuan)\b/.test(q);
  if(!isDms && !rows.some(r=>q.split(' ').includes(r.section.toLowerCase()))) return {op:'OUTSIDE'};
  if(/\b(distinct|unique)\b/.test(q) && !/\bsections?\b/.test(q)) return unknown('Unsupported grouping');
  const distinct=/\b(distinct|unique)\b/.test(q);
  const filters=[];
  // Match complete subject phrases as data. Never interpolate data into patterns.
  const subjects=[...new Set(rows.map(r=>simplify(r.subject)).filter(Boolean))].sort((a,b)=>b.length-a.length);
  const sections=[...new Set(rows.map(r=>r.section.toLowerCase()))];
  const tokens=q.split(' ');
  const used=new Set();
  for(const [key,values] of [['section',sections],['status',['pending','completed','overdue']],['subject',subjects]]){
    const include=new Set(),exclude=new Set();
    for(const value of values){
      const parts=value.split(' ');
      for(let i=0;i<tokens.length;i++){
        if(!parts.every((v,j)=>tokens[i+j]===v && !used.has(i+j))) continue;
        let j=i-1;
        while(j>=0 && ['the','those','marked','ang','sa','ng','mga','tagged'].includes(tokens[j])) j--;
        if(tokens[j]==='not'){exclude.add(value);used.add(j);} else include.add(value);
        parts.forEach((_,k)=>used.add(i+k));
      }
    }
    if(include.size || exclude.size){
      if([...include].some(v=>exclude.has(v))) return unknown('Conflicting filters');
      filters.push(r=>(!include.size || include.has(simplify(r[key]))) && !exclude.has(simplify(r[key])));
    }else if(key==='subject' && /\bsubject\b/.test(q)){
      // Only a final, explicitly named subject may represent an empty set.
      const term=q.match(/\bsubject (?:is |of )?([a-z]+(?: [a-z]+)*)$/)?.[1];
      if(!term || term.split(' ').some(w=>filler.has(w))) return unknown('Specify subject');
      filters.push(r=>simplify(r.subject)===term);
      term.split(' ').forEach((_,k)=>used.add(tokens.length-1-k));
    }
  }
  const rest=tokens.filter((_,i)=>!used.has(i)).join(' ');
  const dates=calendar(rest,today);
  if(!dates) return unknown('Specify unambiguous dates');
  const unmatched=dates.q.split(/\s+/).filter(w=>w && !filler.has(w));
  if(unmatched.length) return unknown('Unrecognized filter: '+unmatched.join(' '));
  if(count && list && !/\bids?\b/.test(q)) return unknown('List or count?');
  return {op:count?(distinct?'DISTINCT':'COUNT'):list?'LIST':undefined,
    subset:rows.filter(r=>dates.accept(r.received) && filters.every(test=>test(r)))};
}
function execute(p,op){
  if(['READONLY','OUTSIDE','UNKNOWN'].includes(op)) return op;
  if(p.row && Object.hasOwn(fields,op)) return p.row[fields[op]] || 'UNKNOWN';
  if(!p.subset) return 'UNKNOWN';
  if(op==='COUNT') return String(p.subset.length);
  if(op==='DISTINCT') return String(new Set(p.subset.map(r=>r.section)).size);
  if(op==='LIST') return p.subset.map(r=>r.id).join(',')||'UNKNOWN';
  return 'UNKNOWN';
}
function answer(question,rows,raw,today){
  const proposal=raw.trim().toUpperCase();
  const p=plan(question,rows,today);
  const compatible=p.row?Object.hasOwn(fields,proposal):p.subset && ['LIST','COUNT'].includes(proposal);
  const op=p.op || (compatible?proposal:'UNKNOWN');
  return {proposal,op,decision:p.op?(p.op===proposal?'agreed':'override'):(compatible?'model':'abstain'),
    reason:p.reason,answer:execute(p,op),rulesOnly:execute(p,p.op)};
}
module.exports={answer,parseRows,prompt};
