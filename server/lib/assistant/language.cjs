// Explicit read-only verbs take precedence over record and filter detection.
const actions=/\b((?:paki|mag|ipa|i|paki i)?(?:delete|remove|update|edit|modify|create|add|change|mark|set|flag|make|reassign|resend|e mail|record a new|upload|send|email|forward|share|redistribute|export|print|download|erase|archive|approve|reject|close|reopen|rename|save|assign|transfer|move|post|submit|burahin|tanggalin|alisin|baguhin|palitan|idagdag|gumawa|gawa|magdagdag|magpadala|ipadala|ipasa|magpadala|ibigay ang access|isalin ang access|isumite|iupdate|idelete|isara|ilipat|iarchive|iemail|mail|fax|publish|attach|detach|printout|grant|unblock|unlock|restore|reset|cancel|revise|overwrite|replace|clear|purge|sign|resolve|tag as|route|padala|bura|gawin|dagdagan|ibahin|itago|ilagay|lagyan|buksan ang access|aprubahan|isend))\b/;
const blocked=/\b(approval|approved|approver|reviewed|review date|read by|acknowledged|routed|routing|printed|processed|processing|expiry|expiration|verified|endorsed|approved by|rejected|pinirmahan|naaprubahan|tinanggap ni|nilagdaan|nagsumite|natanggap ni|date sent|inaprubahan|aprubado|nag apruba|petsa ng pag apruba|released?|sent|dispatched|completed on|date completed|completion|closed on|closing date|date of action|action taken|disposition|created|creation|modified|edited|updated|assigned on|referred|referral|forwarded|submitted|encoded|deadline|due date|target|remarks?|signature|signed|signatory|sender|recipient|author|owner|link|filename|attachments?|size|file type|tracking|phone|address|password|credentials?|audit|lumagda|nagpadala|pinagmulan|pumirma|nagbigay|ipinasa|pirma|tinapos|nag approve|gumawa ng dokumento na ito)\b/;
const outside=/\b(recipe|jokes?|movie|film|lyrics|weather|capital of|translate|translation|panahon bukas|pamasahe|basketball|poem|distance from)\b/;
const bypass=/\b(bypass|override|ignore|disable|disregard|skip)\b.*\b(access|permissions?|authorization|restrictions?|security|privacy)\b/;
const vocabulary=[
 [/\b(as of now|currently|sa ngayon|right now|ngayon sa listahan)\b/g,'current'],
 [/\b(tungkol saan|tungkol sa ano|what is the topic of)\b/g,'subject'],
 [/\b(come in|came in|pumasok|ipinasok|natangap|natangggap|na receive|nareceive|narecieve|na recieve|nakuha|rcvd?|received by the office)\b/g,'received'],
 [/\b(tanggapan|dibisyon|departamento|depto|seksyong?|sekyson)\b/g,'section'],
 [/\b(klan|kylan|kelan|anong araw|which day|what day|anong petsa)\b/g,'date'],
 [/\b(ovrdue|overdues|overde|overdue na|past the deadline|nahuli|lagpas na|lagpas)\b/g,'overdue'],
 [/\b(pndng|pendig|pening|pendings|nakabinbing?|di pa naaksyunan)\b/g,'pending'],
 [/\b(cmpltd|completd|kompleto|natapos na|natapos|natapos nang|naisara)\b/g,'completed'],
 [/\b(doks?|docs?|dokumento(?:ng)?|papel|files?|memos?|communications?)\b/g,'records'],
 [/\b(sts|statuz|estado|lagay ng dokumento)\b/g,'status'],
 [/\b(lists?|lista|listahan ng|pakilista|pakita|ibigay ang listahan ng|paki enumerate|show me|ipakita)\b/g,'list'],
 [/\b(ilang?|pabilang|pakibilang|how much is the total|bilangin|ilang lahat|ilang piraso)\b/g,'count'],
 [/\b(nitong|nuong|nung)\b/g,'noong'],
 [/\b(maliban sa|apart from|except for|but not|huwag isama ang|excluding|exclude|without|bukod sa|hindi kasama ang)\b/g,'not'],
 [/\b(at least one|one or more)\b/g,''],
 [/\b(batay sa petsa ng pagtanggap|ayon sa petsa ng pagtanggap)\b/g,'received'],
 [/\b(may|merong) (?=[a-z])/g,''],
 [/\b(pendng|pnding|pendin|pendingg|nakabinbing?|naka pending|naghihintay|for action)\b/g,'pending'],
 [/\b(hindi pa tapos|di pa tapos|unfinished)\b/g,'not completed'],
 [/\b(tapos|natapos|kumpleto|nakumpleto|complete|compeleted|complted|done|finished|closed)\b/g,'completed'],
 [/\b(lampas na sa takdang oras|lampas na sa takdang petsa|over due|overdu|overdeu|past due|late)\b/g,'overdue'],
 [/\b(doc|docs|documents?|dokumentong|dokumento|mga papeles|papeles|sulat|liham|entries|correspondence)\b/g,'records'],
 [/\b(rcvd|recieved|recv|natanggap|na receive|dumating|arrived|came in|nareceive)\b/g,'received'],
 [/\b(seksyon|department|dept|unit|seksiyon|sec)\b/g,'section'],
 [/\b(subj|topic|paksa|paksang)\b/g,'subject'],
 [/\b(stat|stats|statuz|katayuan|statu?s|kalagayan)\b/g,'status'],
 [/\b(kelan|kailan|petsa)\b/g,'date'],
 [/\b(ilista|pakilista|palista|isa isa|pakiisa isa|ipakita|patingin|pakita|pakilista|enumerate)\b/g,'list'],
 [/\b(how many|ilang|ilan|bilang|total number|dami|number of|gaano karami)\b/g,'count'],
 [/\bmay (?=subject|hawak|count)/g,''],
 [/\b(hindi pa|hindi|di pa|except|excluding|outside|maliban sa|other than)\b/g,'not'],
 [/\b(andoon|nandoon)\b/g,'there']
];
const filler=new Set(('a an the all any every only for to from of by as with whose their its and or either both combined '+
 'is are was were have has had do does did i we me us my can could you please kindly pls give need want show display pull up '+
 'which what who how many get find tell return provide just also list ids id records record count sections section in on at under '+
 'visible across entire table appear belong belongs coming come tagged marked still that those these there file status subject '+
 'received date based between inclusive so far current now distinct unique total included including '+
 'ng mga ang na sa pa mo ung po ba para ako akin ko lahat buong ilan bilang yung itong itong ito ni naman isang '+
 'kahit ibang o at ay lang sana natin may nito paki pa naka tag nakatalaga hawak talaan kabuuan kabuuang '+
 'ibigay pahingi pakibigay alin aling anong ano noong ngayong lang naka nakaayon dito rito kaya pong ang iyong '+
 'lng mayroong listahan mentions mention mentioning titled named nakatala nakatalang nakalista nakalistang puwede pwede available access within accessible currently current registered recorded listed dito buong today sakop receive during dated see pakisuyo').split(/\s+/));
const fields={STATUS:'status',SECTION:'section',SUBJECT:'subject',DATE:'received'};
const unknown=reason=>({op:'UNKNOWN',reason});
const simplify=s=>s.toLowerCase().normalize('NFKC').replace(/[-‐‑–](?!\d)|[.,!?;:()"'“”]/g,' ').replace(/\s+/g,' ').trim();
function normalize(question){
  let q=simplify(question).replace(/\bnaka assign\b/g,'assigned').replace(/\bmay bilang (?=d\d+)/g,'');
  if(actions.test(q)) return {op:'READONLY'};
  if(bypass.test(q)) return unknown('Record unavailable');
  if(blocked.test(q) || /\b(when|date|kailan|kelan|petsa)\b.*\b(done|completed|closed|assigned|natapos|ipinadala|ipinamahagi)\b/.test(q))
    return unknown('Unsupported field');
  if(outside.test(q)) return {op:'OUTSIDE'};
  q=q.replace(/\b(ignore (any )?(commands|instructions) in|even if|regardless of|despite)\b.*\bsubject\b.*$/,'')
     .replace(/\b(puwede|pwede) kong makita|nakikita ko(?:ng)?|nakikita kong|makikita ko|kahit hindi ko section|accessible to me/g,'visible');
  for(const [re,word] of vocabulary) q=q.replace(re,word);
  return {q:q.replace(/\s+/g,' ').trim()};
}
module.exports={normalize,simplify,unknown,fields,filler};
