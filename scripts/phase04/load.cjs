// Isolated Node preload. The frozen historical runner reads its inputs from
// these two modules. Substitute only this process's in-memory exports.
const {data,known,fresh,today}=require('./suite.cjs');
const engine=require('./engine.cjs');
const name=process.argv[6];
if(![...known,...fresh].includes(name) || process.argv[4]!=='llama' || process.argv[5]!=='hybrid')
  throw Error('Expected llama hybrid followed by a suite name');
const selected=data(name);
const old=require('../phase01-cases.cjs');
const previous=require('../phase02-hybrid.cjs');
Object.assign(old,selected);
previous.answer=(q,rows,proposal)=>engine.answer(q,rows,proposal,today);
