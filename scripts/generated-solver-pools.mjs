import '../app/curve-studio/generated-tile-catalog.js';
import { rotationGeometryKey } from '../app/wfc-studio/src/tile-rotation-groups.js';
import { lineFaceConnections } from '../app/wfc-studio/src/line-tile-joints.js';

export function generatedSolverPools({ includeV2 = false } = {}) {
  const { variations, valency, makeNetwork } = globalThis.workshopGeneratedTiles;
  const centre = new Map();
  const offset = new Map();
  let eligible = 0;
  variations.forEach(({source,outlets,inlet,outlet}, index) => {
    const degree = valency(inlet,outlet,outlets.length);
    if (degree !== 3 && degree !== 4 && !(includeV2 && degree === 2)) return;
    eligible++;
    const lines = makeNetwork(source,outlets,inlet,outlet).map(({a,b})=>({
      a:[a[0],a[2],-a[1]], b:[b[0],b[2],-b[1]],
    }));
    const faceProfiles = lineFaceConnections(lines).map(face=>face.map(({point})=>point));
    const atCentre = inlet === 'center' && outlet === 'center';
    const pool = atCentre ? centre : offset;
    const key = atCentre
      ? faceProfiles.map(face=>face.length).join(',')
      : rotationGeometryKey(lines);
    if (pool.has(key)) return;
    pool.set(key, {
      id:'layout_'+index, name:'Layout '+(index+1), valency:degree, faceProfiles,
      geometry:{ lines, positions:[], indices:[], originalSize:[1,1,1] },
    });
  });
  return { centre:[...centre.values()], offset:[...offset.values()], total:variations.length, eligible };
}
