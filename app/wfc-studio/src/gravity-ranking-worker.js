import {assessOutcome} from './gravity-ranking.js';
self.onmessage=async({data})=>{
 if(data.type!=='rank')return;
 const rows=[];
 for(let index=0;index<data.outcomes.length;index++){
  self.postMessage({type:'progress',index,total:data.outcomes.length,seed:data.outcomes[index].seed});
  try{rows.push({...assessOutcome(data.outcomes[index],data.parameters),index});}
  catch(error){rows.push({valid:false,index,seed:data.outcomes[index].seed,reason:error.message});}
  self.postMessage({type:'candidate',row:rows.at(-1)});await new Promise(resolve=>setTimeout(resolve,0));
 }
 rows.sort((a,b)=>Number(b.valid)-Number(a.valid)||(a.valid?a.score-b.score:a.index-b.index));
 self.postMessage({type:'ranked',rows,best:rows.find(row=>row.valid)||null,parameters:data.parameters});
};
