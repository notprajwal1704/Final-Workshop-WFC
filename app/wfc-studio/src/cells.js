import {activateColourRules,ruleColour,ruleHex,normaliseColourRules} from './colour-rules.js';
export const CELL_SIZE_MM=100;
export const CELL_SIZE=0.1; // metres internally; exports use millimetres
export const PALETTE=[
  {name:'Orange',hex:'#F8B878'},
  {name:'Purple',hex:'#D4BBFF'},
  {name:'Green',hex:'#A8D5BA'},
  {name:'Cyan',hex:'#9AD0D3'}
];

export const COLOR_FAMILIES = [
  {
    name: 'Orange',
    base: '#F8B878',
    hues: [
      { name: 'Peach', hex: '#FED7AA' },
      { name: 'Soft Orange', hex: '#FDBA74' },
      { name: 'Orange', hex: '#F8B878' },
      { name: 'Tangerine', hex: '#F97316' },
      { name: 'Terracotta', hex: '#C2410C' },
      { name: 'Rust', hex: '#9A3412' }
    ]
  },
  {
    name: 'Purple',
    base: '#D4BBFF',
    hues: [
      { name: 'Lavender', hex: '#EDE9FE' },
      { name: 'Soft Purple', hex: '#DDD6FE' },
      { name: 'Purple', hex: '#D4BBFF' },
      { name: 'Violet', hex: '#A855F7' },
      { name: 'Royal Purple', hex: '#7E22CE' },
      { name: 'Plum', hex: '#581C87' }
    ]
  },
  {
    name: 'Green',
    base: '#A8D5BA',
    hues: [
      { name: 'Mint', hex: '#D1FAE5' },
      { name: 'Sage', hex: '#A7F3D0' },
      { name: 'Green', hex: '#A8D5BA' },
      { name: 'Emerald', hex: '#10B981' },
      { name: 'Forest', hex: '#047857' },
      { name: 'Pine', hex: '#064E3B' }
    ]
  },
  {
    name: 'Cyan',
    base: '#9AD0D3',
    hues: [
      { name: 'Ice', hex: '#CFFAFE' },
      { name: 'Soft Cyan', hex: '#A5F3FC' },
      { name: 'Cyan', hex: '#9AD0D3' },
      { name: 'Teal', hex: '#06B6D4' },
      { name: 'Ocean', hex: '#0E7490' },
      { name: 'Deep Sea', hex: '#164E63' }
    ]
  },
  {
    name: 'Blue',
    base: '#3B82F6',
    hues: [
      { name: 'Sky', hex: '#E0F2FE' },
      { name: 'Cornflower', hex: '#93C5FD' },
      { name: 'Classic Blue', hex: '#3B82F6' },
      { name: 'Cobalt', hex: '#2563EB' },
      { name: 'Navy', hex: '#1D4ED8' },
      { name: 'Midnight', hex: '#1E3A8A' }
    ]
  },
  {
    name: 'Rose',
    base: '#FB7185',
    hues: [
      { name: 'Blush', hex: '#FFE4E6' },
      { name: 'Pink', hex: '#FDA4AF' },
      { name: 'Rose', hex: '#FB7185' },
      { name: 'Crimson', hex: '#E11D48' },
      { name: 'Ruby', hex: '#BE123C' },
      { name: 'Wine', hex: '#881337' }
    ]
  },
  {
    name: 'Amber',
    base: '#F59E0B',
    hues: [
      { name: 'Cream', hex: '#FEF3C7' },
      { name: 'Yellow', hex: '#FDE68A' },
      { name: 'Amber', hex: '#F59E0B' },
      { name: 'Ochre', hex: '#D97706' },
      { name: 'Bronze', hex: '#B45309' },
      { name: 'Umber', hex: '#78350F' }
    ]
  },
  {
    name: 'Slate',
    base: '#64748B',
    hues: [
      { name: 'Mist', hex: '#F1F5F9' },
      { name: 'Silver', hex: '#CBD5E1' },
      { name: 'Slate', hex: '#94A3B8' },
      { name: 'Steel', hex: '#64748B' },
      { name: 'Charcoal', hex: '#334155' },
      { name: 'Graphite', hex: '#0F172A' }
    ]
  }
];

export const ALL_SWATCHES = COLOR_FAMILIES.flatMap(fam => fam.hues);
export const cellKey=({x,y,z})=>`${x},${y},${z}`;
export const defaultGradient=()=>({enabled:false,preset:'palette',axis:'x',reverse:false,start:PALETTE[0].hex,end:PALETTE[3].hex});
export const defaultView=()=>({lighting:'shaded',shadows:true,voids:'hidden',fill:'solid'});
export function gradientStops(gradient){
  if(gradient.preset==='warm')return [PALETTE[0].hex,PALETTE[1].hex];
  if(gradient.preset==='cool')return [PALETTE[2].hex,PALETTE[3].hex];
  if(gradient.preset==='custom')return [gradient.start,gradient.end];
  return PALETTE.map(p=>p.hex);
}
export function gradientColor(gradient,cell,grid){
  if(!gradient?.enabled)return null;
  let t;
  if(gradient.axis==='radial'){
    const distances=['x','y','z'].map((axis,i)=>{const n=grid[['nx','ny','nz'][i]];return n>1?(cell[axis]-(n-1)/2)/((n-1)/2):0;});
    const axes=[grid.nx,grid.ny,grid.nz].filter(n=>n>1).length;
    t=axes?Math.hypot(...distances)/Math.sqrt(axes):0;
  }else{const n=grid['n'+gradient.axis];t=n>1?cell[gradient.axis]/(n-1):0;}
  t=Math.max(0,Math.min(1,gradient.reverse?1-t:t));
  const stops=gradientStops(gradient),position=t*(stops.length-1),i=Math.min(stops.length-2,Math.floor(position)),fraction=position-i;
  const rgb=hex=>hex.slice(1).match(/../g).map(h=>parseInt(h,16));
  const a=rgb(stops[i]),b=rgb(stops[i+1]);
  return '#'+a.map((v,c)=>Math.round(v+(b[c]-v)*fraction).toString(16).padStart(2,'0')).join('').toUpperCase();
}
export function cellCoordinates(index,{nx,nz}){return {x:index%nx,y:Math.floor(index/(nx*nz)),z:Math.floor(index/nx)%nz};}
export function cellBounds(cell,grid){
  const sx = grid?.sizeX ?? grid?.size ?? CELL_SIZE;
  const sy = grid?.sizeY ?? grid?.size ?? CELL_SIZE;
  const sz = grid?.sizeZ ?? grid?.size ?? CELL_SIZE;
  const min=[(cell.x-grid.nx/2)*sx,cell.y*sy,(cell.z-grid.nz/2)*sz];
  // Calculate both faces from lattice coordinates so shared faces coincide exactly.
  const max=[(cell.x+1-grid.nx/2)*sx,(cell.y+1)*sy,(cell.z+1-grid.nz/2)*sz];
  return {min,max,center:min.map((v,i)=>(v+max[i])/2),size:[sx,sy,sz]};
}
export function cellColor(appearance,grid,index,module){
  const cell=cellCoordinates(index,grid);
  if(appearance?.colourRules?.enabled){
    if(module)return ruleHex(ruleColour(module));
    const pin=appearance.colourPins?.find(p=>p.x===cell.x&&p.y===cell.y&&p.z===cell.z);
    return pin?ruleHex(pin.colour):'#D5DDD8';
  }
  return appearance?.cellColors?.[cellKey(cell)]||gradientColor(appearance?.gradient,cell,grid)||appearance?.modules?.find(m=>m.id===module?.id)?.color||module?.color||PALETTE[2].hex;
}
export function latticePositions(grid){
  const {nx,ny,nz}=grid;
  const sx = grid?.sizeX ?? grid?.size ?? CELL_SIZE;
  const sy = grid?.sizeY ?? grid?.size ?? CELL_SIZE;
  const sz = grid?.sizeZ ?? grid?.size ?? CELL_SIZE;
  const x0=-nx*sx/2,z0=-nz*sz/2;
  const points=[];
  for(let y=0;y<=ny;y++)for(let z=0;z<=nz;z++)points.push(x0,y*sy,z0+z*sz,x0+nx*sx,y*sy,z0+z*sz);
  for(let x=0;x<=nx;x++)for(let z=0;z<=nz;z++)points.push(x0+x*sx,0,z0+z*sz,x0+x*sx,ny*sy,z0+z*sz);
  for(let x=0;x<=nx;x++)for(let y=0;y<=ny;y++)points.push(x0+x*sx,y*sy,z0,x0+x*sx,y*sy,z0+nz*sz);
  return points;
}
export function migrateProject(project){
  if(!project?.grid||!Array.isArray(project.modules))return project;
  if(project.appearanceVersion!==1){
    project.grid.size=CELL_SIZE;
    project.modules.forEach((m,i)=>{m.color=PALETTE[m.kind==='void'?3:Math.max(0,i-1)%4].hex;m.scale=Math.min(1,m.scale);});
    project.appearanceVersion=1;
  } else {
    project.grid.size=project.grid.size||CELL_SIZE;
  }
  project.modules.forEach(m=>{
    if(m.kind==='custom'){
      m.preserveScale=true;
      if(m.rotations===undefined)m.rotations=false;
      if(m.scale===undefined)m.scale=1;
      if(m.offsetX===undefined)m.offsetX=0;
      if(m.offsetY===undefined)m.offsetY=0;
      if(m.offsetZ===undefined)m.offsetZ=0;
    }
  });
  project.cellColors??={}; project.cellStyles??={}; project.globalCellStyle??="wireframe"; project.cellBoxScope??="colored_and_pins";
  project.gradient??=defaultGradient();project.view??=defaultView();
  project.simulation??={speed:8};
  project.growthOrigin??=null;
  if(project.colourRuleVersion!==1)Object.assign(project,activateColourRules(project));
  project.colourRules=normaliseColourRules(project.colourRules);
  project.colourPins??=[];
  return project;
}

export function getCellBoxLinePoints(style = 'wireframe') {
  const corners = [
    [-0.5, -0.5, -0.5], // 0: LBF
    [ 0.5, -0.5, -0.5], // 1: RBF
    [ 0.5, -0.5,  0.5], // 2: RFF
    [-0.5, -0.5,  0.5], // 3: LFF
    [-0.5,  0.5, -0.5], // 4: LBT
    [ 0.5,  0.5, -0.5], // 5: RBT
    [ 0.5,  0.5,  0.5], // 6: RFT
    [-0.5,  0.5,  0.5]  // 7: LFT
  ];
  const lines = [];
  function addSegment(a, b) { lines.push(...a, ...b); }

  // 12 cube edges
  addSegment(corners[0], corners[1]);
  addSegment(corners[1], corners[2]);
  addSegment(corners[2], corners[3]);
  addSegment(corners[3], corners[0]);
  addSegment(corners[4], corners[5]);
  addSegment(corners[5], corners[6]);
  addSegment(corners[6], corners[7]);
  addSegment(corners[7], corners[4]);
  addSegment(corners[0], corners[4]);
  addSegment(corners[1], corners[5]);
  addSegment(corners[2], corners[6]);
  addSegment(corners[3], corners[7]);

  if (style === 'triangulated') {
    // Cross diagonals (X-bracing) on 4 vertical faces
    addSegment(corners[3], corners[6]);
    addSegment(corners[2], corners[7]);
    addSegment(corners[0], corners[5]);
    addSegment(corners[1], corners[4]);
    addSegment(corners[0], corners[7]);
    addSegment(corners[3], corners[4]);
    addSegment(corners[1], corners[6]);
    addSegment(corners[2], corners[5]);
  } else if (style === 'triangulated_full') {
    addSegment(corners[3], corners[6]);
    addSegment(corners[2], corners[7]);
    addSegment(corners[0], corners[5]);
    addSegment(corners[1], corners[4]);
    addSegment(corners[0], corners[7]);
    addSegment(corners[3], corners[4]);
    addSegment(corners[1], corners[6]);
    addSegment(corners[2], corners[5]);
    addSegment(corners[0], corners[2]);
    addSegment(corners[1], corners[3]);
    addSegment(corners[4], corners[6]);
    addSegment(corners[5], corners[7]);
  } else if (style === 'space_truss') {
    addSegment(corners[0], corners[6]);
    addSegment(corners[1], corners[7]);
    addSegment(corners[2], corners[4]);
    addSegment(corners[3], corners[5]);
  }
  return lines;
}
