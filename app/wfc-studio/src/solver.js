import {verticalPathKey} from './branch-repetition.js';
import {createArchitecturalProfile,solidCellMultiplier,targetVoidRatio} from './architectural-rules.js';
import {isBoundaryCell} from './line-tile-rules.js';
import {lineFaceConnections,rotateFaceConnections,jointAllowed} from './line-tile-joints.js';
import {compileFormula,compileFunctions} from './expressions.js';
import {CUBE_ORIENTATIONS} from './cube-orientations.js';
import {DIRECTIONS} from './model.js';
import {colourCompatible,ruleColour} from './colour-rules.js';

export class SeededRandom {
  constructor(seed){this.seed=seed|0;}
  next(){let t=this.seed=(this.seed+0x6D2B79F5)|0;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;}
}

function rotatedSocket(module, faces, direction) {
  const source = faces[direction];
  const profile = module.faceProfiles?.[source];
  if (!profile?.length) return module.sockets[source];
  return profile.map(point => [0, 2, 4].map(axis => {
    const from = faces[axis];
    return (from % 2 ? -1 : 1) * point[from >> 1];
  }).join(",")).sort().join(";");
}

export function makeVariants(modules,lockAllRotations=false,faceMatch=false){
  const variants=[];
  modules.forEach((module,moduleIndex)=>{
    if(!module.enabled||module.weight<=0)return;
    if(faceMatch && module.kind !== 'void') {
      const orientations = !lockAllRotations && module.rotations
        ? CUBE_ORIENTATIONS.map((_, turn) => turn)
        : [module.fixedTurn ?? 0];
      for (const turn of orientations) {
        const {faces, quaternion} = CUBE_ORIENTATIONS[turn];
        const faceConnections=rotateFaceConnections(module.faceConnections||(module.geometry?.lines?lineFaceConnections(module.geometry.lines):null),faces);
        variants.push({module:module.id,moduleIndex,name:module.name,ruleColour:ruleColour(module),
          turn, quaternion, faceConnections, sockets:faces.map((_, direction) => rotatedSocket(module, faces, direction))});
      }
      return;
    }
    let sockets=[...module.sockets];const seen=new Set();
    const allowRotations=!lockAllRotations&&!!module.rotations,fixedTurn=module.fixedTurn??0;
    if(!allowRotations){
      for(let t=0;t<fixedTurn;t++)sockets=[sockets[4],sockets[5],sockets[2],sockets[3],sockets[1],sockets[0]];
      variants.push({module:module.id,moduleIndex,name:module.name,ruleColour:ruleColour(module),turn:fixedTurn,sockets:[...sockets]});
      return;
    }
    for(let turn=0;turn<4;turn++){
      const key=sockets.join('\u0001');
      if(module.kind==='custom'||!seen.has(key)){
        seen.add(key);variants.push({module:module.id,moduleIndex,name:module.name,ruleColour:ruleColour(module),turn,sockets:[...sockets]});
      }
      sockets=[sockets[4],sockets[5],sockets[2],sockets[3],sockets[1],sockets[0]];
    }
  });
  return variants;
}

export function placementVariantIndex(variants,module,turn=0){
  const exact=variants.findIndex(v=>v.module===module.id&&v.turn===turn);
  if(exact>=0)return exact;
  const any=variants.findIndex(v=>v.module===module.id);
  if(any>=0&&!module.rotations)return any;
  if(!module.rotations||module.kind==='custom')return -1;
  let sockets=[...module.sockets];for(let i=0;i<turn;i++)sockets=[sockets[4],sockets[5],sockets[2],sockets[3],sockets[1],sockets[0]];
  return variants.findIndex(v=>v.module===module.id&&v.sockets.every((socket,i)=>socket===sockets[i]));
}

export function placementPreview(project){
  const {nx,ny,nz}=project.grid,total=nx*ny*nz,variants=makeVariants(project.modules,project.lockAllRotations,project.faceMatch),chosen=new Int16Array(total).fill(-1),remaining=new Uint16Array(total).fill(variants.length);
  const activeEnvelope=project.envelope?.enabled&&Array.isArray(project.envelope.activeCells)?new Set(project.envelope.activeCells):null;
  if(activeEnvelope){
    for(let i=0;i<total;i++){
      const x=i%nx,y=Math.floor(i/(nx*nz)),z=Math.floor(i/nx)%nz;
      if(!activeEnvelope.has(x+','+y+','+z))remaining[i]=0;
    }
  }
  for(const pin of project.pins||[]){const index=pin.x+nx*(pin.z+nz*pin.y),module=project.modules.find(m=>m.id===pin.module),variant=pin.turn===undefined?variants.findIndex(v=>v.module===pin.module):module?placementVariantIndex(variants,module,pin.turn):-1;if(index>=0&&index<total&&variant>=0){chosen[index]=variant;remaining[index]=1;}}
  let firstIndex=-1;
  if(project.firstCell){const first=project.firstCell,module=project.modules.find(m=>m.id===first.module),variant=module?placementVariantIndex(variants,module,first.turn):-1;firstIndex=first.x+nx*(first.z+nz*first.y);if(firstIndex>=0&&firstIndex<total&&variant>=0){chosen[firstIndex]=variant;remaining[firstIndex]=1;}}
  const counts={};let resolved=0,placed=0;chosen.forEach(v=>{if(v<0)return;resolved++;const id=variants[v].module;counts[id]=(counts[id]||0)+1;if(project.modules.find(m=>m.id===id)?.kind!=='void')placed++;});
  return {seed:project.seed,status:'placement',message:'Choose your first cell',chosen,remaining,variants,lastCell:firstIndex,stats:{total,resolved,placed,decisions:0,backtracks:0,milliseconds:0,counts}};
}

export class WFCSolver {
  constructor(config,seed=config.seed){
    this.config=config;this.seed=seed;this.random=new SeededRandom(seed);
    this.started=performance.now();this.deadline=Infinity;this.status='ready';this.message='Ready to collapse';
    this.decisions=0;this.backtracks=0;this.stack=[];this.trail=[];this.recording=false;this.lastCell=-1;
    const {nx,ny,nz}=config.grid;
    if(![nx,ny,nz].every(n=>Number.isInteger(n)&&n>=1&&n<=64)||nx*ny*nz>8192)throw new Error('Grid must contain between 1 and 8,192 cells.');
    this.total=nx*ny*nz;this.variants=makeVariants(config.modules,config.lockAllRotations,config.faceMatch);this.seedCells=new Set();this.growthDistances=null;
    this.branching=false;this.originIndex=-1;this.grown=new Uint8Array(this.total);this.growthOrder=[];this.frontier=new Set();this.lastParent=-1;this.growthSteps=0;
    if(!this.variants.length)throw new Error('Enable a module with a positive weight.');
    const functions=compileFunctions(config.functions);
    const formulas=config.modules.map(m=>({weight:compileFormula(m.formula||'1',functions),allow:compileFormula(m.placement||'true',functions)}));
    const customRuleSrc=typeof config.archRules?.customRule==='string'?config.archRules.customRule.trim():'';
    const customAllow=customRuleSrc&&customRuleSrc!=='true'?compileFormula(customRuleSrc,functions):null;
    this.neighbors=new Int32Array(this.total*6).fill(-1);this.weights=[];this.domains=[];
    this.activeDirs=config.grid.dimension==='2d'?[0,1,4,5]:[0,1,2,3,4,5];
    this.byModule=new Map(config.modules.map(m=>[m.id,m]));
    this.countRules=config.modules.filter(m=>m.enabled&&(m.min>0||m.max!==null));
    this.compatibility=this.createCompatibility();
    this.connectionPatterns=config.faceMatch ? this.variants.map(v=>JSON.stringify([v.module,v.sockets,...(config.jointAngles?[v.faceConnections]:[])])) : null;
    this.archProfile=createArchitecturalProfile(config,config.varietySeed??seed);

    const activeEnvelope=config.envelope?.enabled&&Array.isArray(config.envelope.activeCells)?new Set(config.envelope.activeCells):null;
    this.activeEnvelope=activeEnvelope;
    this.activeTotal=activeEnvelope?activeEnvelope.size:this.total;
    if(activeEnvelope&&this.activeTotal===0)throw new Error('Sculpt at least one active cell in your custom envelope.');
    let voidIndex=this.variants.findIndex(v=>this.byModule.get(v.module)?.kind==='void');
    if(activeEnvelope&&voidIndex<0){
      voidIndex=this.variants.length;
      const voidSockets = config.grid.boundary === 'closed' ? ['0','0','0','0','0','0'] : ['*','*','*','*','*','*'];
      this.variants.push({module:'void',moduleIndex:-1,name:'Void',ruleColour:'void',turn:0,sockets:voidSockets});
      this.byModule.set('void',{id:'void',name:'Void',kind:'void',enabled:true,weight:0});
    }
    this.voidVariantIndex=voidIndex;

    for(let i=0;i<this.total;i++){
      const {x,y,z}=this.coordinates(i),ctx={x,y,z,nx,ny,nz,u:nx===1?.5:x/(nx-1),v:ny===1?.5:y/(ny-1),w:nz===1?.5:z/(nz-1),seed};
      const key=x+','+y+','+z;
      const isCellActive=!activeEnvelope||activeEnvelope.has(key);
      ctx.boundary=isBoundaryCell(x,y,z,config.grid,activeEnvelope);
      if(!isCellActive){
        this.grown[i]=1;
        this.domains.push([this.voidVariantIndex]);
        const w=new Float64Array(this.variants.length);
        if(this.voidVariantIndex>=0)w[this.voidVariantIndex]=1;
        this.weights.push(w);
        continue;
      }
      const weights=new Float64Array(this.variants.length),domain=[];
      for(const d of this.activeDirs){
        const dir=DIRECTIONS[d];let a=x+dir.dx,b=y+dir.dy,c=z+dir.dz;
        if(!config.faceMatch&&config.grid.boundary==='wrap'){a=(a+nx)%nx;b=(b+ny)%ny;c=(c+nz)%nz;}
        if(a>=0&&a<nx&&b>=0&&b<ny&&c>=0&&c<nz){
          const neighborKey=a+','+b+','+c;
          if(!activeEnvelope||activeEnvelope.has(neighborKey))this.neighbors[i*6+d]=a+nx*(c+nz*b);
        }
      }
      this.variants.forEach((variant,j)=>{
        if(variant.moduleIndex<0)return;
        const module=config.modules[variant.moduleIndex],local={...ctx,module:variant.moduleIndex,rotation:variant.turn*90,valency:module.valency||3};
        let value;
        try {value=Number(formulas[variant.moduleIndex].weight(local))*module.weight;
          if(!Number.isFinite(value))throw new Error('Weight must evaluate to a finite number.');
          if(!formulas[variant.moduleIndex].allow(local)||value<=0)return;
          if(customAllow&&module.kind!=='void'&&!customAllow(local))return;
        }catch(error){throw new Error(`${module.name} at (${x}, ${y}, ${z}): ${error.message}`);}
        if(config.faceMatch && module.kind!=='void' && !variant.sockets.some(socket=>socket!=='0'))return;
        if(config.requireBaseContact&&module.kind!=='void'&&y===0&&variant.sockets[3]==='0')return;
        if(config.occasionalV2&&module.valency===2&&y<Math.ceil(ny/3))return;

        for(const d of config.faceMatch ? [0,1,2,3,4,5] : this.activeDirs){
          const {dx, dy, dz} = DIRECTIONS[d];
          const outsideBox = x+dx<0 || x+dx>=nx || y+dy<0 || y+dy>=ny || z+dz<0 || z+dz>=nz;
          const openFace = config.faceMatch && (config.outerBoxOpen ? this.neighbors[i*6+d]<0 : config.openGround && y===0 && dy===-1);
          const closedFace = config.faceMatch || (!config.colourRules?.enabled && config.grid.boundary==='closed');
          if(closedFace && !openFace && !(config.capBoundary&&this.neighbors[i*6+d]<0) && this.neighbors[i*6+d]<0 && variant.sockets[d]!=='0')return;
          if(this.neighbors[i*6+d]===i&&!this.compatibility[d][j][j])return;
        }
        const inherited=config.hybridBias?.cells?.[i];
        const inheritance=Number(config.hybridBias?.strength);
        if(inherited?.module===variant.module && inherited.turn===variant.turn && Number.isFinite(inheritance))value*=Math.max(1,Math.min(50,inheritance));
        if(this.archProfile&&module.kind!=='void'){
          value*=solidCellMultiplier(this.archProfile,module,variant.moduleIndex,variant,x,y,z);
        }
        if(config.varietySeed!==undefined){
          const noise=Math.sin((x+1)*12.9898+(y+1)*78.233+(z+1)*37.719+(variant.moduleIndex+1)*19.19+(variant.turn+1)*3.17+config.varietySeed*.731)*43758.5453;
          const frac=noise-Math.floor(noise);
          value*=this.archProfile?(.8+.4*frac):(.25+1.5*frac);
        }
        weights[j]=Math.min(1e12,value);domain.push(j);
      });
      if(this.archProfile&&this.voidVariantIndex>=0&&domain.includes(this.voidVariantIndex)){
        let solidSum=0;
        for(const j of domain)if(j!==this.voidVariantIndex)solidSum+=weights[j];
        if(solidSum>0){
          const voidMod=config.modules[this.variants[this.voidVariantIndex].moduleIndex];
          const retryBoost=voidMod&&voidMod.weight>0.2?Math.min(0.22,Math.log10(voidMod.weight/0.05)*0.08):0;
          const ratio=Math.min(0.82,targetVoidRatio(this.archProfile,x,y,z,config)+retryBoost);
          weights[this.voidVariantIndex]=Math.min(1e12,solidSum*(ratio/(1-ratio)));
        }
      }
      this.weights.push(weights);this.domains.push(domain);
    }
    if(config.colourRules?.enabled)for(const pin of config.colourPins||[]){
      const index=pin.x+nx*(pin.z+nz*pin.y);
      if([pin.x,pin.y,pin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('A colour pin lies outside the grid.');
      this.domains[index]=this.domains[index].filter(t=>this.variants[t].ruleColour===pin.colour);this.seedCells.add(index);
    }
    for(const pin of config.pins||[]){
      if(!this.byModule.has(pin.module))throw new Error('A pinned module is missing.');
      const index=pin.x+nx*(pin.z+nz*pin.y);
      if(pin.x<0||pin.x>=nx||pin.y<0||pin.y>=ny||pin.z<0||pin.z>=nz)throw new Error('A pinned cell lies outside the grid.');
      if(pin.turn===undefined)this.domains[index]=this.domains[index].filter(t=>this.variants[t].module===pin.module);
      else {const variant=placementVariantIndex(this.variants,this.byModule.get(pin.module),pin.turn);if(variant<0)throw new Error('A pinned module rotation is unavailable.');this.domains[index]=this.domains[index].filter(t=>t===variant);}
      this.seedCells.add(index);
    }
    if(config.firstCell){
      const first=config.firstCell,module=this.byModule.get(first.module),variant=module?placementVariantIndex(this.variants,module,first.turn):-1;
      if(!module||variant<0)throw new Error('The first-cell module or rotation is unavailable.');
      const index=first.x+nx*(first.z+nz*first.y);
      if([first.x,first.y,first.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('The first cell lies outside the grid.');
      this.domains[index]=this.domains[index].filter(t=>t===variant);this.lastCell=index;this.seedCells.add(index);
    }
    if(config.growFromPins!==false&&config.growthOrigin){
      const origin=config.growthOrigin;
      if([origin.x,origin.y,origin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('The growth origin lies outside the grid.');
      this.originIndex=origin.x+nx*(origin.z+nz*origin.y);
      if(activeEnvelope&&!activeEnvelope.has(origin.x+','+origin.y+','+origin.z)){
        const firstActive=[...activeEnvelope][0];
        if(firstActive){
          const [ox,oy,oz]=firstActive.split(',').map(Number);
          this.originIndex=ox+nx*(oz+nz*oy);
        }
      }
      this.branching=true;this.computeGrowthDistances([this.originIndex]);
    }else if(config.growFromPins!==false&&this.seedCells.size)this.computeGrowthDistances();
    const activeIndices=Array.from({length:this.total},(_,i)=>i).filter(i=>{
      if(!activeEnvelope)return true;
      const {x,y,z}=this.coordinates(i);
      return activeEnvelope.has(x+','+y+','+z);
    });
    if(this.domains.some(d=>!d.length)||!this.propagate(activeIndices)){this.status='unsatisfiable';this.message='The initial rules leave no valid assembly within this envelope. Check rules or envelope shape.';}
    else {
      if(this.branching&&this.domains[this.originIndex].length===1)this.growCell(this.originIndex);
      if(this.complete()){this.status='solved';this.message='Assembly complete';}
    }
    this.recording=true;
  }

  coordinates(index){const {nx,nz}=this.config.grid;return {x:index%nx,y:Math.floor(index/(nx*nz)),z:Math.floor(index/nx)%nz};}
  setDomain(index,domain){if(this.recording)this.trail.push([index,this.domains[index]]);this.domains[index]=domain;}
  rollback(mark){while(this.trail.length>mark){const [index,domain]=this.trail.pop();this.domains[index]=domain;}}

  computeGrowthDistances(sources=[...this.seedCells]){
    this.growthDistances=new Int32Array(this.total).fill(this.total+1);
    const queue=[...sources];queue.forEach(index=>this.growthDistances[index]=0);
    for(let head=0;head<queue.length;head++){
      const index=queue[head],distance=this.growthDistances[index]+1;
      for(const d of this.activeDirs){const neighbor=this.neighbors[index*6+d];if(neighbor>=0&&distance<this.growthDistances[neighbor]){this.growthDistances[neighbor]=distance;queue.push(neighbor);}}
    }
  }

  complete(){return (!this.branching||this.growthOrder.length>=this.activeTotal)&&this.domains.every(d=>d.length===1);}
  growCell(index){
    let parent=-1,distance=Infinity;
    for(const d of this.activeDirs){const neighbor=this.neighbors[index*6+d];if(neighbor>=0&&this.grown[neighbor]&&this.growthDistances[neighbor]<distance){parent=neighbor;distance=this.growthDistances[neighbor];}}
    this.grown[index]=1;this.growthOrder.push(index);this.frontier.delete(index);
    for(const d of this.activeDirs){const neighbor=this.neighbors[index*6+d];if(neighbor>=0&&!this.grown[neighbor])this.frontier.add(neighbor);}
    this.lastCell=index;this.lastParent=parent;
  }
  trimGrowth(mark){
    if(!this.branching||this.growthOrder.length<=mark)return;
    while(this.growthOrder.length>mark)this.grown[this.growthOrder.pop()]=0;
    this.frontier.clear();for(const index of this.growthOrder)for(const d of this.activeDirs){const neighbor=this.neighbors[index*6+d];if(neighbor>=0&&!this.grown[neighbor])this.frontier.add(neighbor);}
    this.lastParent=-1;
  }

  createCompatibility(){
    const pairs=this.config.socketPairs||[],blocked=this.config.blocked||[];
    const match=(a,b)=>a===b||a==='*'||b==='*'||pairs.some(pair=>(pair.a===a&&pair.b===b)||(pair.a===b&&pair.b===a));
    return DIRECTIONS.map((dir,d)=>this.variants.map(a=>Uint8Array.from(this.variants.map(b=>{
      if(this.config.faceMatch)return jointAllowed(a,b,d,this.config.jointAngles)?1:0;
      if(this.config.colourRules?.enabled)return colourCompatible(a.ruleColour,b.ruleColour,d,this.config.colourRules)?1:0;
      if(!match(a.sockets[d],b.sockets[dir.opposite]))return 0;
      if(blocked.some(rule=>(rule.a===a.module&&rule.b===b.module&&(rule.dir===-1||rule.dir===d))||(rule.a===b.module&&rule.b===a.module&&(rule.dir===-1||rule.dir===dir.opposite))))return 0;
      return 1;
    }))));
  }

  canConnectAssembly(){
    const exits = new Uint8Array(this.total);
    const required = [];
    for(let cell=0;cell<this.total;cell++){
      const domain=this.domains[cell];
      const hasVoid=domain.includes(this.voidVariantIndex);
      for(const choice of domain){
        if(choice===this.voidVariantIndex)continue;
        const {sockets}=this.variants[choice];
        for(const d of this.activeDirs)if(sockets[d]!=='0')exits[cell]|=1<<d;
      }
      if(!hasVoid)required.push(cell);
    }
    if(!required.length&&!this.config.requireBaseContact)return exits.some(Boolean);
    const roots=this.config.requireBaseContact?this.domains.map((domain,index)=>({domain,index})).filter(({domain,index})=>this.coordinates(index).y===0&&domain.some(t=>t!==this.voidVariantIndex&&this.variants[t].sockets[3]!=='0')).map(({index})=>index):[required[0]];
    if(!roots.length)return false;
    const seen=new Uint8Array(this.total),queue=[...roots];for(const index of roots)seen[index]=1;
    for(let head=0;head<queue.length;head++){
      const cell=queue[head];
      for(const d of this.activeDirs){
        if(!(exits[cell] & (1<<d)))continue;
        const neighbor=this.neighbors[cell*6+d];
        if(neighbor<0||seen[neighbor]||!(exits[neighbor] & (1<<(d^1))))continue;
        seen[neighbor]=1;queue.push(neighbor);
      }
    }
    return required.every(cell=>seen[cell]);
  }

  propagate(initial){
    const queue=[...initial],queued=new Uint8Array(this.total);queue.forEach(i=>queued[i]=1);let head=0;
    const add=i=>{if(!queued[i]){queued[i]=1;queue.push(i);}};
    while(true){
      while(head<queue.length){
        const current=queue[head++];queued[current]=0;
        if(!this.domains[current].length)return false;
        for(const d of this.activeDirs){
          const neighbor=this.neighbors[current*6+d];if(neighbor<0)continue;
          const before=this.domains[neighbor];
          const after=before.filter(candidate=>this.domains[current].some(tile=>this.compatibility[d][tile][candidate]));
          if(!after.length)return false;
          if(after.length<before.length){this.setDomain(neighbor,after);add(neighbor);}
        }
      }
      let changed=false;
      for(const rule of this.countRules){
        let forced=0;const potential=[];
        this.domains.forEach((domain,index)=>{
          const same=domain.filter(t=>this.variants[t].module===rule.id).length;
          if(same){potential.push(index);if(same===domain.length)forced++;}
        });
        const maximum=rule.max===null?this.total:rule.max;
        if(forced>maximum||potential.length<rule.min)return false;
        for(const index of potential){
          const old=this.domains[index],isForced=old.every(t=>this.variants[t].module===rule.id);
          let next=old;
          if(forced===maximum&&!isForced)next=old.filter(t=>this.variants[t].module!==rule.id);
          else if(potential.length===rule.min&&!isForced)next=old.filter(t=>this.variants[t].module===rule.id);
          if(!next.length)return false;
          if(next.length<old.length){this.setDomain(index,next);add(index);changed=true;}
        }
      }
      if(this.config.requireLayerCoverage&&this.activeEnvelope){
        const {nx,ny,nz}=this.config.grid;
        for(let y=0;y<ny;y++){
          const layer=Array.from({length:nx*nz},(_,offset)=>y*nx*nz+offset).filter(i=>this.activeEnvelope.has(this.coordinates(i).x+','+y+','+this.coordinates(i).z));
          if(!layer.length)continue;
          const possible=layer.filter(i=>this.domains[i].some(t=>t!==this.voidVariantIndex));
          if(!possible.length)return false;
          if(possible.length===1){const i=possible[0],next=this.domains[i].filter(t=>t!==this.voidVariantIndex);if(next.length<this.domains[i].length){this.setDomain(i,next);add(i);changed=true;}}
        }
      }
      if(this.config.occasionalV2){
        const isV2=t=>this.byModule.get(this.variants[t].module)?.valency===2,cap=Math.max(1,Math.floor(this.total*.2));
        const forced=this.domains.filter(domain=>domain.every(isV2)).length;
        if(forced>cap)return false;
        if(forced===cap)for(let i=0;i<this.total;i++){const domain=this.domains[i];if(domain.every(isV2))continue;const next=domain.filter(t=>!isV2(t));if(next.length<domain.length){this.setDomain(i,next);add(i);changed=true;}}
      }
      if(this.config.requireBaseContact){
        const {nx,ny,nz}=this.config.grid,depth=Math.min(3,ny),columns=[];
        for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
          const cells=Array.from({length:depth},(_,y)=>x+nx*(z+nz*y));
          let candidates=cells.map((i,y)=>this.domains[i].filter(t=>t!==this.voidVariantIndex&&this.variants[t].sockets[3]!=='0'&&(y===depth-1||this.variants[t].sockets[2]!=='0')));
          for(let y=depth-2;y>=0;y--)candidates[y]=candidates[y].filter(t=>candidates[y+1].some(u=>jointAllowed(this.variants[t],this.variants[u],2,this.config.jointAngles)));
          if(candidates.every(list=>list.length))columns.push({cells,candidates});
        }
        if(!columns.length)return false;
        if(columns.length===1){const {cells,candidates}=columns[0];for(let y=0;y<depth;y++){const i=cells[y],next=candidates[y];if(next.length<this.domains[i].length){this.setDomain(i,next);add(i);changed=true;}}}
      }
      if(this.config.branchingTower){
        const {nx,ny,nz}=this.config.grid;
        const requirements=Array.from({length:ny},(_,y)=>({cells:Array.from({length:nx*nz},(_,i)=>y*nx*nz+i),minimum:Math.min(3,nx*nz),junction:false}));
        if(ny>=3)requirements.push({cells:Array.from({length:this.total},(_,i)=>i).filter(i=>{const y=this.coordinates(i).y;return y>=Math.floor(ny/2)&&y<ny-1;}),minimum:Math.min(2,nx*nz),junction:true});
        for(const rule of requirements){
          const matches=t=>t!==this.voidVariantIndex&&(!rule.junction||this.byModule.get(this.variants[t].module)?.valency>=3);
          const possible=rule.cells.filter(i=>this.domains[i].some(matches));
          if(possible.length<rule.minimum)return false;
          if(possible.length===rule.minimum)for(const i of possible){const next=this.domains[i].filter(matches);if(next.length<this.domains[i].length){this.setDomain(i,next);add(i);changed=true;}}
        }
      }
      if(!changed)return !this.config.faceMatch||this.canConnectAssembly();
    }
  }

  chooseCell(){
    let best=-1,minimum=Infinity;
    if(this.branching&&!this.grown[this.originIndex])return this.originIndex;
    const candidates=this.branching?[...this.frontier]:Array.from({length:this.total},(_,index)=>index);
    let nextDistance=Infinity;
    if(this.growthDistances)for(const index of candidates)if(this.branching||this.domains[index].length>1)nextDistance=Math.min(nextDistance,this.growthDistances[index]);
    candidates.forEach(index=>{
      const domain=this.domains[index];if(!this.branching&&domain.length<=1)return;
      if(this.growthDistances&&this.growthDistances[index]!==nextDistance)return;
      let sum=0,logSum=0;for(const tile of domain){const weight=this.weights[index][tile];sum+=weight;logSum+=weight*Math.log(weight);}
      const heightBias=this.archProfile&&this.archProfile.bottomUp?0.3*(this.coordinates(index).y/Math.max(1,this.config.grid.ny)):0;
      const entropy=Math.log(sum)-logSum/sum+heightBias+this.random.next()*1e-7;
      if(entropy<minimum){minimum=entropy;best=index;}
    });return best;
  }

  weightedChoice(options,index){
    const effective=t=>{
      let weight=this.weights[index][t];
      const {nx,ny,nz}=this.config.grid,{x,y,z}=this.coordinates(index);
      if(this.archProfile&&this.archProfile.coherence>0){
        const coh=this.archProfile.coherence;
        const isVoid=t===this.voidVariantIndex;
        const modId=this.variants[t].module;
        let sameSolid=0,adjVoid=0;
        for(const [dx,dy,dz]of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0]]){
          const a=x+dx,b=y+dy,c=z+dz;if(a<0||a>=nx||b<0||b>=ny||c<0||c>=nz)continue;
          const nd=this.domains[a+nx*(c+nz*b)];if(nd.length!==1)continue;
          const nv=nd[0];
          if(nv===this.voidVariantIndex){if(dy===0&&y>0)adjVoid++;}
          else if(this.variants[nv].module===modId)sameSolid++;
        }
        if(isVoid&&y>0&&adjVoid>0)weight*=1+coh*0.9*adjVoid;
        if(!isVoid&&sameSolid>0)weight*=1+coh*Math.min(2,sameSolid);
      }
      if(!this.config.varyBranches)return weight;
      const key=verticalPathKey(this.variants[t]);if(!key)return weight;
      for(const [dx,dy,dz]of [[0,2,0],[0,-2,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]){
        const a=x+dx,b=y+dy,c=z+dz;if(a<0||a>=nx||b<0||b>=ny||c<0||c>=nz)continue;
        const domain=this.domains[a+nx*(c+nz*b)];if(domain.length===1&&verticalPathKey(this.variants[domain[0]])===key)weight*=dy?.03:.15;
      }
      return weight;
    };
    const weights=options.map(effective);let r=this.random.next()*weights.reduce((a,b)=>a+b,0);for(let i=0;i<options.length;i++){r-=weights[i];if(r<=0)return options[i];}return options.at(-1);
  }

  advance(){
    if(!['ready','running'].includes(this.status))return this.status;
    if(this.decisions>50000||performance.now()>this.deadline){this.status='limit';this.message='Search limit reached. Relax a rule or try another seed.';return this.status;}
    this.status='running';const cell=this.chooseCell();
    if(cell<0){this.status='solved';this.message='Assembly complete';return this.status;}
    if(this.branching&&this.domains[cell].length===1){this.growCell(cell);this.growthSteps++;if(this.complete()){this.status='solved';this.message='Assembly complete';}return this.status;}
    this.stack.push({mark:this.trail.length,cell,remaining:[...this.domains[cell]],growthMark:this.growthOrder.length});
    while(this.stack.length){
      if(performance.now()>this.deadline||this.backtracks>20000){this.status='limit';this.message='Search limit reached. Relax a rule or try another seed.';return this.status;}
      const frame=this.stack.at(-1);
      this.rollback(frame.mark);
      this.trimGrowth(frame.growthMark);
      if(!frame.remaining.length){this.stack.pop();continue;}
      const chosen=this.weightedChoice(frame.remaining,frame.cell);
      // Orientations of the same tile with identical sockets have the same constraints.
      const patterns=this.connectionPatterns;
      frame.remaining=frame.remaining.filter(t=>patterns ? patterns[t]!==patterns[chosen] : t!==chosen);
      this.setDomain(frame.cell,[chosen]);this.lastCell=frame.cell;this.decisions++;
      if(this.propagate([frame.cell])){
        if(this.branching){this.growCell(frame.cell);this.growthSteps++;}
        if(this.complete()){this.status='solved';this.message='Assembly complete';}
        return this.status;
      }
      this.backtracks++;
    }
    this.status='unsatisfiable';this.message='No assembly satisfies this combination of rules.';return this.status;
  }

  solve(maxMs=10000){this.deadline=performance.now()+maxMs;while(['ready','running'].includes(this.status))this.advance();return this.snapshot();}

  snapshot(){
    const chosen=Int16Array.from(this.domains.map((d,index)=>d.length===1&&(!this.branching||this.grown[index]||this.seedCells.has(index))?d[0]:-1));
    const counts={};let resolved=0,placed=0;
    chosen.forEach(t=>{if(t<0)return;resolved++;const variant=this.variants[t];counts[variant.module]=(counts[variant.module]||0)+1;if(this.byModule.get(variant.module).kind!=='void')placed++;});
    return {seed:this.seed,status:this.status,message:this.message,chosen,remaining:Uint16Array.from(this.domains.map(d=>d.length)),variants:this.variants,lastCell:this.lastCell,lastParent:this.lastParent,
      stats:{total:this.total,resolved,placed,decisions:this.decisions,backtracks:this.backtracks,milliseconds:Math.round(performance.now()-this.started),counts,seedCount:this.branching?1:this.seedCells.size,growingFromPins:!!this.growthDistances,branching:this.branching,grown:this.growthOrder.length,growthSteps:this.growthSteps,growthOrigin:this.branching?this.coordinates(this.originIndex):null}};
  }
}
