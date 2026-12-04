import { generatedSolverPools } from './generated-solver-pools.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { SeededRandom, WFCSolver } from '../app/wfc-studio/src/solver.js';
import { DIRECTIONS } from '../app/wfc-studio/src/model.js';
import { jointAllowed } from '../app/wfc-studio/src/line-tile-joints.js';
import { groundConnectivity } from '../app/wfc-studio/src/ground-connectivity.js';
import { outcomeSnapshot } from '../app/wfc-studio/src/outcome-transfer.js';

const ring = [[0,0],[1,0],[2,0],[2,1],[2,2],[1,2],[0,2],[0,1]];
const occupied = (x,y,z,nx,nz) => x + nx * (z + nz * y);
const position = (i, nx, nz) => [i % nx, Math.floor(i / (nx * nz)), Math.floor(i / nx) % nz];
const faceVector = d => [d.dx,d.dy,d.dz];
const toSolverTile = (module, rotations = false) => ({
  ...module, kind:'custom', enabled:true, weight:1, min:0, max:null, rotations,
  sockets:module.faceProfiles.map(p => p.length ? 'A' : '0'),
});
function centreTile(id, faces, hub, placement = 'true') {
  return toSolverTile({
    id, name:id.replaceAll('-', ' '), valency:faces.length, placement,
    faceProfiles:DIRECTIONS.map((_,index)=>faces.includes(index)?[[0,0,0]]:[]),
    geometry:{lines:faces.map(index=>({a:hub,b:faceVector(DIRECTIONS[index]).map(value=>value*.5)})),positions:[],indices:[],originalSize:[1,1,1]},
  });
}
function config(height, modules, extra = {}) {
  return {
    grid:{nx:3,ny:height,nz:3,size:.5,dimension:'3d',boundary:'closed'},
    modules, functions:'', faceMatch:true, openGround:true,
    jointAngles:{min:120,max:180}, requireBaseContact:true, growFromPins:false,
    ...extra,
  };
}
function rhythm(height, version, seed, pools) {
  const bloomLayers = height === 9
    ? [[8], [4,8], [5,8]][version]
    : [[17], [8,17], [5,11,17]][version];
  const atBloom = bloomLayers.map(y=>`y==${y}`).join(' || ');
  const petals=[];
  const profiles=new Map();
  for(const [index,[x,z]] of ring.entries()){
    const neighbours=[ring[(index+7)%8],ring[(index+1)%8]];
    const edges=neighbours.map(([a,b])=>DIRECTIONS.findIndex(d=>d.dx===a-x&&d.dy===0&&d.dz===b-z));
    profiles.set(`(x==${x} && z==${z})`,edges);
  }
  const body=pools.centre.map(module=>toSolverTile(module)).map(module=>{
    const degreeRule=module.valency===4?'true':'y>0';
    const sides=module.sockets.flatMap((socket,index)=>socket==='0'?[]:[index]);
    const rim=[...profiles].filter(([,edges])=>edges.every(edge=>sides.includes(edge))).map(([where])=>where);
    if(rim.length){
      const horizontal=sides.map(index=>DIRECTIONS[index]).filter(d=>d.dy===0);
      const outward=[-horizontal.reduce((sum,d)=>sum+d.dx,0),0,-horizontal.reduce((sum,d)=>sum+d.dz,0)];
      for(const variant of [0,1]){
        const curve=.055+version*.018+variant*.012;
        const bloomTile=centreTile(`floral-${module.id}-${variant}`,sides,[outward[0]*curve,.105+variant*.025,outward[2]*curve],degreeRule);
        petals.push({...bloomTile,weight:module.valency===4?5:1,formula:`(${atBloom}) && (${rim.join(' || ')}) ? 100 : 0.08`});
      }
    }
    const phases=[[],[],[],[]];
    for(const [index,[x,z]] of ring.entries()){
      for(const phase of [0,1]){
        const next=ring[(index+((index+phase)%2===0?1:7))%8];
        const across=DIRECTIONS.findIndex(d=>d.dx===next[0]-x&&d.dy===0&&d.dz===next[1]-z);
        if(!sides.includes(across))continue;
        for(const up of [false,true]){
          if(!sides.includes(up?2:3))continue;
          const parity=up?0:1;
          phases[phase*2+parity].push(`(x==${x} && z==${z})`);
        }
      }
    }
    const loops=phases.flatMap((cells,phase)=>cells.length?[`((y+${version})%4==${phase} && (${cells.join(' || ')}))`]:[]);
    const loopBias=loops.length?`(y>0 && (${loops.join(' || ')}) ? 14 : 1)`:'1';
    return {...module,placement:degreeRule,weight:module.valency===4?5:1,formula:loopBias};
  });
  const candidates=[];
  const explored=new Set();
  const layers=bloomLayers.map(y=>y+1);
  for(let attempt=0;attempt<16;attempt++){
    const candidateSeed=seed+attempt*104729;
    const rng=new SeededRandom(candidateSeed);
    const samples=sampleOffsetTiles(pools,rng,[6,12]);
    samples.forEach(module=>explored.add(module.id));
    const offsets=samples.map(module=>({
      ...toSolverTile(module,true),
      placement:module.valency===4?'true':'y>0',
      weight:module.valency===4?2:.4,
    }));
    const settings=config(height,[...body,...petals,...offsets]);
    const outcome=solve(settings,candidateSeed,{bloomLayers:layers},1800);
    if(!outcome||outcome.metrics.mix[4]<=outcome.metrics.mix[3])continue;
    outcome.metrics.offsetTiles=countOffsetPlacements(outcome,samples);
    candidates.push(outcome);
  }
  const appeal=({metrics})=>metrics.rimJoins*5+metrics.sideLoops*3+metrics.mix[4]*.45;
  candidates.sort((a,b)=>appeal(b)-appeal(a));
  console.log(`Floral ${height}, motif ${version+1}: ${candidates.length} accepted; ${explored.size} offset families tried.`);
  const [best]=candidates;
  if(best)Object.assign(best.metrics,{eligible:pools.eligible,offsetFamiliesTried:explored.size});
  return best;
}
function floralConnections(adjacency, nx, ny, nz, layers) {
  const linked=(a,b)=>adjacency[occupied(...a,nx,nz)].includes(occupied(...b,nx,nz));
  const isLoop=points=>points.every((point,index)=>linked(point,points[(index+1)%points.length]));
  let rimJoins=0, sideLoops=0;
  for(const layer of layers)for(const [index,[x,z]] of ring.entries()){
    const [a,b]=ring[(index+1)%ring.length];
    if(linked([x,layer-1,z],[a,layer-1,b]))rimJoins++;
  }
  for(let y=0;y<ny-1;y++)for(const [index,[x,z]] of ring.entries()){
    const [a,b]=ring[(index+1)%ring.length];
    if(isLoop([[x,y,z],[a,y,b],[a,y+1,b],[x,y+1,z]]))sideLoops++;
  }
  return {rimJoins,sideLoops};
}
function solve(settings, seed, extra = {}, ms = 1400) {
  const engine=new WFCSolver(settings,seed);
  engine.deadline=performance.now()+ms;
  const frames=[engine.snapshot().chosen];
  while(['ready','running'].includes(engine.status)){
    engine.advance();
    frames.push(engine.snapshot().chosen);
  }
  const result=engine.snapshot();
  if(result.status!=='solved'||result.stats.placed!==settings.grid.nx*settings.grid.ny*settings.grid.nz||!groundConnectivity(result,settings).valid) return null;
  const {nx,ny,nz}=settings.grid;
  let joins=0;
  const roots=[];
  const adjacency=Array.from(result.chosen,()=>[]);
  const layers=new Set();
  for(let i=0;i<result.chosen.length;i++){
    const variant=result.variants[result.chosen[i]];
    const [x,y,z]=position(i,nx,nz);
    if(variant.module!=='void'){
      layers.add(y);
      if(y===0&&variant.sockets[3]!=='0')roots.push(i);
    }
    for(const d of [0,2,4]){
      const dir=DIRECTIONS[d],a=x+dir.dx,b=y+dir.dy,c=z+dir.dz;
      if(a>=nx||b>=ny||c>=nz)continue;
      const peer=occupied(a,b,c,nx,nz);
      const other=result.variants[result.chosen[peer]];
      if(!jointAllowed(variant,other,d,settings.jointAngles))throw Error('WFC joint check failed');
      if(variant.sockets[d]!=='0'){
        joins++;
        adjacency[i].push(peer);
        adjacency[peer].push(i);
      }
    }
  }
  if(layers.size!==ny||roots.length<3) return null;
  const connected=new Set([roots[0]]);
  for(const cell of connected) for(const neighbour of adjacency[cell]) connected.add(neighbour);
  if(connected.size!==result.stats.placed) return null;
  const floral=extra.bloomLayers?floralConnections(adjacency,nx,ny,nz,extra.bloomLayers):{};
  const snapshot=outcomeSnapshot(result,settings);
  const used=new Set(snapshot.cells.map(cell=>cell.module));
  snapshot.modules=snapshot.modules.filter(module=>used.has(module.id));
  const valencies=Object.fromEntries(snapshot.modules.map(module=>[module.id,module.valency]));
  const mix={2:0,3:0,4:0};
  snapshot.cells.forEach(cell=>mix[valencies[cell.module]]++);
  const variantIds=new Map(), animationTiles=[], animationModules=new Set(), steps=[];
  let previous=new Int16Array(result.chosen.length).fill(-1);
  for(const frame of frames){
    const delta=[];
    frame.forEach((choice,index)=>{
      if(choice===previous[index])return;
      const variant=result.variants[choice];
      if(!variant||variant.module==='void'){
        if(previous[index]>=0&&result.variants[previous[index]].module!=='void')delta.push(index,-1);
        return;
      }
      if(!variantIds.has(choice)){
        variantIds.set(choice,animationTiles.length);
        animationTiles.push({module:variant.module,quaternion:variant.quaternion});
        animationModules.add(variant.module);
      }
      delta.push(index,variantIds.get(choice));
    });
    if(delta.length)steps.push(delta);
    previous=frame;
  }
  const animation={
    steps, tiles:animationTiles,
    modules:settings.modules.filter(module=>animationModules.has(module.id)&&!used.has(module.id))
      .map(({id,valency,geometry})=>({id,valency,geometry})),
  };
  return {snapshot,animation,metrics:{...extra,...floral,joins,mix,types:used.size,decisions:result.stats.decisions}};
}
function sampleOffsetTiles(pools, rng, sizes) {
  return [3,4].flatMap((degree,group)=>{
    const choices=pools.offset.filter(module=>module.valency===degree);
    for(let index=choices.length-1;index>0;index--){
      const pick=Math.floor(rng.next()*(index+1));
      [choices[index],choices[pick]]=[choices[pick],choices[index]];
    }
    return choices.slice(0,sizes[group]);
  });
}
function countOffsetPlacements(outcome,samples) {
  const ids=new Set(samples.map(module=>module.id));
  return outcome.snapshot.cells.filter(cell=>ids.has(cell.module)).length;
}
function differences(a,b){
  const key=c=>[c.x,c.y,c.z].join(',');
  const cells=new Map(a.snapshot.cells.map(c=>[key(c),c.module+':'+c.turn]));
  let changed=0;
  for(const cell of b.snapshot.cells){
    const id=key(cell);
    if(cells.get(id)!==cell.module+':'+cell.turn)changed++;
    cells.delete(id);
  }
  return changed+cells.size;
}
function catalogueOutcomes(height, pools, style) {
  const isRandom=style==='random';
  const candidates=[];
  const explored=new Set();
  for(let attempt=0;attempt<40;attempt++){
    const seed=(isRandom?7600000:4100000)+height*10000+attempt*45341;
    const rng=new SeededRandom(seed);
    const samples=sampleOffsetTiles(pools,rng,[8,16]);
    samples.forEach(module=>explored.add(module.id));
    const modules=[
      ...pools.centre.map(module=>toSolverTile(module)),
      ...samples.map(module=>toSolverTile(module,true)),
    ].map(module=>({
      ...module,
      weight:(module.valency===4?(isRandom?4:8):1)*(.65+.7*rng.next()),
    }));
    const outcome=solve(config(height,modules,{varietySeed:seed}),seed,{},1600);
    if(!outcome||outcome.metrics.mix[4]<=outcome.metrics.mix[3])continue;
    outcome.metrics.offsetTiles=countOffsetPlacements(outcome,samples);
    candidates.push(outcome);
  }
  if(isRandom){
    const diversity=({snapshot})=>{
      const counts=Object.values(snapshot.usage);
      return -counts.reduce((sum,count)=>sum+(count/snapshot.cells.length)*Math.log(count/snapshot.cells.length),0);
    };
    candidates.sort((a,b)=>diversity(b)-diversity(a));
    const picks=candidates.splice(0,1);
    while(picks.length<3&&candidates.length){
      const novelty=option=>Math.min(...picks.map(pick=>differences(pick,option)));
      candidates.sort((a,b)=>novelty(b)-novelty(a)||diversity(b)-diversity(a));
      picks.push(candidates.shift());
    }
    console.log(`Random, ${height} layers: ${picks.length+candidates.length} accepted; ${explored.size} offset families tried.`);
    return picks.map(option=>({...option,metrics:{...option.metrics,eligible:pools.eligible,offsetFamiliesTried:explored.size}}));
  }
  const highValency=(a,b)=>b.metrics.mix[4]-a.metrics.mix[4]||b.metrics.types-a.metrics.types;
  candidates.sort(highValency);
  const picks=candidates.splice(0,1);
  while(picks.length<3&&candidates.length){
    const novelty=option=>Math.min(...picks.map(pick=>differences(pick,option)));
    candidates.sort((a,b)=>{
      const score=option=>option.metrics.mix[4]*2+novelty(option)+option.metrics.offsetTiles*.35;
      return score(b)-score(a)||highValency(a,b);
    });
    picks.push(candidates.shift());
  }
  console.log(`More options, ${height} layers: ${picks.length+candidates.length} accepted; ${explored.size} offset tile families tried.`);
  return picks.map(option=>({...option,metrics:{...option.metrics,eligible:pools.eligible,offsetFamiliesTried:explored.size}}));
}
function mixedNine(pools) {
  const candidates=[];
  for(let attempt=0;attempt<24;attempt++){
    const seed=931771+attempt*104729;
    const rng=new SeededRandom(seed);
    const samples=sampleOffsetTiles(pools,rng,[4,8]);
    const modules=[...pools.centre,...samples].map(module=>({
      ...toSolverTile(module,samples.includes(module)),
      placement:module.valency===2?'y>0':'true',
      weight:({2:1.15,3:2.4,4:5})[module.valency]*(.75+.5*rng.next()),
    }));
    const outcome=solve(config(9,modules,{varietySeed:seed}),seed,{},2100);
    if(!outcome||[2,3,4].some(degree=>!outcome.metrics.mix[degree]))continue;
    outcome.metrics.offsetTiles=countOffsetPlacements(outcome,samples);
    candidates.push(outcome);
  }
  const picks=[];
  while(picks.length<6&&candidates.length){
    const novelty=option=>picks.length?Math.min(...picks.map(pick=>differences(pick,option))):0;
    const score=option=>novelty(option)+option.metrics.joins*.35+Math.min(15,option.metrics.mix[2]);
    candidates.sort((a,b)=>score(b)-score(a));
    picks.push(candidates.shift());
  }
  if(picks.length!==6)throw Error('Expected six connected V2/V3/V4 options; found '+picks.length);
  return {style:'mixed',height:9,options:picks};
}
function horizontalOutcomes(width, pools) {
  const count = width === 9 ? 6 : 4;
  const grid = {nx:width, ny:3, nz:3, size:.5, dimension:'3d', boundary:'closed'};
  const candidates = [];
  for (let attempt = 0; attempt < 30; attempt++) {
    const seed = 516431 + width * 1000 + attempt * 52321;
    const rng = new SeededRandom(seed);
    const offsets = sampleOffsetTiles(pools, rng, [4, 8]);
    const modules = [...pools.centre, ...offsets].map(module => ({
      ...toSolverTile(module, offsets.includes(module)),
      placement: module.valency === 2 ? 'y>0' : 'true',
      weight: ({2:1.35, 3:2.4, 4:4.4})[module.valency] * (.75 + rng.next() * .5),
    }));
    const option = solve(config(3, modules, {grid, varietySeed:seed}), seed, {}, 2200);
    if (!option || [2,3,4].some(degree => !option.metrics.mix[degree])) continue;
    option.metrics.offsetTiles = countOffsetPlacements(option, offsets);
    candidates.push(option);
  }

  const options = [];
  while (options.length < count && candidates.length) {
    const variety = option => options.length ? Math.min(...options.map(accepted => differences(accepted, option))) : 0;
    const score = option => variety(option) + .35 * option.metrics.joins + Math.min(18, option.metrics.mix[2]);
    candidates.sort((a,b) => score(b) - score(a));
    options.push(candidates.shift());
  }
  if (options.length !== count) throw Error('Expected ' + count + ' horizontal outcomes for width ' + width);
  return {style:'horizontal', width, height:3, options};
}

const outputFile=new URL('../app/curve-studio/workshop-exploration.json',import.meta.url);
if (process.argv.includes('--horizontal')) {
  const groups = JSON.parse(readFileSync(outputFile)).filter(group => group.style !== 'horizontal');
  const pools = generatedSolverPools({includeV2:true});
  for (const width of [9,18]) {
    const group = horizontalOutcomes(width, pools);
    groups.push(group);
    console.log('Horizontal', width, group.options.map(option => [option.snapshot.seed, option.metrics.mix]));
  }
  writeFileSync(outputFile, JSON.stringify(groups));
} else if (process.argv.includes('--mixed-nine')) {
  const groups=JSON.parse(readFileSync(outputFile)).filter(group=>group.style!=='mixed');
  const group=mixedNine(generatedSolverPools({includeV2:true}));
  groups.push(group);
  writeFileSync(outputFile,JSON.stringify(groups));
  console.log('Mixed 3 × 9 × 3',group.options.map(o=>[o.snapshot.seed,o.metrics.mix]));
} else {
  const allStyles=['rhythm','random','more'];
  const styles=process.argv.includes('--more-only')?['more']
    : process.argv.includes('--floral-random-only')?['rhythm','random']:allStyles;
  const groups=JSON.parse(readFileSync(outputFile)).filter(group=>!styles.includes(group.style));
  const pools=generatedSolverPools();
  for(const style of styles){
    for(const height of [9,18]){
      const options=style==='rhythm'
        ? [0,1,2].map(i=>rhythm(height,i,65000+height*100+i,pools))
        : catalogueOutcomes(height,pools,style);
      if(options.length!==3||options.some(option=>!option))throw Error('Expected three solved options for '+style+' / '+height);
      groups.push({style,height,options});
      console.log(style,height,options.map(({snapshot,metrics})=>[snapshot.seed,snapshot.cells.length,metrics.mix,metrics.sideLoops,metrics.offsetTiles]));
    }
  }
  const displayOrder=[...allStyles,'mixed','horizontal'];
  groups.sort((a,b)=>displayOrder.indexOf(a.style)-displayOrder.indexOf(b.style)||a.height-b.height);
  writeFileSync(outputFile,JSON.stringify(groups));
}
