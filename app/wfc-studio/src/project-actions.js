import {PALETTE} from './cells.js';
export function growFromCell(project,cell,snapshot,displayGrid=project.grid){
  const {nx,ny,nz}=project.grid;
  if(['nx','ny','nz'].some(key=>project.grid[key]!==displayGrid[key]))throw new Error('Generate the updated grid before choosing a growth cell.');
  const origin={x:cell.x,y:cell.y,z:cell.z};
  if([origin.x,origin.y,origin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('Choose a growth cell inside the grid.');
  const index=origin.x+nx*(origin.z+nz*origin.y),choice=snapshot?.chosen[index],variant=choice>=0?snapshot.variants[choice]:null;
  const module=variant?project.modules.find(m=>m.id===variant.module):null;
  if(variant&&(!module?.enabled||module.weight<=0))throw new Error('Enable the selected mesh before growing from it.');
  return {...project,growFromPins:true,growthOrigin:origin,firstCell:variant?{...origin,module:variant.module,turn:variant.turn}:null};
}
export function removeModule(project,id){
  if(project.modules.length<=1)throw new Error('Keep at least one module in the library.');
  if(!project.modules.some(m=>m.id===id))throw new Error('This module is no longer in the library.');
  const modules=project.modules.filter(m=>m.id!==id);
  if(!modules.some(m=>m.enabled&&m.weight>0))modules[0]={...modules[0],enabled:true,weight:modules[0].weight||1};
  return {...project,modules,pins:project.pins.filter(p=>p.module!==id),blocked:project.blocked.filter(r=>r.a!==id&&r.b!==id),connectedFacePairs:(project.connectedFacePairs||[]).filter(p=>p.mod1!==id&&p.mod2!==id),firstCell:project.firstCell?.module===id?null:project.firstCell};
}
export function configureVoids(project,allowed){
  let modules=project.modules.map(m=>m.kind==='void'?{...m,enabled:allowed}:m);
  if(allowed&&!modules.some(m=>m.kind==='void')){
    if(modules.length>=128)throw new Error('Delete a module before adding a void module to the full library.');
    let id='void';for(let n=2;modules.some(m=>m.id===id);n++)id='void_'+n;
    modules.push({id,name:'Void',kind:'void',ruleColour:'void',sockets:['0','0','0','0','0','0'],weight:.8,color:PALETTE[3].hex,rotations:false,enabled:true,formula:'1',placement:'true',min:0,max:null,scale:1,geometry:null});
  }
  if(!modules.some(m=>m.enabled&&m.weight>0))throw new Error('Enable a mesh module before excluding voids.');
  const voidIds=new Set(modules.filter(m=>m.kind==='void').map(m=>m.id));
  return {...project,modules,colourPins:allowed?project.colourPins:(project.colourPins||[]).filter(p=>p.colour!=='void'),pins:allowed?project.pins:project.pins.filter(p=>!voidIds.has(p.module)),firstCell:!allowed&&voidIds.has(project.firstCell?.module)?null:project.firstCell};
}
