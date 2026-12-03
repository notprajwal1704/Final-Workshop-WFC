(() => {
const faceNames=['+X','−X','+Y','−Y','+Z','−Z'];
const faceCenters=[[.5,0,0],[-.5,0,0],[0,.5,0],[0,-.5,0],[0,0,.5],[0,0,-.5]];
const center=[0,0,0];
function edgeCenters(face){
  const axes=[0,1,2].filter(axis=>axis!==Math.floor(face/2));
  return axes.flatMap(axis=>[-.5,.5].map(value=>faceCenters[face].map((coordinate,i)=>i===axis?value:coordinate)));
}
function makeNetwork(source,outlets,inletMode,outletMode){
  const connections=[{face:source,mode:inletMode,inlet:true},...outlets.map(face=>({face,mode:outletMode,inlet:false}))];
  return connections.flatMap(({face,mode,inlet})=>{
    const hub=faceCenters[face];
    if(mode!=='center'){
      return [...mode].map(point=>{
        const edge=edgeCenters(face)[Number(point)-1];
        const midpoint=edge.map((coordinate,axis)=>(coordinate+hub[axis])/2);
        return {a:inlet?midpoint:center,b:inlet?center:midpoint,inlet};
      });
    }
    return [{a:inlet?hub:center,b:inlet?center:hub,inlet}];
  });
}
function combinations(items,count){
  if(count===0)return [[]];
  return items.flatMap((item,index)=>combinations(items.slice(index+1),count-1).map(tail=>[item,...tail]));
}
const maxValency=4;
const guidePoints=['1','2','3','4'];
const connectionModes=['center',...[1,2,3,4].flatMap(count=>combinations(guidePoints,count).map(points=>points.join('')))];
const spokes=mode=>mode==='center'?1:mode.length;
const valency=(inlet,outlet,count)=>spokes(inlet)+count*spokes(outlet);
const variations=faceNames.flatMap((_,source)=>{
  const otherFaces=faceNames.map((_,i)=>i).filter(i=>i!==source);
  return [0,1,2,3].flatMap(count=>combinations(otherFaces,count).flatMap(outlets=>
    connectionModes.flatMap(inlet=>(count===0?['center']:connectionModes)
      .filter(outlet=>valency(inlet,outlet,count)<=maxValency)
      .map(outlet=>({source,outlets,inlet,outlet})))));
});
globalThis.workshopGeneratedTiles = { faceNames, faceCenters, center, makeNetwork, combinations, maxValency, connectionModes, valency, variations };
})();
