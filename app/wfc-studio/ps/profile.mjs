export const CELL_MM=100;
export function makeProfile(settings={}) {
 const dims=(settings.dims||[3,3,3]).map(Number),mode=settings.mode||'regular';
 if(dims.length!==3||!dims.every(n=>Number.isInteger(n)&&n>=1&&n<=12))throw Error('X, Y and layer count must each be whole numbers from 1 to 12.');
 if(!['regular','inverted','custom'].includes(mode))throw Error('Unknown stacking option.');
 const [nx,ny,nz]=dims,removeX=Number(settings.removeX??1),removeY=Number(settings.removeY??1);
 if(![removeX,removeY].every(n=>Number.isInteger(n)&&n>=0&&n<=5))throw Error('Remove 0–5 whole cells from each side per layer.');
 const layers=Array.from({length:nz},(_,z)=>{
  let width=nx,depth=ny;
  if(mode==='inverted'){width-=2*removeX*(nz-1-z);depth-=2*removeY*(nz-1-z);}
  if(mode==='custom'){width=Number(settings.layers?.[z]?.width??nx);depth=Number(settings.layers?.[z]?.depth??ny);}
  if(!Number.isInteger(width)||!Number.isInteger(depth)||width<1||depth<1||width>nx||depth>ny)throw Error(`Layer ${z+1}: width/depth must be 1–${nx} / 1–${ny}. Increase the top size or reduce taper/layer count.`);
  return {z,width,depth,x:Math.floor((nx-width)/2),y:Math.floor((ny-depth)/2)};
 });
 const mask=new Array(nx*ny*nz).fill(false);let activeCount=0;
 for(const l of layers)for(let y=l.y;y<l.y+l.depth;y++)for(let x=l.x;x<l.x+l.width;x++){mask[x+nx*(y+ny*l.z)]=true;activeCount++;}
 if(activeCount>1000)throw Error('The safety limit is 1,000 active cells. Reduce X, Y or layer count.');
 for(let z=1;z<nz;z++){const a=layers[z-1],b=layers[z];if(Math.min(a.x+a.width,b.x+b.width)<=Math.max(a.x,b.x)||Math.min(a.y+a.depth,b.y+b.depth)<=Math.max(a.y,b.y))throw Error(`Layers ${z} and ${z+1} have no shared cells; a connected stack is impossible.`);}
 return {dims,mode,removeX,removeY,layers,mask,activeCount,cellMm:CELL_MM};
}
export function normalizedSettings(s) {
 const p=makeProfile(s),q=s.params||{};
 return {tileFamily:s.tileFamily||'B',preferences:{density:Number(s.preferences?.density??1.5),maxRun:Number(s.preferences?.maxRun??3),branching:Number(s.preferences?.branching??.5),symmetry:s.preferences?.symmetry||'none',seedMode:s.preferences?.seedMode||'central',seedCell:s.preferences?.seedCell||[0,0,0]},dims:p.dims,seed:String(s.seed??'4'),mode:p.mode,removeX:p.mode==='inverted'?p.removeX:0,removeY:p.mode==='inverted'?p.removeY:0,layers:p.layers.map(({z,width,depth,x,y})=>({z,width,depth,x,y})),supportMode:s.supportMode||'degree12',manualOverrides:Object.fromEntries(Object.entries(s.manualOverrides||{}).sort(([a],[b])=>a.localeCompare(b))),params:{gravity:Number(q.gravity??-9.81),stiffness:Number(q.stiffness??100),damping:Number(q.damping??.08),slack:Number(q.slack??1.08),density:Number(q.density??.05),targetMm:Number(q.targetMm??10),subdivision:q.subdivision||'segments',segments:Number(q.segments??8),forceTolerance:Number(q.forceTolerance??.001),zeroRest:!!q.zeroRest}};
}
export const settingsKey=s=>JSON.stringify(normalizedSettings(s));
export const layerOfCell=(cell,dims)=>Math.floor(cell/(dims[0]*dims[1]));
export function nodeLayers(node,dims){return [...new Set((node.sources||[]).map(s=>layerOfCell(s.cell,dims)))];}
export function edgeLayers(edge,dims){return [...new Set((edge.sources||[]).map(s=>layerOfCell(s.cell,dims)))];}

