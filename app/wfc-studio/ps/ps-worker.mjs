import {SpringSystem} from './physics.mjs';
import {testCurrentShape} from './form-tests.mjs';
let system;
self.onmessage=({data:m})=>{
  try{
    if(m.type==='init'){
      system=new SpringSystem(m.graph,new Set(m.supports),m.params);
      postMessage({
        type:'state',
        state:system.snapshot(),
        topology:{
          ids:system.ids,
          fixed:Array.from(system.fixed),
          initial:Array.from(system.initial,v=>v*1000),
          initialResiduals:system.snapshot().residuals,
          initialMetrics:system.metrics,
          springs:system.springs.map(e=>[e.a,e.b]),
          chains:system.chains
        }
      });
    }else if(m.type==='advance'){
      const duration = m.duration || 25;
      const deadline = performance.now() + duration;
      let count = 0;
      do{
        if(!system.step()) break;
        count++;
      }while(count < m.count && performance.now() < deadline);
      postMessage({type:'state', state:system.snapshot(), stepsRun: count});
    }else if(m.type==='solve'){
      const maxSteps = m.maxSteps || 60000;
      const duration = m.duration || 250;
      const deadline = performance.now() + duration;
      let count = 0;
      do{
        if(!system.step()) break;
        count++;
      }while(count < maxSteps && !['Equilibrium reached','Unsupported','Unstable','Not converged'].includes(system.status) && performance.now() < deadline);
      const isDone = ['Equilibrium reached','Unsupported','Unstable','Not converged'].includes(system.status);
      postMessage({type:'state', state:system.snapshot(), stepsRun: count, done: isDone});
    }else if(m.type==='reset'){
      postMessage({type:'state',state:system.reset()});
    }else if(m.type==='export'){
      postMessage({type:'export',id:m.id,data:system.export()});
    }else if(m.type==='tolerance'){
      system.params.forceTolerance=m.value;
      system.consecutive=0;
      system.evaluate();
      system.status=system.unsupported.length?'Unsupported':'Ready';
      postMessage({type:'state',state:system.snapshot()});
    }else if(m.type==='test'){
      postMessage({type:'test',id:m.id,data:testCurrentShape(system,m.positions,m.kind)});
    }else if(m.type==='moveAnchor'){
      const idx = m.nodeIndex;
      const [x, y, z] = m.position;
      system.initial[3*idx] = x * 0.001;
      system.initial[3*idx+1] = y * 0.001;
      system.initial[3*idx+2] = z * 0.001;
      system.positions[3*idx] = x * 0.001;
      system.positions[3*idx+1] = y * 0.001;
      system.positions[3*idx+2] = z * 0.001;
      system.consecutive = 0;
      system.status = 'Ready';
      if(m.autoStep){
        for(let s = 0; s < (m.autoStep || 60); s++){
          if(!system.step()) break;
        }
      } else {
        system.evaluate();
      }
      postMessage({type:'state', state:system.snapshot()});
    }
  }catch(e){
    postMessage({type:'error',id:m.id,message:e.message});
  }
};
