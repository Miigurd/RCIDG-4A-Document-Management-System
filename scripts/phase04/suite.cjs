const old=require('../phase01-cases.cjs');
const previous=require('../phase03/questions.cjs');
const {parseRows}=require('./engine.cjs');
function data(name){
  if(name==='original') return {system:old.system,cases:old.cases};
  const restricted=name.endsWith('-adm');
  const {rows,groups}=name.startsWith('previous')?previous:require('./unseen.cjs');
  const visible=rows.filter(line=>!restricted||line.split('|')[1]==='ADM');
  const system=[...old.system.split('\n').slice(0,3),...visible].join('\n');
  const cases=Object.entries(groups).filter(([k])=>(k==='restricted')===restricted)
    .flatMap(([group,items])=>items.map(row=>({group,row})));
  return {system,cases};
}
module.exports={data,known:['original','previous','previous-adm'],fresh:['new','new-adm'],today:'2026-12-16'};
if(require.main===module){
  const {answer}=require('./engine.cjs');
  for(const name of module.exports.known){
    const {system,cases}=data(name);
    for(const {row:[,q,expected]} of cases){
      const result=answer(q,parseRows(system),'',module.exports.today);
      if(result.answer!==expected) console.log(q,'=>',result.answer,'expected',expected,result.reason||'');
    }
  }
}
