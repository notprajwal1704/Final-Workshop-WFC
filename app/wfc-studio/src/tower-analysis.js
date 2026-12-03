export function taperedTowerCells({ nx, ny, nz }) {
  const cells = [];
  const taper = Math.max(0, Math.floor((Math.min(nx, nz) - 1) / 2));
  for (let y = 0; y < ny; y++) {
    const inset = Math.min(taper, Math.floor(y * (taper + 1) / ny));
    for (let z = inset; z < nz - inset; z++) {
      for (let x = inset; x < nx - inset; x++) cells.push(`${x},${y},${z}`);
    }
  }
  return cells;
}

function supportHull(points) {
  const sorted = [...new Map(points.map(point => [point.join(','), point])).values()]
    .sort(([x,z], [a,b]) => x-a || z-b);
  const cross = ([x,z], [a,b], [c,d]) => (a-x)*(d-z) - (b-z)*(c-x);
  function half(sequence) {
    const hull = [];
    for (const point of sequence) {
      while (hull.length > 1 && cross(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
      hull.push(point);
    }
    return hull.slice(0, -1);
  }
  return [...half(sorted), ...half(sorted.reverse())];
}

// Equal mass at every tile center, with ground contacts at the downward connector profile.
export function stabilityEstimate(result, { grid: { nx, nz, size }, modules }) {
  if (result.status !== 'solved') return null;
  const solidModules = new Set(modules.filter(module => module.kind !== 'void').map(module => module.id));
  const points = [];
  let mx = 0, mz = 0, height = 0, placed = 0, feet = 0;
  result.chosen.forEach((choice, index) => {
    const variant = result.variants[choice];
    if (!variant || !solidModules.has(variant.module)) return;
    const x = index % nx + 0.5, z = Math.floor(index/nx) % nz + 0.5;
    const y = Math.floor(index/(nx*nz));
    mx += x; mz += z; height += y + 0.5; placed++;
    const socket = variant.sockets[3];
    if (y > 0 || socket === '0') return;
    feet++;
    const profile = socket.includes(',') ? socket.split(';').map(point => point.split(',').map(Number)) : [[0,0,0]];
    for (const [dx,,dz] of profile) points.push([x + dx/300, z + dz/300]);
  });
  const hull = supportHull(points);
  if (hull.length < 3) return { feet, angle: null, margin: null };
  mx /= placed; mz /= placed; height /= placed;
  const margin = Math.min(...hull.map(([x,z], i) => {
    const [a,b] = hull[(i+1) % hull.length];
    return ((a-x)*(mz-z) - (b-z)*(mx-x)) / Math.hypot(a-x,b-z);
  }));
  return { feet, margin: margin*size, angle: Math.atan2(margin,height)*180/Math.PI };
}

export function domeCells({ nx, ny, nz }) {
  const cells = [];
  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const radiusSquared = ((x + 0.5 - nx/2)/(nx/2))**2 + ((z + 0.5 - nz/2)/(nz/2))**2;
        if (radiusSquared + (y/ny)**2 <= 1) cells.push([x,y,z].join(','));
      }
    }
  }
  return cells;
}

export function passesGroundSupport(estimate) {
  return estimate?.feet >= 3 && estimate.margin > 1e-9;
}
