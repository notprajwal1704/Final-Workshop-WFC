import * as THREE from '../vendor/three.module.js';

const DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
const nodeKey = p => p.map(n => Math.round(n * 1e6)).join(',');

export function buildRouteNetwork(result, project) {
  const { nx, ny, nz, size } = project.grid, pitch = size * 1000;
  const modules = new Map(project.modules.map(m => [m.id, m]));
  const active = project.envelope?.enabled ? new Set(project.envelope.activeCells) : null;
  const nodes = [], edges = [], map = new Map(), cellNodes = new Map();
  const node = point => { const key = nodeKey(point); if (!map.has(key)) { map.set(key, nodes.length); nodes.push({ point, edges: [] }); } return map.get(key); };
  
  Array.from(result.chosen).forEach((choice, cell) => {
    const v = result.variants[choice], m = modules.get(v?.module);
    if (!m || m.kind === 'void') return;
    const x = cell % nx, y = Math.floor(cell / (nx * nz)), z = Math.floor(cell / nx) % nz;
    if (active && !active.has(`${x},${y},${z}`)) return;
    const center = [(x - (nx - 1) / 2) * pitch, (y + .5) * pitch, (z - (nz - 1) / 2) * pitch];
    const a = node(center); cellNodes.set(cell, a); nodes[a].cell = cell;
    for (let d = 0; d < 6; d++) {
      if (!v.sockets[d] || v.sockets[d] === '0' || v.sockets[d] === '*') continue;
      const b = node(center.map((n, i) => n + DIRS[d][i] * pitch / 2));
      const edge = { a, b, length: pitch / 2, axis: Math.floor(d / 2), cell, face: d };
      nodes[a].edges.push(edges.length); nodes[b].edges.push(edges.length); edges.push(edge);
    }
  });

  const used = new Set(), routes = [];
  function trace(start, first) {
    const points = [nodes[start].point], edgeIds = []; let current = start, edgeId = first;
    while (!used.has(edgeId)) {
      used.add(edgeId); edgeIds.push(edgeId);
      const edge = edges[edgeId]; current = edge.a === current ? edge.b : edge.a;
      points.push(nodes[current].point);
      if (nodes[current].edges.length !== 2) break;
      edgeId = nodes[current].edges.find(id => !used.has(id));
      if (edgeId === undefined) break;
    }
    routes.push(routeMetrics({ points, edgeIds, closed: current === start }, edges));
  }
  nodes.forEach((n, i) => { if (n.edges.length !== 2) for (const id of n.edges) if (!used.has(id)) trace(i, id); });
  edges.forEach((e, id) => { if (!used.has(id)) trace(e.a, id); });
  routes.sort((a, b) => b.length - a.length); routes.forEach((r, i) => r.id = i + 1);
  const axisLengths = [0,0,0]; edges.forEach(e => axisLengths[e.axis] += e.length);
  const closedLoops = routes.filter(r => r.closed);
  const openRoutes = routes.filter(r => !r.closed);
  const totalLoopLength = closedLoops.reduce((sum, r) => sum + r.length, 0);
  const totalOpenLength = openRoutes.reduce((sum, r) => sum + r.length, 0);
  const totalLength = axisLengths.reduce((a,b) => a+b, 0);

  return {
    nodes,
    edges,
    routes,
    cellNodes,
    axisLengths,
    totalLength,
    pitch,
    closedLoops,
    openRoutes,
    totalLoopLength,
    totalOpenLength,
    closedLoopsCount: closedLoops.length,
    openRoutesCount: openRoutes.length
  };
}

function routeMetrics(route, edges) {
  const axisLengths = [0,0,0]; route.edgeIds.forEach(id => axisLengths[edges[id].axis] += edges[id].length);
  return { ...route, axisLengths, length: axisLengths.reduce((a,b) => a+b, 0) };
}

export function shortestRoute(network, startCell, endCell) {
  const start = network.cellNodes.get(startCell), end = network.cellNodes.get(endCell);
  if (start === undefined || end === undefined) throw new Error('Pick occupied cells with active sockets.');
  if (start === end) throw new Error('Pick two different cells.');
  // Every socket half-member has the same pitch, so BFS is the shortest physical route.
  const queue = [start], previous = new Map([[start, null]]);
  for (let head = 0; head < queue.length && !previous.has(end); head++) {
    const current = queue[head];
    for (const edgeId of network.nodes[current].edges) {
      const edge = network.edges[edgeId], next = edge.a === current ? edge.b : edge.a;
      if (!previous.has(next)) { previous.set(next, { node: current, edgeId }); queue.push(next); }
    }
  }
  if (!previous.has(end)) throw new Error('These cells belong to disconnected networks. Pick another end cell.');
  const points = [network.nodes[end].point], edgeIds = []; let current = end;
  while (current !== start) { const p = previous.get(current); edgeIds.push(p.edgeId); current = p.node; points.push(network.nodes[current].point); }
  points.reverse(); edgeIds.reverse();
  return routeMetrics({ points, edgeIds, closed: false, custom: true }, network.edges);
}

// Sum actual rendered mesh triangles, after each instance's world transform.
export function meshMeasurements(instances) {
  const sides = [0,0,0,0,0,0], bounds = { min: [Infinity,Infinity,Infinity], max: [-Infinity,-Infinity,-Infinity] };
  let area = 0, triangles = 0; const cells = [];
  for (const { positions, indices, matrix, cell, module } of instances) {
    const transformed = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i+1], z = positions[i+2], e = matrix;
      const p = [e[0]*x+e[4]*y+e[8]*z+e[12], e[1]*x+e[5]*y+e[9]*z+e[13], e[2]*x+e[6]*y+e[10]*z+e[14]].map(n => n * 1000);
      transformed.push(p); p.forEach((n,j) => { bounds.min[j] = Math.min(bounds.min[j], n); bounds.max[j] = Math.max(bounds.max[j], n); });
    }
    const order = indices || Array.from({ length: transformed.length }, (_, i) => i); let cellArea = 0;
    for (let i = 0; i < order.length; i += 3) {
      const a = transformed[order[i]], b = transformed[order[i+1]], c = transformed[order[i+2]];
      if (!a || !b || !c) continue;
      const u = b.map((n,j) => n-a[j]), v = c.map((n,j) => n-a[j]);
      const normal = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
      const surface = Math.hypot(...normal)/2; let axis = 0;
      for (let j = 1; j < 3; j++) if (Math.abs(normal[j]) > Math.abs(normal[axis])) axis = j;
      sides[axis*2 + (normal[axis] < 0 ? 1 : 0)] += surface; area += surface; cellArea += surface; triangles++;
    }
    cells.push({ cell, module, area: cellArea });
  }
  return { area, sides, triangles, cells, dimensions: area ? bounds.max.map((n,i) => n-bounds.min[i]) : [0,0,0] };
}

// Build a bold, glowing 3D tubular racetrack overlay for the route points
export function createGlowingRouteOverlay(route, options = {}) {
  const group = new THREE.Group();
  group.name = 'glowing_route_overlay';
  if (!route || !route.points || route.points.length < 2) return group;

  // Route points are in mm; scene coordinates are in meters (divide by 1000)
  const vPoints = route.points.map(p => new THREE.Vector3(p[0] / 1000, p[1] / 1000, p[2] / 1000));
  
  // Radius ~ 1.8mm in meters
  const radius = options.radius || 0.0018;
  const color = options.color || 0xff8c00; // Vibrant amber/orange like user's marker!
  const emissive = options.emissive || 0xff5500;

  // Smooth Catmull-Rom curve along points
  const curve = new THREE.CatmullRomCurve3(vPoints, !!route.closed, 'catmullrom', 0.06);
  const segments = Math.max(32, vPoints.length * 10);
  const tubeGeo = new THREE.TubeGeometry(curve, segments, radius, 8, !!route.closed);

  const tubeMat = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 0.9,
    roughness: 0.2,
    metalness: 0.1,
    depthTest: false,
    transparent: true,
    opacity: 0.95
  });

  const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
  tubeMesh.renderOrder = 30;
  group.add(tubeMesh);

  // Add waypoint spheres at start and finish
  const sphereGeo = new THREE.SphereGeometry(radius * 2.2, 12, 12);
  const startMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 1.0,
    depthTest: false
  });
  const startMesh = new THREE.Mesh(sphereGeo, startMat);
  startMesh.position.copy(vPoints[0]);
  startMesh.renderOrder = 31;
  group.add(startMesh);

  if (!route.closed) {
    const endMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.0,
      depthTest: false
    });
    const endMesh = new THREE.Mesh(sphereGeo, endMat);
    endMesh.position.copy(vPoints[vPoints.length - 1]);
    endMesh.renderOrder = 31;
    group.add(endMesh);
  }

  return group;
}

export function csv(rows) {
  return rows.map(row => row.map(v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"'+s.replaceAll('"','""')+'"' : s; }).join(',')).join('\r\n');
}
