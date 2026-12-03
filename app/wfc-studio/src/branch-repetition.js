// Compare only the vertical path; side branches must not disguise repeated stems.
export function verticalPathKey(variant){
 if(!variant||variant.module==='void'||variant.sockets[2]==='0'||variant.sockets[3]==='0')return null;
 return JSON.stringify([variant.faceConnections?.[2]||variant.sockets[2],variant.faceConnections?.[3]||variant.sockets[3]]);
}
export function branchRepetition(result,config){
 const {nx,ny,nz}=config.grid,start=Math.ceil(ny/3);let repeated=0,windows=0;
 for(let z=0;z<nz;z++)for(let x=0;x<nx;x++)for(let y=start;y+3<ny;y++){
 const keys=Array.from({length:4},(_,dy)=>verticalPathKey(result.variants[result.chosen[x+nx*(z+nz*(y+dy))]]));
 if(keys.some(k=>!k))continue;windows++;if(keys[0]===keys[2]&&keys[1]===keys[3])repeated++;
 }
 return {valid:repeated===0,repeatedStacks:repeated,windows};
}
