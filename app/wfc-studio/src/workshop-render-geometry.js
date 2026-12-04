import * as THREE from 'three';
import { workshopValencyColour } from './workshop-tiles.js';

const clay = new THREE.Color('#dedbd3');
const muted = new THREE.Color('#5a5b63');
const palette = new Map([2,3,4].map(degree => [degree, new THREE.Color(workshopValencyColour(degree))]));

export function workshopMeshGeometry(mesh) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
  geometry.setIndex(mesh.indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function addWeldedValencies(geometry, snapshot) {
  const { nx, ny, nz, size } = snapshot;
  const degrees = new Map(snapshot.modules.map(module => [module.id, module.valency]));
  const getIndex = (x,y,z) => x + nx * (z + nz * y);
  const occupied = new Map(snapshot.cells.map(cell => [
    getIndex(cell.x,cell.y,cell.z), degrees.get(cell.module || cell.key),
  ]));
  const positions = geometry.getAttribute('position');
  const labels = new Uint8Array(positions.count);
  const coords = snapshot.cells.map(cell => [
    (cell.x + .5 - nx/2) * size, (cell.y + .5) * size,
    (cell.z + .5 - nz/2) * size, degrees.get(cell.module || cell.key),
  ]);
  const gridIndex = (value, count) => Math.min(count - 1, Math.max(0, Math.floor(value)));
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const id = getIndex(gridIndex(x / size + nx/2, nx), gridIndex(y / size, ny), gridIndex(z / size + nz/2, nz));
    let degree = occupied.get(id);
    if (!degree) {
      let nearest = Infinity;
      for (const [a,b,c,valency] of coords) {
        const distance = (a - x)**2 + (b - y)**2 + (c - z)**2;
        if (distance < nearest) {
          nearest = distance;
          degree = valency;
        }
      }
    }
    labels[i] = degree || 0;
  }
  const colors = new THREE.BufferAttribute(new Float32Array(labels.length * 3), 3);
  geometry.setAttribute('color', colors);
  let previous;
  return (highlighted = 0) => {
    if (highlighted === previous) return;
    previous = highlighted;
    labels.forEach((degree, i) => {
      const c = highlighted && degree !== highlighted ? muted : palette.get(degree) || clay;
      colors.setXYZ(i, c.r, c.g, c.b);
    });
    colors.needsUpdate = true;
  };
}
