export function normalizeHierarchy(hierarchy) {
  return hierarchy && ['base', 'middle', 'top'].every(key => [2, 3, 4].includes(hierarchy[key]))
    ? {base: hierarchy.base, middle: hierarchy.middle, top: hierarchy.top,scope:['boundary','base'].includes(hierarchy.scope)?hierarchy.scope:'volume'} : null;
}

export function hierarchyPlacement(valency, hierarchy) {
  const bands = normalizeHierarchy(hierarchy);
  if (!bands) return 'true';
  if(bands.scope==='base')return '(y >= ceil(ny / 3) || '+bands.base+' == '+valency+')';
  const band=`(y < ceil(ny / 3) ? ${bands.base} : (y >= ceil(2 * ny / 3) ? ${bands.top} : ${bands.middle})) == ${valency}`;
  return bands.scope==='boundary'?`(!boundary || (${band}))`:band;
}

export function isBoundaryCell(x,y,z,{nx,ny,nz},active=null){return [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].some(([dx,dy,dz])=>{const a=x+dx,b=y+dy,c=z+dz;return a<0||a>=nx||b<0||b>=ny||c<0||c>=nz||(active&&!active.has(a+','+b+','+c));});}
