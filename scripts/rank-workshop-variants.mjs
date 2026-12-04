import { readFileSync, writeFileSync } from 'node:fs';
import { rotatePoint } from '../app/wfc-studio/src/assembly-diversity.js';
import { staticWorkshopResponse } from '../app/wfc-studio/src/workshop-structure.js';
import { assessOutcome } from '../app/wfc-studio/src/gravity-ranking.js';
import { SeededRandom } from '../app/wfc-studio/src/solver.js';

const asset = name => new URL('../app/curve-studio/'+name, import.meta.url);
const json = name => JSON.parse(readFileSync(asset(name)));
const save = (name,value) => writeFileSync(asset(name), JSON.stringify(value, null, name==='workshop-stability.json'?2:0));
const { seeds } = json('saved-seeds.json');
const snapshot = seeds.find(item=>item.id==='c8a5cfc6-ef10-465b-abec-e7145d77d8fe').snapshot;
const used = new Set(snapshot.cells.map(cell=>cell.module));
const original = { ...snapshot, modules:snapshot.modules.filter(tile=>used.has(tile.id)) };
const isPort = point => point.some(value=>Math.abs(Math.abs(value)-.5)<1e-7);
const round = value => Math.round(value*1e8);
const jointKey = p => p.map(round).join(',');
const dot = (a,b) => a.reduce((sum,value,index)=>sum+value*b[index],0);
function joints(model) {
  const modules=new Map(model.modules.map(module=>[module.id,module]));
  const profiles=new Map();
  for(const cell of model.cells) {
    for(const {a,b} of modules.get(cell.module).geometry.lines) {
      const [port,hub]=isPort(a)?[a,b]:[b,a];
      if(!isPort(port)) throw Error('Unexpected branch in Seed 7 geometry.');
      const ray=rotatePoint(hub.map((v,i)=>v-port[i]),cell.quaternion);
      const point=rotatePoint(port,cell.quaternion).map((v,i)=>v+[cell.x,cell.y,cell.z][i]);
      const key=jointKey(point);
      if(!profiles.has(key)) profiles.set(key,[]);
      profiles.get(key).push(ray.map(v=>v/Math.hypot(...ray)));
    }
  }
  return new Map([...profiles].filter(([,rays])=>rays.length===2).map(([key,[a,b]])=>[
    key,Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI,
  ]));
}
const baseline=joints(original);
const trialRng = new SeededRandom(original.seed);
const offsets=Array.from({length:80},(_,i)=>original.modules.map(tile=>{
  const ports=tile.geometry.lines.map(l=>isPort(l.a)?l.a:l.b);
  const factor=i<8?[-.075,-.045,.025,.05,.075,.10,.14,.18][i]:0;
  return [0,1,2].map(axis=>i<8
    ? ports.reduce((n,p)=>n+p[axis],0)/ports.length*factor
    : (trialRng.next()*2-1)*(.013+Math.floor((i-8)/18)*.008)
  );
}));
function shift(original, trial) {
  const modules=original.modules.map((tile,i)=>({
    ...tile,geometry:{...tile.geometry,lines:tile.geometry.lines.map(({a,b})=>({
      a:isPort(a)?a:trial[i],b:isPort(b)?b:trial[i],
    }))},
  }));
  return {...original,modules};
}
function staticRow(style, snapshot) {
  try {
    const { frame, height, peaks }=staticWorkshopResponse(snapshot);
    const [gravity, gravityX, gravityZ]=peaks;
    const peak=Math.max(...peaks);
    return {style, seed:snapshot.seed,cells:snapshot.cells.length,height,valid:true,
      peaks:{gravity,gravityX,gravityZ},peak,relative:peak/height,dofs:frame.mass.length};
  } catch(error) {
    return {style,seed:snapshot.seed,cells:snapshot.cells.length,valid:false,reason:error.message};
  }
}
const trials=[];
for (const [i,offset] of offsets.entries()) {
  const model=shift(original,offset);
  const jointAngles=joints(model);
  if(jointAngles.size!==baseline.size||[...baseline].some(([key,angle])=>
    (jointAngles.get(key)??0)+1e-6 < Math.min(120,angle))) continue;
  const row=staticRow('seed-seven',model);
  if(row.valid)trials.push({label:'Port-matched trial '+(i+1),snapshot:model,staticPeak:row.peak});
}
trials.sort((a,b)=>a.staticPeak-b.staticPeak);
const ranked=trials.slice(0,12).map(candidate=>{
  try {return {...candidate,analysis:assessOutcome(candidate.snapshot)};} catch {return null;}
}).filter(Boolean).sort((a,b)=>a.analysis.worst-b.analysis.worst);
const reference={label:'Original Seed 7',snapshot:original,analysis:assessOutcome(original)};
const chosen=[reference,...ranked.slice(0,3)].sort((a,b)=>a.analysis.worst-b.analysis.worst);
save('workshop-seed-seven.json',{voxelSize:original.size,screened:offsets.length,portMatched:trials.length,
  dynamicallyRanked:ranked.length+1,best:chosen[0].label,variants:chosen});
console.log(JSON.stringify({sameSize:original.size,ranked:ranked.length+1,matched:trials.length,
  variants:chosen.map(v=>[v.label,v.analysis.worst*1000])}));
const data=json('workshop-stability.json');
const mixed=json('workshop-exploration.json').find(group=>group.style==='mixed');
if(mixed){
  data.heights[9]=[...data.heights[9].filter(row=>row.style!=='mixed'),
    ...mixed.options.map(({snapshot})=>staticRow('mixed',snapshot))]
    .sort((a,b)=>(a.peak??Infinity)-(b.peak??Infinity));
  save('workshop-stability.json',data);
  console.log(data.heights[9].filter(r=>r.style==='mixed').map(r=>[r.seed,r.peak]));
}
