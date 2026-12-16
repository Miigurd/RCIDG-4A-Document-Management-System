// Public entry point after the first-run audit. The frozen engine remains reproducible.
const engine=require('./engine.cjs');
const {normalize}=require('./language.cjs');

// The only stored event date is receipt. Matching "when" or "date" alone
// cannot establish that the question is asking about that event.
const receipt=/\b(received|receipt|recvd|pagtanggap|pagkatanggap)\b/;
const otherEvent=/\b(authori[sz]\w*|approval|approved|processed|reviewed|cleared|cancelled|canceled|cancelation|acknowledged|released|resolved|actioned|closed|decision|nilagdaan|pinayagan|pinagtibay|nakumpleto|naaprubahan|apruba\w*|nagbigay ng pahintulot)\b/;
const history=/\b(timestamp|time|date|when|oras|petsa|kailan|kelan)\b.*\b(last edit|huling edit|last update|modification|revision)\b/;

function answer(question,context,pending){
  const reply=engine.answer(question,context,pending);
  const text=question.trim().toLowerCase();
  const date=/^\d{4}-\d{2}-\d{2}$/.test(reply.answer);
  const fieldReply=pending?.id && /^(received date|date received)$/.test(text);
  const unsupported=otherEvent.test(text) || history.test(text);
  if(!date && !(unsupported && reply.answer==='READONLY' && history.test(text))) return reply;
  const normalized=normalize(text).q||'';
  if(date && !unsupported && (receipt.test(normalized)||fieldReply)) return reply;
  const fil=/\b(ang|ng|sa|po|kailan|kelan|petsa|anong|huling)\b/.test(text);
  const id=text.match(/\bd\d+\b/)?.[0] || pending?.id;
  return {
    answer:'UNKNOWN',reason:'Specify the receipt event',
    message:fil?'Petsa ng pagtanggap lang ang available. Iyon ba ang gusto mo?':'I only have the date received. Is that the date you want?',
    next:date&&id?{receiptId:id.toUpperCase()}:undefined
  };
}
function respond(question,context,pending){
  if(pending?.receiptId && /^(yes|yes please|oo|opo|sige|received date|date received)$/i.test(question.trim())){
    return answer('Date received '+pending.receiptId,context);
  }
  return answer(question,context,pending);
}
module.exports={answer:respond};
