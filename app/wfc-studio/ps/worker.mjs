import {makeCatalogue} from './geometry.mjs';
import {Solver} from './solver.mjs';
let solver;
self.onmessage=({data:m})=>{try{if(m.type==='init'){solver=new Solver(makeCatalogue(m.raw),m.dims,m.seed,m.profile,m.preferences);}else if(m.type==='advance'){const until=performance.now()+8;let n=0;do{if(!solver.step())break;n++;}while(n<m.count&&performance.now()<until);}postMessage({type:'snapshot',snapshot:solver.snapshot()});}catch(e){postMessage({type:'error',message:e.message});}};

