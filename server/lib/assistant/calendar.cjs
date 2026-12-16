// Manila civil dates are ISO strings. UTC arithmetic avoids host time zone drift.
const day=86400000;
const iso=t=>new Date(t).toISOString().slice(0,10);
const months=new Map();
for(const names of ['january february march april may june july august september october november december',
  'enero pebrero marso abril mayo hunyo hulyo agosto setyembre oktubre nobyembre disyembre',
  'ene peb mar abr may hun hul ago set okt nob dis']){
  names.split(' ').forEach((v,i)=>{months.set(v,i);months.set(v.slice(0,3),i);});
}
months.set('sept',8);
const named=new RegExp('\\b('+[...months.keys()].join('|')+')\\b(?:\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b)?(?:\\s+(20\\d\\d)\\b)?','g');
function calendar(text,today){
  const now=Date.parse(today),week=now-((new Date(now).getUTCDay()+6)%7)*day;
  const ranges=[];
  const period=(start,end)=>{ranges.push([iso(start),iso(end)]);return ' @ ';};
  const month=(y,m)=>period(Date.UTC(y,m,1),Date.UTC(y,m+1,1)-day);
  const exact=(y,m,d)=>{
    const t=Date.UTC(y,m,d);
    if(new Date(t).getUTCMonth()!==m || d<1 || m<0 || m>11) return ' invalid ';
    return period(t,t);
  };
  let q=text.replace(/\b(?:the )?(?:last|past) (\d+|seven|thirty) (?:calendar )?days(?: including today)?\b/g,(_,n)=>{
    const count=Number(n)||({seven:7,thirty:30})[n];
    return count>0 && count<=3660?period(now-(count-1)*day,now):' invalid ';
  });
  const [year,m]=today.split('-').map(Number);
  for(const [re,fn] of [
    [/\b(today|ngayon(?:g araw)?|this day)\b/g,()=>period(now,now)],
    [/\b(yesterday|kahapon)\b/g,()=>period(now-day,now-day)],
    [/\b(last week|nakaraang linggo|noong isang linggo)(?: lunes hanggang linggo)?\b/g,()=>period(week-7*day,week-day)],
    [/\b(this week|ngayong linggo)\b/g,()=>period(week,now)],
    [/\b(last month|nakaraang buwan|noong isang buwan)\b/g,()=>month(year,m-2)],
    [/\b(this month|ngayong buwan|current month)\b/g,()=>period(Date.UTC(year,m-1,1),now)],
    [/\b(last year|nakaraang taon)\b/g,()=>period(Date.UTC(year-1,0,1),Date.UTC(year,0,1)-day)],
    [/\b(this year|ngayong taon)\b/g,()=>period(Date.UTC(year,0,1),now)]
  ].reverse()) q=q.replace(re,fn);
  q=q.replace(/\b(first|second) half of ([a-z]+) (20\d\d)\b/g,(_,half,name,y)=>{
    const m=months.get(name);
    if(m===undefined) return ' invalid ';
    return half==='first'?period(Date.UTC(+y,m,1),Date.UTC(+y,m,15))
      :period(Date.UTC(+y,m,16),Date.UTC(+y,m+1,1)-day);
  });
  const years=q.match(/\b20\d\d\b/g)||[];
  q=q.replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g,(_,y,m,d)=>exact(+y,m-1,+d))
     .replace(named,(_,name,d,y)=>{
       const yr=Number(y || (years.length===1 && years[0]));
       if(!yr) return ' invalid ';
       return d?exact(yr,months.get(name),+d):month(yr,months.get(name));
     }).replace(/\b(20\d\d)\b/g,(_,y)=>period(Date.UTC(+y,0,1),Date.UTC(+y+1,0,1)-day));
  if(/\binvalid\b|\d/.test(q)) return null;
  if(!ranges.length) return {q,accept:()=>true};
  let [[from,to]]=ranges;
  if(ranges.length===2 && /@ (?:to|through|and|hanggang|-) @/.test(q.replace(/\s+/g,' ')) &&
      (!/@\s+and\s+@/.test(q) || /\bbetween\b/.test(q))){
    to=ranges[1][1];
    if(from>to) return null;
    q=q.replace(/@\s+(?:to|through|and|hanggang|-)\s+@/,'@');
  }else if(ranges.length!==1) return null;
  let accept=d=>d>=from && d<=to;
  for(const [re,fn] of [
    [/\b(on or before|through|until|hanggang|by)\s+@/,d=>d<=to],
    [/\b(on or after|since|mula(?: noong)?)\s+@/,d=>d>=from],
    [/\b(before|bago ang|bago|earlier than)\s+@/,d=>d<from],
    [/\b(after|matapos ang|pagkatapos ng|later than)\s+@/,d=>d>to]
  ]) if(re.test(q)){accept=fn;q=q.replace(re,' ');break;}
  return {q:q.replace('@',' '),accept};
}
module.exports=calendar;
