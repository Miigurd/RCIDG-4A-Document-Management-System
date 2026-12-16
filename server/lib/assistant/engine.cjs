// The caller supplies the authorized sections on every turn. Empty scope denies all.
const calendar=require('./calendar.cjs');
const {normalize,simplify,unknown,fields,filler}=require('./language.cjs');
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
  if(hints.length>1 || /\b(count|before|after|yesterday|tomorrow)\b/.test(q)) return unknown('Specify one field');
  if(hints[0]?.[0]==='DATE' && !/\b(received|receipt|date)\b/.test(q)) return unknown('Unsupported field');
  if(!hints.length) return {...unknown('Which field?'),id:row.id};
  return {op:hints[0][0],row};
}

function plan(question,rows,today,allowed){
  const parsed=normalize(question);
  if(parsed.op) return parsed;
  const q=parsed.q;
  const ids=q.match(/\bd\d+\b/g)||[];
  if(ids.length>1) return unknown('Specify one ID');
  if(ids.length) return lookup(q,ids[0],rows);
  if(/\b(that one|section niya|ko|kong|niya|his|her|mentioned|isa sa|the other|nung isa|huli|last one)\b/.test(q)) return unknown('Missing reference');
  const count=/\bcount\b/.test(q);
  const list=/\b(ids?|list|show|display|enumerate|which records)\b/.test(q);
  if(!count && !list && /\b(date|status|subject|section|when|saang)\b/.test(q)){
    const field=Object.keys(fields).find(k=>q.split(' ').includes(k.toLowerCase()));
    return {...unknown('Specify record ID'),field};
  }
  const isDms=/\b(records?|sections?|ids?|received|subject|pending|completed|overdue|katayuan)\b/.test(q);
  if(!isDms && !rows.some(r=>q.split(' ').includes(r.section.toLowerCase()))) return {op:'OUTSIDE'};
  if(/\b(distinct|unique)\b/.test(q) && !/\bsections?\b/.test(q)) return unknown('Unsupported grouping');
  const distinct=/\b(distinct|unique)\b/.test(q)||/\bcount (?:of )?sections\b/.test(q);
  if(!count && !list) return {...unknown('List or count?'),query:q};
  if(/\b(?:or|o) (?:not|except)\b/.test(q)) return unknown('Conflicting filters');
  const filters=[];
  // Match complete subject phrases as data. Never interpolate data into patterns.
  // Common words in a prompt must not become filters just because a document
  // happens to have that title (e.g. "Records" or "Today").
  const subjects=[...new Set(rows.map(r=>simplify(r.subject)).filter(s=>s && q.includes(s) &&
    (q.includes('subject') || !s.split(' ').every(w=>filler.has(w)||/^(today|yesterday|month|week|last|this)$/.test(w)))))]
    .sort((a,b)=>b.length-a.length);
  const sections=[...allowed].map(s=>s.toLowerCase());
  const tokens=q.split(' ');
  const used=new Set();
  for(const [key,values] of [['section',sections],['status',['pending','completed','overdue']],['subject',subjects]]){
    const include=new Set(),exclude=new Set();
    const excludedEnds=new Set();
    const phrases=values.map(value=>[value,value.split(' ')]);
    for(let i=0;i<tokens.length;i++){
      for(const [value,parts] of phrases){
        if(!parts.every((v,j)=>tokens[i+j]===v && !used.has(i+j))) continue;
        let j=i-1;
        while(j>=0 && ['the','those','marked','ang','sa','ng','mga','tagged','subject','section','status','with','a','of'].includes(tokens[j])) j--;
        // Consecutive alternatives in an exclusion share its polarity.
        const inherited=['and','or','at','o'].includes(tokens[j]) && excludedEnds.has(j-1);
        if(tokens[j]==='not'||inherited){
          exclude.add(value);
          excludedEnds.add(i+parts.length-1);
          if(!inherited) used.add(j);
        }else include.add(value);
        parts.forEach((_,k)=>used.add(i+k));
        break;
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
  if(!dates){
    const monthOnly=/\b(january|february|march|april|may|june|july|august|september|october|november|december|enero|pebrero|marso|abril|mayo|hunyo|hulyo|agosto|setyembre|oktubre|nobyembre|disyembre)$/;
    if(monthOnly.test(rest) && !/\d/.test(rest))return {...unknown('Missing year'),monthQuery:q};
    return unknown('Specify unambiguous dates');
  }
  const unmatched=dates.q.split(/\s+/).filter(w=>w && !filler.has(w));
  if(unmatched.length) return unknown('Unrecognized filter: '+unmatched.join(' '));
  if(count && list && !/\bids?\b/.test(q)) return unknown('List or count?');
  return {op:count?(distinct?'DISTINCT':'COUNT'):'LIST',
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

function clarify(p,fil){
  if(p.monthQuery) return fil?'Anong taon ang tinutukoy mo?':'Which year do you mean?';
  if(p.reason==='Specify one field') return fil?'Isang detalye muna. Ano ang gusto mong malaman?':'Which single field would you like to look up first?';
  if(p.id) return fil?'Alin ang kailangan mo, katayuan, seksyon, paksa o petsa ng pagtanggap?':'Which field do you need, status, section, subject or date received?';
  if(p.field || p.reason==='Missing reference') return fil?'Ano ang ID ng dokumento o seksyong tinutukoy mo?':'Which record ID or section do you mean?';
  if(p.reason?.includes('dates')) return fil?'Ano ang buong petsa o saklaw ng petsa, kasama ang taon?':'Which date or date range do you mean? Please include the year.';
  if(p.reason==='List or count?') return fil?'Listahan ba ng mga ID o bilang ng dokumento?':'Would you like the record IDs or the count?';
  if(p.reason==='Record unavailable') return fil?'Walang nakitang dokumento sa saklaw ng iyong access. Pakisuri ang ID.':'No matching record was found in your accessible records. Please check the ID.';
  if(p.reason==='Unsupported field'||p.reason==='Field unavailable')
    return fil?'Hindi available ang detalyeng iyon. Katayuan, seksyon, paksa o petsa ng pagtanggap ba ang kailangan mo?':'That detail is unavailable. Would status, section, subject or date received help?';
  if(p.reason==='empty') return fil?'Walang tugmang dokumento.':'No matching records.';
  return fil?'Pakilinaw ang seksyon, katayuan, paksa o petsa na gusto mong hanapin.':'Could you specify the section, status, subject or date to search for?';
}

function answer(question,{records,sections=[],today},pending){
  const allowed=new Set(sections);
  if(!allowed.size) return {answer:'UNKNOWN',reason:'No scope',message:'No records are available for this account.'};
  const rows=records.filter(r=>allowed.has(r.section));
  let input=question.trim();
  const fil=/\b(ang|mga|ng|ilan|ilang|po|paki|sa|ano|anong|kailan|ba|pa|niya|yung)\b/i.test(input);
  // A follow-up fills only one requested slot. Never carry records or scope across turns.
  if(pending?.field && /^d\d+$/i.test(input)) input=pending.field+' '+input;
  if(pending?.id && /^(status|section|subject|date|received date|date received|paksa|petsa|katayuan|seksyon)$/i.test(input))
    input=input+' '+pending.id;
  if(pending?.query && /^(list|count|bilang|lista|ids)$/i.test(input)) input=input+' '+pending.query;
  if(pending?.monthQuery && /^20\d\d$/.test(input)) input=pending.monthQuery+' '+input;
  const p=plan(input,rows,today,allowed);
  const result=execute(p,p.op);
  if(result==='UNKNOWN'){
    const next=p.id?{id:p.id}:p.field?{field:p.field}:p.query?{query:p.query}:p.monthQuery?{monthQuery:p.monthQuery}:undefined;
    return {answer:result,reason:p.reason||'empty',message:clarify(p.reason?p:{reason:'empty'},fil),next};
  }
  if(result==='READONLY') return {answer:result,message:fil?'Pagtingin lamang ang pinapayagan. Hindi ako makakapagbago o makakapagpadala ng dokumento.':'I can look up records only. I cannot change or send them.'};
  if(result==='OUTSIDE') return {answer:result,message:fil?'Mga dokumento sa DMS lang ang masasagot ko.':'I can help with DMS records only.'};
  return {answer:result,message:result,operation:p.op,matches:p.row?[p.row]:p.subset};
}
module.exports={answer};
