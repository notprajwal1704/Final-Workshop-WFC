import {CUBE_ORIENTATIONS} from './cube-orientations.js';

// Only the 24 proper cube rotations are allowed: never mirror, rescale, or change the lines.
export function rotationGeometryKey(lines) {
  return CUBE_ORIENTATIONS.map(({faces})=>{
    const pointKey=point=>[0,2,4].map(axis=>{const from=faces[axis];return Math.round((from%2?-1:1)*point[from>>1]*1e6);}).join(',');
    return lines.map(line=>[pointKey(line.a),pointKey(line.b)].sort().join('>')).sort().join(';');
  }).sort()[0];
}
export function groupRotatedTiles(tiles,excluded=new Set()) {
  const groups=new Map();
  for(const tile of tiles){const key=rotationGeometryKey(tile.lines);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(tile);}
  return [...groups.values()].map(members=>({representative:members.find(tile=>!excluded.has(tile.id))||members[0],members}));
}
