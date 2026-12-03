import {lineFaceConnections} from './line-tile-joints.js';
import {CELL_SIZE,PALETTE,defaultGradient,defaultView} from './cells.js';
import {RULE_COLOURS,ruleColour,defaultColourRules} from './colour-rules.js';
export const FACE_NAMES=['+X','−X','+Y','−Y','+Z','−Z'];
export const DIRECTIONS=[{dx:1,dy:0,dz:0,opposite:1},{dx:-1,dy:0,dz:0,opposite:0},{dx:0,dy:1,dz:0,opposite:3},{dx:0,dy:-1,dz:0,opposite:2},{dx:0,dy:0,dz:1,opposite:5},{dx:0,dy:0,dz:-1,opposite:4}];
export const DEFAULT_FUNCTIONS='# Named functions can be used in module weight and placement formulas.\nband(u) = 0.5 + 0.5 * sin(u * PI * 4)\nedge(x, z) = x == 0 || z == 0 || x == nx - 1 || z == nz - 1';
const module=(id,name,kind,sockets,weight,color,rotations=true)=>({id,name,kind,sockets,weight,color,rotations,enabled:true,formula:'1',placement:'true',min:0,max:null,scale:1,geometry:null});
export function defaultProject(){return {
  version:1,appearanceVersion:1,colourRuleVersion:1,colourRules:defaultColourRules(false),colourPins:[],simulation:{speed:8},cellColors:{},gradient:defaultGradient(),view:defaultView(),name:'Untitled assembly',grid:{nx:12,ny:1,nz:12,size:CELL_SIZE,dimension:'2d',boundary:'open'},seed:42,outcomeCount: 16,functions:DEFAULT_FUNCTIONS,growFromPins:true,growthOrigin:null,firstCell:null,pins:[],blocked:[],socketPairs:[],connectedFacePairs:[],
  modules:[
    module('void','Void','void',['0','0','0','0','0','0'],0.8,PALETTE[3].hex,false),
    module('beam','Linear','beam',['A','A','0','0','0','0'],0.5,PALETTE[0].hex),
    module('elbow','Elbow','elbow',['A','0','0','0','A','0'],0.5,PALETTE[1].hex),
    module('tee','T-junction','tee',['A','A','0','0','A','0'],0.5,PALETTE[2].hex),
    module('hub','Cross','hub',['A','A','0','0','A','A'],0.5,PALETTE[3].hex,false),
    {...module('column','Column','column',['0','0','A','A','0','0'],0.5,PALETTE[1].hex,false),placement:'ny > 1'},
    module('cross3d','3D Cross','cross3d',['A','A','A','A','A','A'],0.5,PALETTE[2].hex,false)
  ]
};}

export function validateProject(project){
  if(!project||!Array.isArray(project.modules)||!project.grid)throw new Error('This is not a WFC Studio project.');
  if(typeof project.name!=='string'||project.name.length>80)throw new Error('Project name must have at most 80 characters.');
  if(typeof project.functions!=='string'||project.functions.length>30000)throw new Error('Function definitions must contain at most 30,000 characters.');
  const {nx,ny,nz,size}=project.grid;
  if([nx,ny,nz].some(n=>!Number.isInteger(n)||n<1||n>64))throw new Error('Each grid dimension must be an integer from 1 to 64.');
  if(nx*ny*nz>8192)throw new Error('Use at most 8,192 cells per outcome.');
  if(!Number.isFinite(size)||size<=0||size>50)throw new Error('Cell size must be between 1 and 50,000 mm.');
  if(project.cellColors!==undefined){
    if(!project.cellColors||typeof project.cellColors!=='object'||Array.isArray(project.cellColors)||Object.keys(project.cellColors).length>8192)throw new Error('Use at most 8,192 cell colours.');
    for(const [key,color] of Object.entries(project.cellColors))if(!/^(\d+),(\d+),(\d+)$/.test(key)||key.split(',').some(n=>Number(n)>63)||!/^#[0-9a-f]{6}$/i.test(color))throw new Error('A cell colour or coordinate is invalid.');
  }
  if(project.grid.dimension==='2d'&&ny!==1)throw new Error('A 2D grid has one Y layer.');
  if(project.colourRules&&typeof project.colourRules.enabled!=='boolean')throw new Error('Choose a valid colour rule mode.');
  if(project.colourRules?.version===2&&['horizontal','vertical'].some(direction=>!Array.isArray(project.colourRules[direction])))throw new Error('Colour rules need both sideways and up/down tables.');
  for(const direction of ['horizontal','vertical'])if(project.colourRules?.[direction]!==undefined){
    const matrix=project.colourRules[direction];
    if(!Array.isArray(matrix)||matrix.length!==5||matrix.some(row=>!Array.isArray(row)||row.length!==5||row.some(value=>typeof value!=='boolean')))throw new Error('Colour rules need a 5 × 5 table of allowed pairs.');
    if(matrix.some((row,i)=>row.some((value,j)=>value!==matrix[j][i])))throw new Error('Colour neighbour rules must match in both directions.');
  }
  if(project.simulation&&(!Number.isInteger(project.simulation.speed)||project.simulation.speed<1||project.simulation.speed>60))throw new Error('Animation speed must be 1–60 steps per second.');
  if(project.colourPins!==undefined){
    if(!Array.isArray(project.colourPins)||project.colourPins.length>8192)throw new Error('Use at most 8,192 colour pins.');
    for(const pin of project.colourPins)if(!RULE_COLOURS.some(c=>c.id===pin.colour)||[pin.x,pin.y,pin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('A colour pin lies outside the grid or has an invalid tile colour.');
  }
  if(project.gradient){const g=project.gradient;if(typeof g.enabled!=='boolean'||typeof g.reverse!=='boolean'||!['palette','warm','cool','custom'].includes(g.preset)||!['x','y','z','radial'].includes(g.axis)||![g.start,g.end].every(c=>/^#[0-9a-f]{6}$/i.test(c)))throw new Error('Choose a valid gradient preset, direction and colours.');}
  if(project.view){const v=project.view;if(!['flat','shaded'].includes(v.lighting)||typeof v.shadows!=='boolean'||!['hidden','outline','solid'].includes(v.voids)||(v.fill&&!['solid','wireframe','hollow'].includes(v.fill)))throw new Error('Choose valid lighting, shadow and void view options.');}
  if(!['open','closed','wrap'].includes(project.grid.boundary))throw new Error('Choose a valid boundary rule.');
  if(!Number.isInteger(project.seed)||Math.abs(project.seed)>2147483647)throw new Error('Seed must be an integer between −2,147,483,647 and 2,147,483,647.');
  if(!Number.isInteger(project.outcomeCount)||project.outcomeCount<1||project.outcomeCount>64)throw new Error('Generate between 1 and 64 outcomes.');
  if(!project.modules.length||project.modules.length>128)throw new Error('Use between 1 and 128 modules.');
  const ids=new Set();let active=0;
  for(const m of project.modules){
    if(typeof m.id!=='string'||!m.id||m.id.length>100||ids.has(m.id))throw new Error('Module IDs must be unique strings.');ids.add(m.id);
    if(typeof m.formula!=='string'||typeof m.placement!=='string')throw new Error(`${m.name}: formulas must be text expressions.`);
    if(m.enabled)active++;
    if(typeof m.name!=='string'||m.name.length>80)throw new Error('Module names must have at most 80 characters.');
    if(m.ruleColour!==undefined&&(!RULE_COLOURS.some(c=>c.id===m.ruleColour)||(m.kind==='void')!==(m.ruleColour==='void')))throw new Error(`${m.name}: choose a valid tile colour.`);
    if(!Array.isArray(m.sockets)||m.sockets.length!==6||m.sockets.some(s=>typeof s!=='string'||s.length>24))throw new Error(`${m.name}: define six face sockets, up to 24 characters each.`);
    if(!Number.isFinite(m.weight)||m.weight<0||m.weight>10000)throw new Error(`${m.name}: weight must be between 0 and 10,000.`);
    if(!Number.isInteger(m.min)||m.min<0||m.min>nx*ny*nz)throw new Error(`${m.name}: minimum must be a valid cell count.`);
    if(m.max!==null&&(!Number.isInteger(m.max)||m.max<m.min||m.max>nx*ny*nz))throw new Error(`${m.name}: maximum must be at least its minimum and no more than the cell count.`);
    if(!/^#[0-9a-f]{6}$/i.test(m.color))throw new Error(`${m.name}: choose a valid color.`);
    if(!Number.isFinite(m.scale)||m.scale<=0||m.scale>1)throw new Error(`${m.name}: fit scale must be greater than 0 and at most 1 to stay inside the cell.`);
    if(m.geometry?.lines){
      if(!Array.isArray(m.geometry.lines)||!m.geometry.lines.length||m.geometry.lines.length>1000||!m.geometry.lines.every(l=>[l.a,l.b].every(p=>Array.isArray(p)&&p.length===3&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=.500001))))throw new Error(m.name+': invalid tile lines.');
    }else if(m.geometry){
      const {positions,indices}=m.geometry;
      if(!(Array.isArray(positions)||ArrayBuffer.isView(positions))||positions.length<9||positions.length%3||positions.length>1500000||!Array.from(positions).every(Number.isFinite))throw new Error(`${m.name}: invalid or oversized mesh positions.`);
      if(!(Array.isArray(indices)||ArrayBuffer.isView(indices))||!indices.length||indices.length%3||indices.length>3000000||!Array.from(indices).every(i=>Number.isInteger(i)&&i>=0&&i<positions.length/3))throw new Error(`${m.name}: invalid mesh triangles.`);
    }
  }
  if(!active)throw new Error('Enable at least one module.');
  if(project.growFromPins!==undefined&&typeof project.growFromPins!=='boolean')throw new Error('Grow from pins must be on or off.');
  if(project.growthOrigin&&[project.growthOrigin.x,project.growthOrigin.y,project.growthOrigin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('The growth origin lies outside the grid. Select another cell.');
  if(project.firstCell){
    const first=project.firstCell,module=project.modules.find(m=>m.id===first.module);
    if(!module?.enabled||module.weight<=0)throw new Error('The first cell needs an enabled module with a positive weight.');
    if([first.x,first.y,first.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('The first cell lies outside the grid. Move it or clear it.');
    if(!Number.isInteger(first.turn)||first.turn<0||first.turn>3||(!module.rotations&&first.turn!==0))throw new Error('Choose an allowed first-cell rotation.');
  }
  if(!Array.isArray(project.pins)||!Array.isArray(project.blocked)||!Array.isArray(project.socketPairs))throw new Error('Project rules must be lists.');
  for(const pin of project.pins){
    if(!ids.has(pin.module)||[pin.x,pin.y,pin.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[nx,ny,nz][i]))throw new Error('A pinned cell lies outside the grid or refers to a missing module.');
    const module=project.modules.find(m=>m.id===pin.module);
    if(pin.turn!==undefined&&(!Number.isInteger(pin.turn)||pin.turn<0||pin.turn>3||(!module.rotations&&pin.turn!==0)))throw new Error('Choose an allowed pinned-module rotation.');
  }
  for(const pair of project.socketPairs)if([pair.a,pair.b].some(s=>typeof s!=='string'||!s.length||s.length>24))throw new Error('Socket matches need two labels of at most 24 characters.');
  for(const rule of project.blocked)if(!ids.has(rule.a)||!ids.has(rule.b)||!Number.isInteger(rule.dir)||rule.dir< -1||rule.dir>5)throw new Error('A neighbor restriction contains an invalid module or direction.');
  if(project.modules.filter(m=>m.enabled).reduce((sum,m)=>sum+m.min,0)>nx*ny*nz)throw new Error('Minimum module counts exceed the number of cells.');
  if(project.envelope!==undefined&&project.envelope!==null){
    if(typeof project.envelope!=='object'||typeof project.envelope.enabled!=='boolean'||!Array.isArray(project.envelope.activeCells))throw new Error('Choose a valid custom envelope.');
    if(project.envelope.activeCells.length>16384)throw new Error('Custom envelope exceeds maximum cell count.');
  }
  if((project.pins||[]).length>65536||(project.blocked||[]).length>50000||(project.socketPairs||[]).length>10000)throw new Error('Too many rules.');
  return project;
}

export function solverConfig(project){
  validateProject(project);
  const {cellColors,gradient,view,simulation,...config}=project;
  return {...config,modules:project.modules.map(({geometry,color,scale,...module})=>({...module,centerlines:geometry?.lines||module.centerlines,faceConnections:geometry?.lines?lineFaceConnections(geometry.lines):module.faceConnections,ruleColour:ruleColour({...module,color})}))};
}
