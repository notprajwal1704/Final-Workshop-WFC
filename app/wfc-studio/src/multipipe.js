// MultiPipe SubD cage generator + Catmull-Clark subdivision
// Faithfully implements Rhino / Grasshopper MultiPipe controls:
// NodeSize, StrutSize, EndOffset, Segment, KinkAngle, CubeFit, Caps, SubD level.

const EPS = 1e-8;

const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vLen = a => Math.hypot(a[0], a[1], a[2]);
const vNorm = a => {
  const l = vLen(a);
  return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
const vLerp = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function orthoBasis(dir) {
  const d = vNorm(dir);
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = vNorm(vCross(ref, d));
  const v = vCross(d, u);
  return [u, v];
}

function projectPerp(vec, axis) {
  const p = vSub(vec, vScale(axis, vDot(vec, axis)));
  return vLen(p) > EPS ? vNorm(p) : orthoBasis(axis)[0];
}

// Compute 3D convex hull of k >= 4 non-coplanar points.
// Returns array of outward-oriented triangle index triples [a, b, c].
function convexHull3D(pts) {
  const n = pts.length;
  // Find initial non-degenerate tetrahedron
  let i0 = 0, i1 = -1, i2 = -1, i3 = -1;
  let best = 0;
  for (let i = 1; i < n; i++) {
    const d = vLen(vSub(pts[i], pts[i0]));
    if (d > best) { best = d; i1 = i; }
  }
  if (i1 < 0 || best < 1e-6) return null;
  best = 0;
  const e01 = vSub(pts[i1], pts[i0]);
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1) continue;
    const area = vLen(vCross(e01, vSub(pts[i], pts[i0])));
    if (area > best) { best = area; i2 = i; }
  }
  if (i2 < 0 || best < 1e-6) return null;
  const n012 = vNorm(vCross(e01, vSub(pts[i2], pts[i0])));
  best = 0;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1 || i === i2) continue;
    const dist = Math.abs(vDot(vSub(pts[i], pts[i0]), n012));
    if (dist > best) { best = dist; i3 = i; }
  }
  if (i3 < 0 || best < 0.06) return null; // coplanar

  // Orient initial tetrahedron outward
  const centroid = vScale(vAdd(vAdd(pts[i0], pts[i1]), vAdd(pts[i2], pts[i3])), 0.25);
  function makeFace(a, b, c) {
    let normal = vCross(vSub(pts[b], pts[a]), vSub(pts[c], pts[a]));
    if (vDot(normal, vSub(pts[a], centroid)) < 0) {
      const tmp = b; b = c; c = tmp;
      normal = vScale(normal, -1);
    }
    return { v: [a, b, c], n: vNorm(normal) };
  }

  let faces = [
    makeFace(i0, i1, i2),
    makeFace(i0, i1, i3),
    makeFace(i0, i2, i3),
    makeFace(i1, i2, i3),
  ];

  // Incremental addition of remaining points
  for (let p = 0; p < n; p++) {
    if (p === i0 || p === i1 || p === i2 || p === i3) continue;
    const visible = [];
    const kept = [];
    for (const f of faces) {
      if (vDot(f.n, vSub(pts[p], pts[f.v[0]])) > 1e-6) visible.push(f);
      else kept.push(f);
    }
    if (!visible.length) continue;

    // Collect horizon edges (directed edges appearing once among visible faces)
    const edgeCount = new Map();
    const edgePair = new Map();
    for (const f of visible) {
      for (let e = 0; e < 3; e++) {
        const a = f.v[e], b = f.v[(e + 1) % 3];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
        edgePair.set(key, [a, b]);
      }
    }
    for (const [key, count] of edgeCount) {
      if (count === 1) {
        const [a, b] = edgePair.get(key);
        kept.push(makeFace(a, b, p));
      }
    }
    faces = kept;
  }

  return faces.map(f => f.v);
}

// Compute best-fit plane normal for coplanar branch directions
function coplanarNormal(dirs) {
  const n = dirs.length;
  const mean = [0, 0, 0];
  for (const d of dirs) { mean[0] += d[0]; mean[1] += d[1]; mean[2] += d[2]; }
  mean[0] /= n; mean[1] /= n; mean[2] /= n;

  let bestNormal = null, bestArea = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const cr = vCross(vSub(dirs[j], dirs[i]), vSub(dirs[k], dirs[i]));
        const area = vLen(cr);
        if (area > bestArea) { bestArea = area; bestNormal = vNorm(cr); }
      }
    }
  }
  if (!bestNormal) {
    // All points collinear on a line
    return orthoBasis(dirs[0])[0];
  }
  return bestNormal;
}

// Weld raw line segments [{a:[x,y,z], b:[x,y,z]}] into an undirected graph
function buildGraph(lines, weldEps = 1e-5) {
  const nodes = [];
  const nodeMap = new Map();
  const inv = 1 / weldEps;

  function getNode(p) {
    const key = `${Math.round(p[0] * inv)},${Math.round(p[1] * inv)},${Math.round(p[2] * inv)}`;
    if (!nodeMap.has(key)) {
      nodeMap.set(key, nodes.length);
      nodes.push({ pos: [p[0], p[1], p[2]], edges: [] });
    }
    return nodeMap.get(key);
  }

  const edges = [];
  const edgeSet = new Set();
  for (const line of lines) {
    const u = getNode(line.a);
    const v = getNode(line.b);
    if (u === v) continue;
    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    const diff = vSub(nodes[v].pos, nodes[u].pos);
    const length = vLen(diff);
    if (length < 1e-6) continue;
    const dir = vScale(diff, 1 / length);
    const idx = edges.length;
    edges.push({ u, v, length, dir });
    nodes[u].edges.push({ edge: idx, other: v, dir });
    nodes[v].edges.push({ edge: idx, other: u, dir: vScale(dir, -1) });
  }
  return { nodes, edges };
}

function edgeKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

// Build MultiPipe quad control cage from a line network in any consistent unit system
// (for unit voxel tiles: voxelSizeMm converts NodeSize mm to unit coordinates;
//  for world-space mm networks: set unitScale = 1).
export function buildMultiPipeCage(lines, params = {}) {
  const {
    nodeSize = 19,      // radius in mm (matches Rhino MultiPipe NodeSize)
    strutSize = 0.85,   // ratio relative to NodeSize (0.2..1.8)
    endOffset = 1.0,    // offset multiplier from node center (0..3)
    segments = 1,       // strut subdivisions along each branch (1..8)
    kinkAngle = 32,     // bend angle (deg) above which degree-2 elbows crease
    cubeFit = 0.5,      // 0..1 boxy vs rounded node hub
    caps = 'flat',      // 'off' | 'flat' | 'round'
    unitScale = 1,      // model units per mm (1/voxelSizeMm for unit tile, 1 for mm)
  } = params;

  const { nodes, edges } = buildGraph(lines);
  if (!edges.length) return { verts: [], faces: [], creases: new Set() };

  const nodeR = Math.max(1e-5, nodeSize * unitScale);
  const strutR = Math.max(1e-5, nodeR * clamp(strutSize, 0.15, 2.5));
  const segCount = Math.max(1, Math.min(8, Math.round(segments)));
  const cubeScale = 0.85 + 0.35 * clamp(cubeFit, 0, 1);

  const verts = [];
  const faces = [];
  const creases = new Set();

  function addVert(p) {
    verts.push([p[0], p[1], p[2]]);
    return verts.length - 1;
  }

  function addCreaseLoop(ring) {
    for (let i = 0; i < ring.length; i++) {
      creases.add(edgeKey(ring[i], ring[(i + 1) % ring.length]));
    }
  }

  function bridgeRings(ringA, ringB) {
    const m = ringA.length;
    for (let i = 0; i < m; i++) {
      const next = (i + 1) % m;
      faces.push([ringA[i], ringA[next], ringB[next], ringB[i]]);
    }
  }

  // Collar storage: collar[edgeIndex][0] = collar at edge.u (CCW around +dir),
  //                 collar[edgeIndex][1] = collar at edge.v (CCW around -dir).
  const collars = edges.map(() => [null, null]);

  function setCollar(nodeIdx, edgeIdx, data) {
    const side = edges[edgeIdx].u === nodeIdx ? 0 : 1;
    collars[edgeIdx][side] = data;
  }

  function collarOffset(edgeLength, isJunctionOther) {
    const desired = nodeR * (0.9 + 0.85 * clamp(endOffset, 0, 3));
    const maxAllowed = isJunctionOther ? edgeLength * 0.42 : edgeLength * 0.72;
    return Math.min(desired, maxAllowed);
  }

  // Pass 1: Build hubs & collars for all nodes of degree >= 2
  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    const deg = node.edges.length;
    if (deg < 2) continue;

    const P = node.pos;

    if (deg === 2) {
      // Elbow / continuation node
      const b0 = node.edges[0];
      const b1 = node.edges[1];
      const d0 = b0.dir;
      const d1 = b1.dir;
      const cosA = clamp(vDot(d0, d1), -1, 1);
      const interiorDeg = Math.acos(cosA) * 180 / Math.PI;
      const bendDeg = 180 - interiorDeg;

      // Tangent direction along the bend (pointing from b0 toward b1)
      const tangent = vNorm(vSub(d1, d0));
      let uAxis, vAxis;
      const bisectorRaw = vAdd(d0, d1);
      if (vLen(bisectorRaw) > 1e-4) {
        uAxis = vNorm(bisectorRaw);
        vAxis = vNorm(vCross(tangent, uAxis));
        uAxis = vNorm(vCross(vAxis, tangent));
      } else {
        [uAxis, vAxis] = orthoBasis(tangent);
      }

      // Miter stretch for sharp bends (clamped to avoid self-intersection)
      const halfBend = (bendDeg * Math.PI) / 360;
      const miter = clamp(1 / Math.max(0.35, Math.cos(halfBend)), 1, 1.55);
      const rMid = nodeR * cubeScale;

      // 4-vertex ring at P, CCW around `tangent` (which aligns with d1, opposite to d0)
      const midDirs = [
        vScale(uAxis, miter),
        vAxis,
        vScale(uAxis, -miter),
        vScale(vAxis, -1),
      ];
      const midRing = midDirs.map(v => addVert(vAdd(P, vScale(v, rMid))));
      if (bendDeg >= kinkAngle) {
        addCreaseLoop(midRing);
      }

      // Branch 1 collar (CCW around d1 = same order as midRing)
      const otherDeg1 = nodes[b1.other].edges.length;
      const off1 = collarOffset(edges[b1.edge].length, otherDeg1 >= 2);
      const r1Center = vAdd(P, vScale(d1, off1));
      const r1Ring = midRing.map(vi => {
        const rad = projectPerp(vSub(verts[vi], P), d1);
        return addVert(vAdd(r1Center, vScale(rad, nodeR)));
      });
      bridgeRings(midRing, r1Ring);
      setCollar(ni, b1.edge, { ring: r1Ring, center: r1Center, dir: d1, radius: nodeR, isJunction: true });

      // Branch 0 collar (CCW around d0 = REVERSED order of midRing)
      const midRev = [midRing[0], midRing[3], midRing[2], midRing[1]];
      const otherDeg0 = nodes[b0.other].edges.length;
      const off0 = collarOffset(edges[b0.edge].length, otherDeg0 >= 2);
      const r0Center = vAdd(P, vScale(d0, off0));
      const r0Ring = midRev.map(vi => {
        const rad = projectPerp(vSub(verts[vi], P), d0);
        return addVert(vAdd(r0Center, vScale(rad, nodeR)));
      });
      bridgeRings(midRev, r0Ring);
      setCollar(ni, b0.edge, { ring: r0Ring, center: r0Center, dir: d0, radius: nodeR, isJunction: true });
      continue;
    }

    // Degree >= 3: MultiPipe convex-hull dual hub (handles both planar & 3D junctions!)
    const dirs = node.edges.map(b => b.dir);
    const hull = deg >= 4 ? convexHull3D(dirs) : null;

    if (!hull) {
      // Coplanar (all degree-3 Y-junctions, planar crosses, symmetric cones)
      const normal = coplanarNormal(dirs);
      const [basisX, basisY] = orthoBasis(normal);
      const mean = [0, 0, 0];
      for (const d of dirs) { mean[0] += d[0]; mean[1] += d[1]; mean[2] += d[2]; }
      mean[0] /= deg; mean[1] /= deg; mean[2] /= deg;

      // Sort branches CCW around +normal
      const order = dirs.map((d, i) => {
        const rel = vSub(d, mean);
        return { i, angle: Math.atan2(vDot(rel, basisY), vDot(rel, basisX)) };
      }).sort((a, b) => a.angle - b.angle).map(x => x.i);

      const poleDist = nodeR * cubeScale * 1.05;
      const vTop = addVert(vAdd(P, vScale(normal, poleDist)));
      const vBot = addVert(vAdd(P, vScale(normal, -poleDist)));

      // Crotch vertices between consecutive CCW branches (order[k], order[k+1])
      const crotches = [];
      for (let k = 0; k < deg; k++) {
        const dA = dirs[order[k]];
        const dB = dirs[order[(k + 1) % deg]];
        const sum = vAdd(dA, dB);
        let bis;
        if (vLen(sum) > 1e-4) {
          bis = vNorm(sum);
        } else {
          // 180° opposite branches: perpendicular inside plane (CCW from dA)
          bis = vNorm(vCross(normal, dA));
        }
        const halfCos = clamp(vDot(dA, bis), 0.35, 0.99);
        const sinHalf = Math.max(0.45, Math.sqrt(Math.max(0, 1 - halfCos * halfCos)));
        const crotchDist = clamp((nodeR * cubeScale) / sinHalf, nodeR * 0.95, nodeR * 2.1);
        crotches.push(addVert(vAdd(P, vScale(bis, crotchDist))));
      }

      for (let k = 0; k < deg; k++) {
        const bi = order[k];
        const branch = node.edges[bi];
        const d = branch.dir;
        const cNext = crotches[k];                       // shared with CCW neighbour (k+1)
        const cPrev = crotches[(k + deg - 1) % deg];     // shared with CW neighbour (k-1)

        // CCW around +d: cNext -> vTop -> cPrev -> vBot
        const hubRing = [cNext, vTop, cPrev, vBot];

        const otherDeg = nodes[branch.other].edges.length;
        const off = collarOffset(edges[branch.edge].length, otherDeg >= 2);
        const cPos = vAdd(P, vScale(d, off));
        const collarRing = hubRing.map(vi => {
          const rad = projectPerp(vSub(verts[vi], P), d);
          return addVert(vAdd(cPos, vScale(rad, nodeR)));
        });
        bridgeRings(hubRing, collarRing);
        setCollar(ni, branch.edge, { ring: collarRing, center: cPos, dir: d, radius: nodeR, isJunction: true });
      }
    } else {
      // True 3D junction (e.g., tetrahedral V4 or higher 3D valency)
      // 1 vertex per hull face (corner), 1 vertex per hull edge (crotch)
      const faceCenterVert = new Array(hull.length);
      const hullCentroid = [0, 0, 0];
      for (const d of dirs) { hullCentroid[0] += d[0]; hullCentroid[1] += d[1]; hullCentroid[2] += d[2]; }
      hullCentroid[0] /= deg; hullCentroid[1] /= deg; hullCentroid[2] /= deg;

      for (let fi = 0; fi < hull.length; fi++) {
        const [a, b, c] = hull[fi];
        let fn = vNorm(vCross(vSub(dirs[b], dirs[a]), vSub(dirs[c], dirs[a])));
        if (vDot(fn, vSub(dirs[a], hullCentroid)) < 0) fn = vScale(fn, -1);
        const cornerDist = nodeR * cubeScale * 1.28;
        faceCenterVert[fi] = addVert(vAdd(P, vScale(fn, cornerDist)));
      }

      const crotchVert = new Map();
      function getCrotch(a, b) {
        const key = edgeKey(a, b);
        if (!crotchVert.has(key)) {
          const sum = vAdd(dirs[a], dirs[b]);
          const bis = vLen(sum) > 1e-4 ? vNorm(sum) : orthoBasis(dirs[a])[0];
          const cosH = clamp(vDot(dirs[a], bis), 0.35, 0.99);
          const sinH = Math.max(0.48, Math.sqrt(Math.max(0, 1 - cosH * cosH)));
          const dist = clamp((nodeR * cubeScale) / sinH, nodeR * 0.95, nodeR * 2.0);
          crotchVert.set(key, addVert(vAdd(P, vScale(bis, dist))));
        }
        return crotchVert.get(key);
      }

      // For each branch i, build its CCW fan of incident hull triangles around +dirs[i]
      for (let bi = 0; bi < deg; bi++) {
        // In each hull triangle containing bi, find the ordered pair (nextV, prevV)
        // such that (bi, nextV, prevV) is a cyclic permutation of the outward triangle.
        const nextMap = new Map(); // neighbor -> { nextNeighbor, faceIdx }
        let startNeighbor = -1;
        for (let fi = 0; fi < hull.length; fi++) {
          const tri = hull[fi];
          const pos = tri.indexOf(bi);
          if (pos < 0) continue;
          const bNext = tri[(pos + 1) % 3];
          const bPrev = tri[(pos + 2) % 3];
          nextMap.set(bNext, { to: bPrev, faceIdx: fi });
          if (startNeighbor < 0) startNeighbor = bNext;
        }

        // Walk CCW ring: edge(bi, curr) -> face(fi) -> edge(bi, to) -> ...
        const hubRing = [];
        let curr = startNeighbor;
        const safetyLimit = nextMap.size + 2;
        let steps = 0;
        while (curr !== undefined && steps++ < safetyLimit) {
          const step = nextMap.get(curr);
          if (!step) break;
          hubRing.push(getCrotch(bi, curr));
          hubRing.push(faceCenterVert[step.faceIdx]);
          curr = step.to;
          if (curr === startNeighbor) break;
        }

        const branch = node.edges[bi];
        const d = branch.dir;
        const otherDeg = nodes[branch.other].edges.length;
        const off = collarOffset(edges[branch.edge].length, otherDeg >= 2);
        const cPos = vAdd(P, vScale(d, off));
        const collarRing = hubRing.map(vi => {
          const rad = projectPerp(vSub(verts[vi], P), d);
          return addVert(vAdd(cPos, vScale(rad, nodeR)));
        });
        bridgeRings(hubRing, collarRing);
        setCollar(ni, branch.edge, { ring: collarRing, center: cPos, dir: d, radius: nodeR, isJunction: true });
      }
    }
  }

  // Pass 2: Build terminal rings for degree-1 nodes (matching opposite collar's ring count!)
  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    if (node.edges.length !== 1) continue;

    const branch = node.edges[0];
    const ei = branch.edge;
    const edge = edges[ei];
    const side = edge.u === ni ? 0 : 1;
    const otherSide = 1 - side;
    const otherCollar = collars[ei][otherSide];
    const P = node.pos;
    const dIn = branch.dir; // points from terminal into strut

    let ring;
    if (otherCollar) {
      // Match the exact radial directions of the opposite collar (reversed so CCW around +dIn)
      const m = otherCollar.ring.length;
      const radials = otherCollar.ring.map(vi => projectPerp(vSub(verts[vi], otherCollar.center), dIn));
      // Reverse order so it is CCW around +dIn (opposite to otherCollar.dir)
      const revRadials = radials.slice().reverse();
      ring = revRadials.map(rad => addVert(vAdd(P, vScale(rad, strutR))));
    } else {
      // Isolated single-segment edge (both ends degree 1): use 4-sided ring
      const [uAxis, vAxis] = orthoBasis(dIn);
      const dirs4 = [uAxis, vAxis, vScale(uAxis, -1), vScale(vAxis, -1)];
      ring = dirs4.map(rad => addVert(vAdd(P, vScale(rad, strutR))));
    }

    setCollar(ni, ei, { ring, center: P, dir: dIn, radius: strutR, isJunction: false });

    // Optional end cap (outward normal is -dIn, so winding is ring reversed? Wait:
    // ring is CCW around +dIn, so reversed ring is CCW around -dIn = outward!)
    if (caps === 'flat' || caps === 'round') {
      faces.push(ring.slice().reverse());
      if (caps === 'flat') addCreaseLoop(ring);
    }
  }

  // Pass 3: Bridge every edge's two collars with `segments` subdivisions & StrutSize waist
  for (let ei = 0; ei < edges.length; ei++) {
    const cU = collars[ei][0];
    const cV = collars[ei][1];
    if (!cU || !cV) continue;

    // cU.ring is CCW around +dir (from u -> v)
    // cV.ring is CCW around -dir (from v -> u), so reversed cV.ring is CCW around +dir!
    const ringA = cU.ring;
    const ringBRev = cV.ring.slice().reverse();

    if (ringA.length === ringBRev.length) {
      const m = ringA.length;
      // Find cyclic shift minimizing twist between ringA and ringBRev
      let bestShift = 0, bestDist = Infinity;
      for (let shift = 0; shift < m; shift++) {
        let sum = 0;
        for (let i = 0; i < m; i++) {
          sum += vLen(vSub(verts[ringA[i]], verts[ringBRev[(i + shift) % m]]));
        }
        if (sum < bestDist) { bestDist = sum; bestShift = shift; }
      }
      const ringB = Array.from({ length: m }, (_, i) => ringBRev[(i + bestShift) % m]);

      // Need at least 2 spans when both ends are junctions and strutSize differs from 1
      const spans = (cU.isJunction && cV.isJunction && Math.abs(strutSize - 1) > 0.02)
        ? Math.max(2, segCount)
        : segCount;

      if (spans <= 1) {
        bridgeRings(ringA, ringB);
      } else {
        const dir = edges[ei].dir;
        const radA = ringA.map(vi => projectPerp(vSub(verts[vi], cU.center), dir));
        const radB = ringB.map(vi => projectPerp(vSub(verts[vi], cV.center), dir));
        let prev = ringA;
        for (let s = 1; s < spans; s++) {
          const t = s / spans;
          const center = vLerp(cU.center, cV.center, t);
          let r;
          if (cU.isJunction && cV.isJunction) {
            // Smooth waist between two junction nodes
            const waist = Math.sin(Math.PI * t);
            r = nodeR + (strutR - nodeR) * waist;
          } else if (cU.isJunction) {
            r = nodeR + (strutR - nodeR) * Math.sin((Math.PI / 2) * t);
          } else if (cV.isJunction) {
            r = strutR + (nodeR - strutR) * (1 - Math.cos((Math.PI / 2) * t));
          } else {
            r = strutR;
          }
          const nextRing = [];
          for (let i = 0; i < m; i++) {
            const rad = vNorm(vLerp(radA[i], radB[i], t));
            nextRing.push(addVert(vAdd(center, vScale(rad, r))));
          }
          bridgeRings(prev, nextRing);
          prev = nextRing;
        }
        bridgeRings(prev, ringB);
      }
    } else {
      // Rare custom-tile case where a 3D V4 node connects directly to a planar V3 node:
      // bridge via an intermediate centroid ring so mesh stays watertight.
      const dir = edges[ei].dir;
      const midCenter = vLerp(cU.center, cV.center, 0.5);
      const [uAx, vAx] = orthoBasis(dir);
      const angleOf = vi => {
        const rel = vSub(verts[vi], midCenter);
        return Math.atan2(vDot(rel, vAx), vDot(rel, uAx));
      };
      const aList = ringA.map(vi => ({ vi, a: angleOf(vi) }));
      const bList = ringBRev.map(vi => ({ vi, a: angleOf(vi) }));
      // Simple greedy fan stitch around the circle
      const mA = aList.length, mB = bList.length;
      let i = 0, j = 0;
      const normDiff = (x, y) => {
        let d = x - y;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return Math.abs(d);
      };
      // Align start indices
      let bestJ = 0, bestD = Infinity;
      for (let k = 0; k < mB; k++) {
        const d = normDiff(aList[0].a, bList[k].a);
        if (d < bestD) { bestD = d; bestJ = k; }
      }
      const bRot = Array.from({ length: mB }, (_, k) => bList[(k + bestJ) % mB]);
      while (i < mA || j < mB) {
        const a0 = aList[i % mA], a1 = aList[(i + 1) % mA];
        const b0 = bRot[j % mB], b1 = bRot[(j + 1) % mB];
        if (i < mA && (j >= mB || normDiff(a1.a, b0.a) <= normDiff(a0.a, b1.a))) {
          faces.push([a0.vi, a1.vi, b0.vi]);
          i++;
        } else {
          faces.push([a0.vi, b1.vi, b0.vi]);
          j++;
        }
      }
    }
  }

  return { verts, faces, creases };
}

// Catmull-Clark SubD subdivision step with crease & open-boundary support
export function catmullClarkStep(mesh) {
  const { verts, faces, creases } = mesh;
  const nVerts = verts.length;
  const nFaces = faces.length;

  // 1. Face points
  const facePts = new Array(nFaces);
  for (let fi = 0; fi < nFaces; fi++) {
    const f = faces[fi];
    const sum = [0, 0, 0];
    for (const vi of f) {
      sum[0] += verts[vi][0]; sum[1] += verts[vi][1]; sum[2] += verts[vi][2];
    }
    const inv = 1 / f.length;
    facePts[fi] = [sum[0] * inv, sum[1] * inv, sum[2] * inv];
  }

  // 2. Edge adjacency & edge points
  const edgeMap = new Map();
  const vertFaces = Array.from({ length: nVerts }, () => []);
  const vertEdges = Array.from({ length: nVerts }, () => []);

  for (let fi = 0; fi < nFaces; fi++) {
    const f = faces[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      vertFaces[a].push(fi);
      const key = edgeKey(a, b);
      let rec = edgeMap.get(key);
      if (!rec) {
        rec = { a: Math.min(a, b), b: Math.max(a, b), faces: [], crease: creases.has(key), idx: -1 };
        edgeMap.set(key, rec);
        vertEdges[rec.a].push(rec);
        vertEdges[rec.b].push(rec);
      }
      rec.faces.push(fi);
    }
  }

  const newVerts = new Array(nVerts);
  const newCreases = new Set();

  // 3. Updated original vertex positions (Catmull-Clark + boundary/crease rules)
  for (let vi = 0; vi < nVerts; vi++) {
    const p = verts[vi];
    const incidentEdges = vertEdges[vi];
    const sharpEdges = incidentEdges.filter(e => e.faces.length < 2 || e.crease);

    if (sharpEdges.length === 2) {
      // Smooth crease / open boundary vertex: (6*P + Q1 + Q2) / 8
      const o0 = sharpEdges[0].a === vi ? sharpEdges[0].b : sharpEdges[0].a;
      const o1 = sharpEdges[1].a === vi ? sharpEdges[1].b : sharpEdges[1].a;
      newVerts[vi] = [
        (6 * p[0] + verts[o0][0] + verts[o1][0]) / 8,
        (6 * p[1] + verts[o0][1] + verts[o1][1]) / 8,
        (6 * p[2] + verts[o0][2] + verts[o1][2]) / 8,
      ];
    } else if (sharpEdges.length > 2 || incidentEdges.length === 0) {
      // Corner vertex: pin position
      newVerts[vi] = [p[0], p[1], p[2]];
    } else {
      // Smooth interior vertex: (F + 2R + (n - 3)P) / n
      const fList = vertFaces[vi];
      const n = fList.length;
      if (n < 3) {
        newVerts[vi] = [p[0], p[1], p[2]];
      } else {
        const F = [0, 0, 0];
        for (const fi of fList) {
          F[0] += facePts[fi][0]; F[1] += facePts[fi][1]; F[2] += facePts[fi][2];
        }
        F[0] /= n; F[1] /= n; F[2] /= n;

        const R = [0, 0, 0];
        const m = incidentEdges.length;
        for (const e of incidentEdges) {
          const va = verts[e.a], vb = verts[e.b];
          R[0] += (va[0] + vb[0]) * 0.5;
          R[1] += (va[1] + vb[1]) * 0.5;
          R[2] += (va[2] + vb[2]) * 0.5;
        }
        R[0] /= m; R[1] /= m; R[2] /= m;

        newVerts[vi] = [
          (F[0] + 2 * R[0] + (n - 3) * p[0]) / n,
          (F[1] + 2 * R[1] + (n - 3) * p[1]) / n,
          (F[2] + 2 * R[2] + (n - 3) * p[2]) / n,
        ];
      }
    }
  }

  // Append face points
  const faceOffset = newVerts.length;
  for (let fi = 0; fi < nFaces; fi++) {
    newVerts.push(facePts[fi]);
  }

  // Append edge points
  for (const rec of edgeMap.values()) {
    rec.idx = newVerts.length;
    const va = verts[rec.a], vb = verts[rec.b];
    if (rec.faces.length < 2 || rec.crease) {
      newVerts.push([(va[0] + vb[0]) * 0.5, (va[1] + vb[1]) * 0.5, (va[2] + vb[2]) * 0.5]);
      if (rec.crease) {
        newCreases.add(edgeKey(rec.a, rec.idx));
        newCreases.add(edgeKey(rec.b, rec.idx));
      }
    } else {
      const f0 = facePts[rec.faces[0]], f1 = facePts[rec.faces[1]];
      newVerts.push([
        (va[0] + vb[0] + f0[0] + f1[0]) * 0.25,
        (va[1] + vb[1] + f0[1] + f1[1]) * 0.25,
        (va[2] + vb[2] + f0[2] + f1[2]) * 0.25,
      ]);
    }
  }

  // 4. Emit subdivided quads
  const newFaces = [];
  for (let fi = 0; fi < nFaces; fi++) {
    const f = faces[fi];
    const m = f.length;
    const fp = faceOffset + fi;
    for (let i = 0; i < m; i++) {
      const vCurr = f[i];
      const vNext = f[(i + 1) % m];
      const vPrev = f[(i + m - 1) % m];
      const eNext = edgeMap.get(edgeKey(vCurr, vNext)).idx;
      const ePrev = edgeMap.get(edgeKey(vPrev, vCurr)).idx;
      newFaces.push([vCurr, eNext, fp, ePrev]);
    }
  }

  return { verts: newVerts, faces: newFaces, creases: newCreases };
}

// Triangulate a polygon mesh (quads/n-gons -> flat positions + triangle indices)
export function triangulateCage(mesh) {
  const positions = new Float32Array(mesh.verts.length * 3);
  for (let i = 0; i < mesh.verts.length; i++) {
    positions[i * 3] = mesh.verts[i][0];
    positions[i * 3 + 1] = mesh.verts[i][1];
    positions[i * 3 + 2] = mesh.verts[i][2];
  }
  const indices = [];
  for (const f of mesh.faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      indices.push(f[0], f[i], f[i + 1]);
    }
  }
  return {
    positions: Array.from(positions),
    indices,
    verts: mesh.verts,
    faces: mesh.faces,
    vertexCount: mesh.verts.length,
    faceCount: mesh.faces.length,
    triCount: indices.length / 3,
  };
}

// High-level entry point: lines -> MultiPipe SubD mesh
export function generateMultiPipe(lines, params = {}) {
  const subdLevel = clamp(Math.round(params.subdLevel ?? 2), 0, 3);
  let cage = buildMultiPipeCage(lines, params);
  for (let s = 0; s < subdLevel; s++) {
    cage = catmullClarkStep(cage);
  }
  return triangulateCage(cage);
}

// ============================================================================
// Orthogonal Surface Cage -> Catmull-Clark MultiPipe SubD
// Converts tile centrelines into crisp axis-aligned orthogonal quad surfaces
// with face-flush square openings; running Catmull-Clark once turns it into a
// smooth MultiPipe SubD junction.
// ============================================================================

const ORTHO_FACES = [
  { axis: 0, sign:  1, uAxis: 1, vAxis: 2 }, // +X: (+Y) x (+Z) = +X
  { axis: 0, sign: -1, uAxis: 2, vAxis: 1 }, // -X: (+Z) x (+Y) = -X
  { axis: 1, sign:  1, uAxis: 2, vAxis: 0 }, // +Y: (+Z) x (+X) = +Y
  { axis: 1, sign: -1, uAxis: 0, vAxis: 2 }, // -Y: (+X) x (+Z) = -Y
  { axis: 2, sign:  1, uAxis: 0, vAxis: 1 }, // +Z: (+X) x (+Y) = +Z
  { axis: 2, sign: -1, uAxis: 1, vAxis: 0 }, // -Z: (+Y) x (+X) = -Z
];

function unitAxisVec(axis, sign = 1) {
  const v = [0, 0, 0];
  v[axis] = sign;
  return v;
}

function dominantCardinalFace(vec) {
  const ax = Math.abs(vec[0]), ay = Math.abs(vec[1]), az = Math.abs(vec[2]);
  if (ax >= ay && ax >= az) return vec[0] >= 0 ? 0 : 1;
  if (ay >= ax && ay >= az) return vec[1] >= 0 ? 2 : 3;
  return vec[2] >= 0 ? 4 : 5;
}

export function buildOrthogonalCage(lines, params = {}) {
  const {
    hubSize = 48,        // half-width of central orthogonal hub in mm
    portSize = 40,       // half-width of square end openings in mm
    segments = 1,        // arm subdivisions (1 = crisp orthogonal quads like screenshot)
    caps = 'off',        // 'off' (hollow open square ends) | 'flat' | 'round'
    faceFlush = true,    // keep square end openings flush with voxel faces
    unitScale = 0.001,   // model units per mm (0.001 = metres)
  } = params;

  const { nodes, edges } = buildGraph(lines);
  if (!edges.length) return { verts: [], faces: [], creases: new Set() };

  // Find the primary junction node (highest degree; works for all single-voxel WFC tiles)
  let hubNodeIdx = 0;
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i].edges.length > nodes[hubNodeIdx].edges.length) hubNodeIdx = i;
  }

  // Continuous welded multi-junction network: build one seamless manifold SubD cage
  // with high kinkAngle so 120°-180° tile-to-tile joints flow smoothly without creases.
  const multiJunction = nodes.filter(n => n.edges.length >= 2).length > 1;
  if (multiJunction) {
    return buildMultiPipeCage(lines, {
      nodeSize: hubSize,
      strutSize: portSize / Math.max(1, hubSize),
      endOffset: 0.65,
      segments,
      kinkAngle: 85,
      cubeFit: 0.65,
      caps,
      unitScale,
    });
  }

  const hubNode = nodes[hubNodeIdx];
  const P = hubNode.pos;
  const segCount = Math.max(1, Math.min(6, Math.round(segments)));

  // Collect all branches leaving the hub node
  const branches = hubNode.edges.map(b => {
    const endPos = nodes[b.other].pos;
    const rel = vSub(endPos, P);
    const len = vLen(rel);
    const face = dominantCardinalFace(rel);
    const fDef = ORTHO_FACES[face];
    return {
      endPos,
      rel,
      len,
      dir: vScale(rel, 1 / Math.max(EPS, len)),
      face,
      uVal: rel[fDef.uAxis],
      vVal: rel[fDef.vAxis],
    };
  });

  // Group branches by cardinal exit face
  const byFace = Array.from({ length: 6 }, () => []);
  for (const b of branches) byFace[b.face].push(b);

  // Determine required orthogonal hub grid divisions along X, Y, Z (1 or 2)
  const divs = [1, 1, 1];
  for (let fi = 0; fi < 6; fi++) {
    const list = byFace[fi];
    if (list.length <= 1) continue;
    const { uAxis, vAxis } = ORTHO_FACES[fi];
    if (list.length === 2) {
      const du = Math.abs(list[0].uVal - list[1].uVal);
      const dv = Math.abs(list[0].vVal - list[1].vVal);
      if (du >= dv) divs[uAxis] = 2;
      else divs[vAxis] = 2;
    } else {
      divs[uAxis] = 2;
      divs[vAxis] = 2;
    }
  }

  // Clamp hub half-size safely below half the shortest branch length
  const minBranchLen = Math.min(...branches.map(b => b.len));
  const hubR = Math.min(Math.max(1e-5, hubSize * unitScale), minBranchLen * 0.44);
  const basePortR = Math.max(1e-5, portSize * unitScale);

  const verts = [];
  const faces = [];
  const creases = new Set();

  function addVert(p) {
    verts.push([p[0], p[1], p[2]]);
    return verts.length - 1;
  }

  function addCreaseLoop(ring) {
    for (let i = 0; i < ring.length; i++) {
      creases.add(edgeKey(ring[i], ring[(i + 1) % ring.length]));
    }
  }

  function bridgeRings(ringA, ringB) {
    const m = ringA.length;
    for (let i = 0; i < m; i++) {
      const next = (i + 1) % m;
      faces.push([ringA[i], ringA[next], ringB[next], ringB[i]]);
    }
  }

  // Create shared surface vertices of the central orthogonal box grid
  const [dx, dy, dz] = divs;
  const gridVertMap = new Map();
  function hubVert(ix, iy, iz) {
    const key = `${ix},${iy},${iz}`;
    if (!gridVertMap.has(key)) {
      const tx = (2 * ix) / dx - 1;
      const ty = (2 * iy) / dy - 1;
      const tz = (2 * iz) / dz - 1;
      gridVertMap.set(key, addVert([P[0] + tx * hubR, P[1] + ty * hubR, P[2] + tz * hubR]));
    }
    return gridVertMap.get(key);
  }

  function faceGridVert(fi, iu, iv) {
    const { axis, sign, uAxis, vAxis } = ORTHO_FACES[fi];
    const idx = [0, 0, 0];
    idx[axis] = sign > 0 ? divs[axis] : 0;
    idx[uAxis] = iu;
    idx[vAxis] = iv;
    return hubVert(idx[0], idx[1], idx[2]);
  }

  // Claim disjoint grid rectangles on each face and extrude arms
  for (let fi = 0; fi < 6; fi++) {
    const fDef = ORTHO_FACES[fi];
    const divU = divs[fDef.uAxis];
    const divV = divs[fDef.vAxis];
    const list = byFace[fi];
    const claimed = Array.from({ length: divU }, () => Array(divV).fill(false));

    // Assign each branch on face `fi` a disjoint rectangle [u0..u1] x [v0..v1]
    const assignments = [];
    if (list.length === 1) {
      assignments.push({ branch: list[0], u0: 0, u1: divU - 1, v0: 0, v1: divV - 1 });
    } else if (list.length === 2) {
      const du = Math.abs(list[0].uVal - list[1].uVal);
      const dv = Math.abs(list[0].vVal - list[1].vVal);
      if (du >= dv && divU === 2) {
        const sorted = list.slice().sort((a, b) => a.uVal - b.uVal);
        assignments.push({ branch: sorted[0], u0: 0, u1: 0, v0: 0, v1: divV - 1 });
        assignments.push({ branch: sorted[1], u0: 1, u1: 1, v0: 0, v1: divV - 1 });
      } else if (divV === 2) {
        const sorted = list.slice().sort((a, b) => a.vVal - b.vVal);
        assignments.push({ branch: sorted[0], u0: 0, u1: divU - 1, v0: 0, v1: 0 });
        assignments.push({ branch: sorted[1], u0: 0, u1: divU - 1, v0: 1, v1: 1 });
      } else {
        assignments.push({ branch: list[0], u0: 0, u1: 0, v0: 0, v1: 0 });
      }
    } else if (list.length > 2) {
      // Assign up to 4 branches to the closest free quadrants of a 2x2 face
      const quads = [
        { u: 0, v: 0, cu: -1, cv: -1 },
        { u: 1, v: 0, cu:  1, cv: -1 },
        { u: 0, v: 1, cu: -1, cv:  1 },
        { u: 1, v: 1, cu:  1, cv:  1 },
      ];
      const usedQ = new Set();
      for (const b of list.slice(0, 4)) {
        let best = -1, bestScore = -Infinity;
        for (let qi = 0; qi < quads.length; qi++) {
          if (usedQ.has(qi)) continue;
          const score = b.uVal * quads[qi].cu + b.vVal * quads[qi].cv;
          if (score > bestScore) { bestScore = score; best = qi; }
        }
        if (best >= 0) {
          usedQ.add(best);
          assignments.push({ branch: b, u0: quads[best].u, u1: quads[best].u, v0: quads[best].v, v1: quads[best].v });
        }
      }
    }

    // Compute safe non-overlapping port half-width for sibling ports on the same face
    let maxSiblingPortR = Infinity;
    if (list.length >= 2) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const dist = Math.max(
            Math.abs(list[i].uVal - list[j].uVal),
            Math.abs(list[i].vVal - list[j].vVal)
          );
          if (dist > EPS) maxSiblingPortR = Math.min(maxSiblingPortR, dist * 0.46);
        }
      }
    }
    const portR = Math.min(basePortR, maxSiblingPortR);

    // Extrude each claimed rectangle directly to its orthogonal square port
    for (const { branch, u0, u1, v0, v1 } of assignments) {
      for (let iu = u0; iu <= u1; iu++) {
        for (let iv = v0; iv <= v1; iv++) claimed[iu][iv] = true;
      }

      // Build CCW boundary loop of rectangle [u0..u1+1] x [v0..v1+1]
      const loopCoords = [];
      for (let iu = u0; iu <= u1; iu++) loopCoords.push([iu, v0]);
      for (let iv = v0; iv <= v1; iv++) loopCoords.push([u1 + 1, iv]);
      for (let iu = u1 + 1; iu >= u0 + 1; iu--) loopCoords.push([iu, v1 + 1]);
      for (let iv = v1 + 1; iv >= v0 + 1; iv--) loopCoords.push([u0, iv]);

      const hubLoop = loopCoords.map(([iu, iv]) => faceGridVert(fi, iu, iv));

      // Compute orthogonal tangent basis at the port
      let uVec = unitAxisVec(fDef.uAxis, 1);
      let vVec = unitAxisVec(fDef.vAxis, 1);
      if (!faceFlush) {
        uVec = projectPerp(uVec, branch.dir);
        vVec = vNorm(vCross(branch.dir, uVec));
        if (vDot(vVec, unitAxisVec(fDef.vAxis, 1)) < 0) vVec = vScale(vVec, -1);
      }

      const spanU = u1 + 1 - u0;
      const spanV = v1 + 1 - v0;
      const portPositions = loopCoords.map(([iu, iv]) => {
        const su = (2 * (iu - u0)) / spanU - 1;
        const sv = (2 * (iv - v0)) / spanV - 1;
        return vAdd(branch.endPos, vAdd(vScale(uVec, su * portR), vScale(vVec, sv * portR)));
      });

      const portLoop = portPositions.map(p => addVert(p));

      if (segCount <= 1) {
        bridgeRings(hubLoop, portLoop);
      } else {
        let prev = hubLoop;
        for (let s = 1; s < segCount; s++) {
          const t = s / segCount;
          const mid = hubLoop.map((vi, k) => addVert(vLerp(verts[vi], verts[portLoop[k]], t)));
          bridgeRings(prev, mid);
          prev = mid;
        }
        bridgeRings(prev, portLoop);
      }

      if (caps === 'flat' || caps === 'round') {
        faces.push(portLoop.slice());
        if (caps === 'flat') addCreaseLoop(portLoop);
      }
    }

    // Emit all unclaimed quads on face `fi` to close the central orthogonal hub
    for (let iu = 0; iu < divU; iu++) {
      for (let iv = 0; iv < divV; iv++) {
        if (claimed[iu][iv]) continue;
        faces.push([
          faceGridVert(fi, iu, iv),
          faceGridVert(fi, iu + 1, iv),
          faceGridVert(fi, iu + 1, iv + 1),
          faceGridVert(fi, iu, iv + 1),
        ]);
      }
    }
  }

  return { verts, faces, creases };
}

export function generateOrthogonalTile(lines, params = {}) {
  const subdLevel = clamp(Math.round(params.subdLevel ?? 0), 0, 3);
  let cage = buildOrthogonalCage(lines, params);
  for (let s = 0; s < subdLevel; s++) {
    cage = catmullClarkStep(cage);
  }
  return triangulateCage(cage);
}

