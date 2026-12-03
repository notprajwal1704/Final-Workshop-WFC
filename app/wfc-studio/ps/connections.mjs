// Shared structural interface contract. Tile roles: D junction, H horizontal,
// V vertical, Void empty. Faces: +X,-X,+Y,-Y,+Z,-Z. Colours are never consulted.
export const FACE_DIRECTIONS=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
export const FACE_NAMES=['+X','−X','+Y','−Y','+Z','−Z'];
const TOL=.001,key=p=>p.map(n=>Math.round(n*1000)).join(',');
function onSegment(p,a,b){const v=b.map((n,k)=>n-a[k]),sq=v.reduce((s,n)=>s+n*n,0),t=sq?p.reduce((s,n,k)=>s+(n-a[k])*v[k],0)/sq:0;return t>=-1e-6&&t<=1+1e-6&&Math.hypot(...p.map((n,k)=>n-a[k]-t*v[k]))<TOL;}
function profileKey(paths,axis){return paths.map(path=>{const simple=path.every(p=>onSegment(p,path[0],path.at(-1)))?[path[0],path.at(-1)]:path;return simple.map(p=>key(p.map((n,k)=>k===axis?0:n))).sort().join(':');}).sort().join('|');}
export function primaryPort(tile,direction){if(!tile||!Number.isInteger(direction)||direction<0||direction>5||!tile.ports?.[direction]||!tile.profiles?.[direction]?.length)return false;const axis=Math.floor(direction/2);if(tile.family==='Void')return false;if(tile.family==='H'&&axis!==(1+(tile.turn||0))%2)return false;if(tile.family==='V'&&axis!==2)return false;if(!['D','H','V'].includes(tile.family))return false;const plane=direction%2?0:100;return tile.profiles[direction].every(path=>path.length>=2&&path.every(p=>Math.abs(p[axis]-plane)<TOL));}
export function faceRule(a,b,d){
 const aPort=primaryPort(a,d),bPort=primaryPort(b,d^1),result=(compatible,connected,reason)=>({compatible,connected,aPort,bPort,reason});
 if(!a||!b)return result(false,false,'Unresolved tile');
 if(a.family==='Void'||b.family==='Void'){const occupied=a.family==='Void'?b:a,active=a.family==='Void'?bPort:aPort;return result(!active||!!occupied.optionalPorts,false,active&&!occupied.optionalPorts?'Connector or mandatory junction port ends against void':'Empty/closed face');}
 if(a.family==='D'&&b.family==='D')return result(false,false,'Junctions require an intermediate connector');
 const pair=[a.family,b.family];
 if(pair.includes('H')&&pair.includes('V'))return result(!aPort&&!bPort,false,aPort||bPort?'Blue–green direct connection forbidden':'Inactive connector sides; no connection');
 if(pair.includes('D')){if(!aPort||!bPort)return result(false,false,'Junction–connector direction does not match the connector opening');}
 else if(!aPort&&!bPort)return result(true,false,'Inactive connector sides; no connection');
 if(!aPort||!bPort)return result(false,false,'Only one tile provides an opposite primary opening');
 if(profileKey(a.profiles[d],Math.floor(d/2))!==profileKey(b.profiles[d^1],Math.floor(d/2)))return result(false,false,'Shared-face boundary positions or orientations do not match');
 return result(true,true,'Verified matching primary interface');
}
export function connectionTables(variants){const rules=FACE_DIRECTIONS.map((_,d)=>variants.map(a=>variants.map(b=>faceRule(a,b,d))));return {compatible:rules.map(dir=>dir.map(row=>row.map(r=>r.compatible))),connectionTable:rules.map(dir=>dir.map(row=>row.map(r=>r.connected)))};}
export function verifiedConnection(cat,a,b,d){return !!(cat.connectionTable?.[d]?.[a]?.[b]??faceRule(cat.variants[a],cat.variants[b],d).connected);}
export function adjacentCell(cell,d,dims,mask){const [nx,ny]=dims,p=[cell%nx,Math.floor(cell/nx)%ny,Math.floor(cell/(nx*ny))],q=p.map((v,k)=>v+FACE_DIRECTIONS[d][k]);if(q.some((v,k)=>v<0||v>=dims[k]))return -1;const j=q[0]+nx*(q[1]+ny*q[2]);return mask&&!mask[j]?-1:j;}
export function inspectInterfaces(cat,snapshot){const {chosen,dims,mask}=snapshot,valid=[],invalid=[],inactive=[];let unresolved=0;for(let i=0;i<chosen.length;i++){if(mask&&!mask[i])continue;if(chosen[i]<0){unresolved++;continue;}for(const d of [0,2,4]){const j=adjacentCell(i,d,dims,mask);if(j<0||chosen[j]<0)continue;const a=cat.variants[chosen[i]],b=cat.variants[chosen[j]],rule=faceRule(a,b,d),entry={cell:i,neighbor:j,direction:d,from:a.family,to:b.family,...rule};if(!rule.compatible)invalid.push(entry);else if(rule.connected)valid.push(entry);else if(a.family!=='Void'&&b.family!=='Void')inactive.push(entry);}}return {valid,invalid,inactive,unresolved};}
export function assertInterfaces(cat,snapshot){const audit=inspectInterfaces(cat,snapshot);if(audit.invalid.length){const f=audit.invalid[0];throw Error(`Invalid shared face ${f.cell} ${FACE_NAMES[f.direction]} ${f.neighbor}: ${f.reason}`);}if(audit.unresolved)throw Error('Cannot assemble unresolved structural interfaces');return audit;}
