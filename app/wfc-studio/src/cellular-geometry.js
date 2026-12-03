/**
 * CELLULAR SPACE & LATTICE GEOMETRY ENGINE
 * Pure client-side computational geometry for:
 * - 3D Voronoi Polyhedral Foams (Half-Space Intersections & Lloyd Relaxation)
 * - 2.5D Extruded Voronoi Columns & Canopies
 * - Triangulated Prism & Tetrahedral Truss Cells
 * - Hexagonal Honeycomb & Kelvin Space Cells
 * - Solid polyhedra with adjustable gap / explosion factor
 * - Open porous biomimetic edge strut lattices (space frame / trabecular bone)
 * - Perforated / windowed cellular pavilions
 * - Single-mesh and separated-cell OBJ export
 * - Adjacency graph topology export
 */

// --- VECTOR 3D UTILS ---
export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

export function len3(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

export function norm3(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-9) return [0, 1, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// 3x3 Linear System Solver for 3 Plane Intersection
export function solve3x3(A, b) {
  const [
    [a00, a01, a02],
    [a10, a11, a12],
    [a20, a21, a22]
  ] = A;

  const det = a00 * (a11 * a22 - a12 * a21) -
              a01 * (a10 * a22 - a12 * a20) +
              a02 * (a10 * a21 - a11 * a20);

  if (Math.abs(det) < 1e-8) return null;
  const invDet = 1.0 / det;

  const x = (b[0] * (a11 * a22 - a12 * a21) -
             a01 * (b[1] * a22 - a12 * b[2]) +
             a02 * (b[1] * a21 - a11 * b[2])) * invDet;

  const y = (a00 * (b[1] * a22 - a12 * b[2]) -
             b[0] * (a10 * a22 - a12 * a20) +
             a02 * (a10 * b[2] - b[1] * a20)) * invDet;

  const z = (a00 * (a11 * b[2] - b[1] * a21) -
             a01 * (a10 * b[2] - b[1] * a20) +
             b[0] * (a10 * a21 - a11 * a20)) * invDet;

  return [x, y, z];
}

/**
 * Compute convex polyhedron from a collection of half-spaces: n . X <= c
 */
export function computeConvexPolyhedronFromHalfspaces(planes) {
  const eps = 1e-4;
  const numPlanes = planes.length;
  const rawVertices = [];

  // Find all valid triple-plane intersection vertices
  for (let i = 0; i < numPlanes - 2; i++) {
    for (let j = i + 1; j < numPlanes - 1; j++) {
      for (let k = j + 1; k < numPlanes; k++) {
        const A = [planes[i].n, planes[j].n, planes[k].n];
        const b = [planes[i].c, planes[j].c, planes[k].c];
        const pt = solve3x3(A, b);
        if (!pt) continue;

        let inside = true;
        for (let p = 0; p < numPlanes; p++) {
          const val = planes[p].n[0] * pt[0] + planes[p].n[1] * pt[1] + planes[p].n[2] * pt[2];
          if (val > planes[p].c + eps) {
            inside = false;
            break;
          }
        }

        if (inside) {
          let dup = false;
          for (const v of rawVertices) {
            if (Math.hypot(v[0] - pt[0], v[1] - pt[1], v[2] - pt[2]) < 1e-3) {
              dup = true;
              break;
            }
          }
          if (!dup) rawVertices.push(pt);
        }
      }
    }
  }

  if (rawVertices.length < 4) return { faces: [], vertices: [] };

  // Reconstruct planar polygon faces
  const faces = [];
  for (let p = 0; p < numPlanes; p++) {
    const pl = planes[p];
    const faceVerts = [];
    for (const v of rawVertices) {
      const dist = Math.abs(pl.n[0] * v[0] + pl.n[1] * v[1] + pl.n[2] * v[2] - pl.c);
      if (dist < 1e-3) faceVerts.push(v);
    }
    if (faceVerts.length < 3) continue;

    let cx = 0, cy = 0, cz = 0;
    for (const v of faceVerts) { cx += v[0]; cy += v[1]; cz += v[2]; }
    cx /= faceVerts.length; cy /= faceVerts.length; cz /= faceVerts.length;

    const nx = pl.n[0], ny = pl.n[1], nz = pl.n[2];
    let ux = 0, uy = 0, uz = 0;
    if (Math.abs(nx) < 0.9) {
      ux = 0; uy = -nz; uz = ny;
    } else {
      ux = -ny; uy = nx; uz = 0;
    }
    const uLen = Math.hypot(ux, uy, uz);
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;

    const sorted = faceVerts.slice().sort((a, b) => {
      const da = [a[0] - cx, a[1] - cy, a[2] - cz];
      const db = [b[0] - cx, b[1] - cy, b[2] - cz];
      const ua = da[0] * ux + da[1] * uy + da[2] * uz;
      const va = da[0] * vx + da[1] * vy + da[2] * vz;
      const ub = db[0] * ux + db[1] * uy + db[2] * uz;
      const vb = db[0] * vx + db[1] * vy + db[2] * vz;
      return Math.atan2(va, ua) - Math.atan2(vb, ub);
    });

    faces.push({
      vertices: sorted,
      normal: [nx, ny, nz],
      neighbor: pl.neighborId !== undefined ? pl.neighborId : -1
    });
  }

  return { faces, vertices: rawVertices };
}

/**
 * Compute volume and centroid of convex polyhedron by tetrahedral decomposition
 */
export function computePolyhedronMetrics(faces, vertices) {
  if (!faces || faces.length < 4 || !vertices || vertices.length < 4) {
    return { volume: 0, centroid: [0, 0, 0] };
  }

  let px = 0, py = 0, pz = 0;
  for (const v of vertices) { px += v[0]; py += v[1]; pz += v[2]; }
  px /= vertices.length; py /= vertices.length; pz /= vertices.length;
  const P = [px, py, pz];

  let totalVol = 0;
  let cx = 0, cy = 0, cz = 0;

  for (const f of faces) {
    const v = f.vertices;
    for (let m = 1; m < v.length - 1; m++) {
      const A = v[0], B = v[m], C = v[m + 1];
      const vAB = sub3(B, A);
      const vAC = sub3(C, A);
      const cross = cross3(vAB, vAC);
      const vAP = sub3(P, A);
      const tetVol = Math.abs(dot3(vAP, cross)) / 6.0;

      if (tetVol > 1e-7) {
        totalVol += tetVol;
        cx += ((P[0] + A[0] + B[0] + C[0]) / 4) * tetVol;
        cy += ((P[1] + A[1] + B[1] + C[1]) / 4) * tetVol;
        cz += ((P[2] + A[2] + B[2] + C[2]) / 4) * tetVol;
      }
    }
  }

  if (totalVol > 1e-6) {
    return {
      volume: totalVol,
      centroid: [cx / totalVol, cy / totalVol, cz / totalVol]
    };
  }
  return { volume: 0, centroid: P };
}

/**
 * Generate 3D Voronoi Polyhedral Cells
 */
export function generate3DVoronoiCells(seeds, bounds = { min: [-5, 0, -5], max: [5, 10, 5] }, maxNeighbors = 22) {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const numSeeds = seeds.length;
  const cells = [];

  for (let i = 0; i < numSeeds; i++) {
    const si = seeds[i];
    const planes = [
      { n: [-1, 0, 0], c: -x0, neighborId: -1 },
      { n: [1, 0, 0],  c: x1,  neighborId: -1 },
      { n: [0, -1, 0], c: -y0, neighborId: -1 },
      { n: [0, 1, 0],  c: y1,  neighborId: -1 },
      { n: [0, 0, -1], c: -z0, neighborId: -1 },
      { n: [0, 0, 1],  c: z1,  neighborId: -1 }
    ];

    const nbs = [];
    for (let j = 0; j < numSeeds; j++) {
      if (i === j) continue;
      const sj = seeds[j];
      const dSq = (sj[0] - si[0])**2 + (sj[1] - si[1])**2 + (sj[2] - si[2])**2;
      nbs.push({ j, dSq, sj });
    }
    nbs.sort((a, b) => a.dSq - b.dSq);

    const useCount = Math.min(nbs.length, maxNeighbors);
    for (let k = 0; k < useCount; k++) {
      const { j, dSq, sj } = nbs[k];
      const d = Math.sqrt(dSq);
      if (d < 1e-6) continue;
      const nx = (sj[0] - si[0]) / d;
      const ny = (sj[1] - si[1]) / d;
      const nz = (sj[2] - si[2]) / d;
      const mx = (si[0] + sj[0]) / 2;
      const my = (si[1] + sj[1]) / 2;
      const mz = (si[2] + sj[2]) / 2;
      const c = nx * mx + ny * my + nz * mz;
      planes.push({ n: [nx, ny, nz], c, neighborId: j });
    }

    const { faces, vertices } = computeConvexPolyhedronFromHalfspaces(planes);
    const { volume, centroid } = computePolyhedronMetrics(faces, vertices);

    const neighborSet = new Set();
    for (const f of faces) {
      if (f.neighbor !== -1 && f.neighbor !== i) {
        neighborSet.add(f.neighbor);
      }
    }

    cells.push({
      id: i,
      type: 'voronoi_3d',
      seed: si.slice(),
      faces,
      vertices,
      volume,
      centroid,
      neighbors: Array.from(neighborSet).sort((a, b) => a - b),
      active: true
    });
  }

  return cells;
}

/**
 * Centroidal Voronoi Tessellation (CVT) Lloyd Relaxation Step
 */
export function relaxVoronoiCells(cells, bounds, factor = 0.6) {
  const newSeeds = cells.map(c => {
    if (!c.centroid || c.volume <= 1e-5) return c.seed.slice();
    return [
      c.seed[0] * (1 - factor) + c.centroid[0] * factor,
      c.seed[1] * (1 - factor) + c.centroid[1] * factor,
      c.seed[2] * (1 - factor) + c.centroid[2] * factor
    ];
  });
  return generate3DVoronoiCells(newSeeds, bounds);
}

/**
 * Seed generation strategies
 */
export function generateSeeds(count = 24, bounds = { min: [-5, 0, -5], max: [5, 10, 5] }, strategy = 'random', options = {}) {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const seeds = [];

  if (strategy === 'jittered_grid') {
    const nx = Math.max(2, Math.round(Math.cbrt(count * (dx / Math.max(dy, dz)))));
    const ny = Math.max(2, Math.round(Math.cbrt(count * (dy / Math.max(dx, dz)))));
    const nz = Math.max(2, Math.round(count / (nx * ny)));
    const jitter = options.jitter !== undefined ? options.jitter : 0.35;

    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let iz = 0; iz < nz; iz++) {
          if (seeds.length >= count) break;
          const bx = x0 + ((ix + 0.5) / nx) * dx;
          const by = y0 + ((iy + 0.5) / ny) * dy;
          const bz = z0 + ((iz + 0.5) / nz) * dz;
          const jx = (Math.random() - 0.5) * (dx / nx) * jitter * 2;
          const jy = (Math.random() - 0.5) * (dy / ny) * jitter * 2;
          const jz = (Math.random() - 0.5) * (dz / nz) * jitter * 2;
          seeds.push([bx + jx, by + jy, bz + jz]);
        }
      }
    }
  } else if (strategy === 'height_gradient') {
    // Dense at bottom, sparser at top (or vice versa)
    const bias = options.bias || 'bottom'; // 'bottom' or 'top'
    for (let i = 0; i < count; i++) {
      const rx = x0 + Math.random() * dx;
      const rz = z0 + Math.random() * dz;
      let t = Math.random();
      t = bias === 'bottom' ? Math.pow(t, 1.8) : 1 - Math.pow(1 - t, 1.8);
      const ry = y0 + t * dy;
      seeds.push([rx, ry, rz]);
    }
  } else if (strategy === 'radial') {
    // Cylindrical radial tower
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const maxR = Math.min(dx, dz) * 0.45;
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * maxR;
      const ry = y0 + Math.random() * dy;
      seeds.push([cx + r * Math.cos(theta), ry, cz + r * Math.sin(theta)]);
    }
  } else {
    // Default uniform random
    for (let i = 0; i < count; i++) {
      seeds.push([
        x0 + Math.random() * dx,
        y0 + Math.random() * dy,
        z0 + Math.random() * dz
      ]);
    }
  }

  return seeds.slice(0, count);
}

/**
 * 2.5D Extruded Voronoi Columns & Canopies
 * Extrudes 2D Voronoi polygons on X-Z plane upwards into columns of varied or stepped heights
 */
export function generateExtrudedVoronoiColumns(seedCount = 16, bounds = { min: [-5, 0, -5], max: [5, 8, 5] }, heightVariation = 0.5) {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const totalH = y1 - y0;

  // 2D seeds in X-Z
  const seeds2D = [];
  for (let i = 0; i < seedCount; i++) {
    seeds2D.push([x0 + Math.random() * dx, z0 + Math.random() * dz]);
  }

  // 2D Voronoi polygon clipping in X-Z plane
  const cells = [];
  for (let i = 0; i < seedCount; i++) {
    const si = seeds2D[i];
    // Start with 2D bounding rectangle: [x, z]
    let poly = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1]
    ];

    for (let j = 0; j < seedCount; j++) {
      if (i === j) continue;
      const sj = seeds2D[j];
      const mx = (si[0] + sj[0]) / 2;
      const mz = (si[1] + sj[1]) / 2;
      const nx = sj[0] - si[0];
      const nz = sj[1] - si[1];
      const d = Math.hypot(nx, nz);
      if (d < 1e-5) continue;
      const unx = nx / d;
      const unz = nz / d;

      // Clip 2D polygon against (p - m) . un <= 0
      const newPoly = [];
      const n = poly.length;
      for (let k = 0; k < n; k++) {
        const cur = poly[k];
        const nxt = poly[(k + 1) % n];
        const dCur = (cur[0] - mx) * unx + (cur[1] - mz) * unz;
        const dNxt = (nxt[0] - mx) * unx + (nxt[1] - mz) * unz;

        if (dCur <= 1e-5) newPoly.push(cur);
        if ((dCur > 1e-5 && dNxt < -1e-5) || (dCur < -1e-5 && dNxt > 1e-5)) {
          const t = dCur / (dCur - dNxt);
          newPoly.push([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])]);
        }
      }
      poly = newPoly;
      if (poly.length < 3) break;
    }

    if (poly.length < 3) continue;

    // Extrude 2D polygon into 3D prism column
    // Height can vary by distance from center or noise
    const distFromCenter = Math.hypot(si[0] - (x0 + x1) / 2, si[1] - (z0 + z1) / 2) / (Math.hypot(dx, dz) / 2);
    const colH = totalH * (1 - heightVariation * distFromCenter * 0.8) * (0.6 + 0.4 * Math.sin(i * 1.5));
    const h = Math.max(totalH * 0.25, Math.min(totalH, colH));

    const bottomVerts = poly.map(p => [p[0], y0, p[1]]);
    const topVerts = poly.map(p => [p[0], y0 + h, p[1]]);
    const allVerts = [...bottomVerts, ...topVerts];

    const faces = [];
    // Bottom face (pointing down -Y)
    faces.push({
      vertices: bottomVerts.slice().reverse(),
      normal: [0, -1, 0],
      neighbor: -1
    });
    // Top face (pointing up +Y)
    faces.push({
      vertices: topVerts.slice(),
      normal: [0, 1, 0],
      neighbor: -1
    });
    // Side quad faces
    const n = poly.length;
    for (let k = 0; k < n; k++) {
      const nextK = (k + 1) % n;
      const b0 = bottomVerts[k];
      const b1 = bottomVerts[nextK];
      const t1 = topVerts[nextK];
      const t0 = topVerts[k];

      const edgeX = b1[0] - b0[0];
      const edgeZ = b1[2] - b0[2];
      const normal = norm3([edgeZ, 0, -edgeX]);

      faces.push({
        vertices: [b0, b1, t1, t0],
        normal,
        neighbor: -1
      });
    }

    // Centroid
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p[0]; cz += p[1]; }
    cx /= poly.length; cz /= poly.length;
    const centroid = [cx, y0 + h / 2, cz];

    // Compute 2D polygon area * h
    let area2D = 0;
    for (let k = 0; k < n; k++) {
      const nextK = (k + 1) % n;
      area2D += poly[k][0] * poly[nextK][1] - poly[nextK][0] * poly[k][1];
    }
    const volume = Math.abs(area2D / 2) * h;

    cells.push({
      id: i,
      type: 'voronoi_column',
      seed: [si[0], y0 + h / 2, si[1]],
      faces,
      vertices: allVerts,
      volume,
      centroid,
      columnHeight: h,
      neighbors: [],
      active: true
    });
  }

  // Calculate neighbors among columns (shared bottom polygon edge)
  for (let i = 0; i < cells.length; i++) {
    const ci = cells[i];
    for (let j = i + 1; j < cells.length; j++) {
      const cj = cells[j];
      const d = Math.hypot(ci.seed[0] - cj.seed[0], ci.seed[2] - cj.seed[2]);
      if (d < (dx + dz) / Math.sqrt(seedCount) * 1.5) {
        ci.neighbors.push(j);
        cj.neighbors.push(i);
      }
    }
  }

  return cells;
}

/**
 * Generate Triangulated Space Cells (Triangular Prisms & Tetrahedral Lattice)
 */
export function generateTriangulatedCells(gridX = 4, gridY = 3, gridZ = 4, bounds = { min: [-6, 0, -6], max: [6, 9, 6] }, mode = 'prism') {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const stepX = (x1 - x0) / gridX;
  const stepY = (y1 - y0) / gridY;
  const stepZ = (z1 - z0) / gridZ;

  const cells = [];
  let id = 0;

  for (let iy = 0; iy < gridY; iy++) {
    const by0 = y0 + iy * stepY;
    const by1 = by0 + stepY;

    for (let ix = 0; ix < gridX; ix++) {
      const bx0 = x0 + ix * stepX;
      const bx1 = bx0 + stepX;

      for (let iz = 0; iz < gridZ; iz++) {
        const bz0 = z0 + iz * stepZ;
        const bz1 = bz0 + stepZ;

        // Quad in X-Z split into 2 triangles: T1 and T2
        // T1: (bx0, bz0), (bx1, bz0), (bx0, bz1)
        // T2: (bx1, bz0), (bx1, bz1), (bx0, bz1)

        const tris = [
          [
            [bx0, bz0],
            [bx1, bz0],
            [bx0, bz1]
          ],
          [
            [bx1, bz0],
            [bx1, bz1],
            [bx0, bz1]
          ]
        ];

        for (const tri of tris) {
          const bottom = tri.map(p => [p[0], by0, p[1]]);
          const top = tri.map(p => [p[0], by1, p[1]]);
          const allVerts = [...bottom, ...top];

          const faces = [
            // Bottom face
            { vertices: [bottom[0], bottom[2], bottom[1]], normal: [0, -1, 0], neighbor: -1 },
            // Top face
            { vertices: [top[0], top[1], top[2]], normal: [0, 1, 0], neighbor: -1 },
            // 3 side rects
            {
              vertices: [bottom[0], bottom[1], top[1], top[0]],
              normal: norm3(cross3(sub3(bottom[1], bottom[0]), [0, 1, 0])),
              neighbor: -1
            },
            {
              vertices: [bottom[1], bottom[2], top[2], top[1]],
              normal: norm3(cross3(sub3(bottom[2], bottom[1]), [0, 1, 0])),
              neighbor: -1
            },
            {
              vertices: [bottom[2], bottom[0], top[0], top[2]],
              normal: norm3(cross3(sub3(bottom[0], bottom[2]), [0, 1, 0])),
              neighbor: -1
            }
          ];

          const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
          const cy = (by0 + by1) / 2;
          const cz = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;

          const triArea = Math.abs((tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])) / 2;
          const volume = triArea * stepY;

          cells.push({
            id: id++,
            type: 'triangulated_prism',
            seed: [cx, cy, cz],
            faces,
            vertices: allVerts,
            volume,
            centroid: [cx, cy, cz],
            neighbors: [],
            active: true
          });
        }
      }
    }
  }

  // Compute neighbor adjacency
  for (let i = 0; i < cells.length; i++) {
    const ci = cells[i];
    for (let j = i + 1; j < cells.length; j++) {
      const cj = cells[j];
      const d = dist3(ci.centroid, cj.centroid);
      if (d < Math.max(stepX, stepY, stepZ) * 1.5) {
        ci.neighbors.push(j);
        cj.neighbors.push(i);
      }
    }
  }

  return cells;
}

/**
 * Generate Hexagonal Honeycomb Prism Cells
 */
export function generateHexagonalCells(radius = 1.5, gridRings = 2, height = 8, bounds = { min: [-6, 0, -6], max: [6, 8, 6] }) {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const totalH = Math.min(height, y1 - y0);

  const cells = [];
  let id = 0;

  // Generate 2D axial hex coordinates (q, r)
  const hexCenters = [];
  const R = radius;
  const w = Math.sqrt(3) * R; // width between hex columns
  const hStep = 1.5 * R;      // row vertical step

  for (let q = -gridRings; q <= gridRings; q++) {
    const r1 = Math.max(-gridRings, -q - gridRings);
    const r2 = Math.min(gridRings, -q + gridRings);
    for (let r = r1; r <= r2; r++) {
      const cx = (x0 + x1) / 2 + w * (q + r / 2);
      const cz = (z0 + z1) / 2 + hStep * r;
      if (cx >= x0 - R && cx <= x1 + R && cz >= z0 - R && cz <= z1 + R) {
        hexCenters.push({ q, r, cx, cz });
      }
    }
  }

  for (const hc of hexCenters) {
    // 6 vertices of regular hexagon
    const hex2D = [];
    for (let a = 0; a < 6; a++) {
      const angle = (Math.PI / 180) * (60 * a + 30);
      hex2D.push([
        hc.cx + R * Math.cos(angle),
        hc.cz + R * Math.sin(angle)
      ]);
    }

    const bottom = hex2D.map(p => [p[0], y0, p[1]]);
    const top = hex2D.map(p => [p[0], y0 + totalH, p[1]]);
    const allVerts = [...bottom, ...top];

    const faces = [
      // Bottom face
      { vertices: bottom.slice().reverse(), normal: [0, -1, 0], neighbor: -1 },
      // Top face
      { vertices: top.slice(), normal: [0, 1, 0], neighbor: -1 }
    ];

    for (let k = 0; k < 6; k++) {
      const nextK = (k + 1) % 6;
      const b0 = bottom[k], b1 = bottom[nextK];
      const t1 = top[nextK], t0 = top[k];
      const edge = sub3(b1, b0);
      const normal = norm3(cross3(edge, [0, 1, 0]));
      faces.push({
        vertices: [b0, b1, t1, t0],
        normal,
        neighbor: -1
      });
    }

    const volume = ((3 * Math.sqrt(3)) / 2) * R * R * totalH;

    cells.push({
      id: id++,
      type: 'hex_honeycomb',
      seed: [hc.cx, y0 + totalH / 2, hc.cz],
      faces,
      vertices: allVerts,
      volume,
      centroid: [hc.cx, y0 + totalH / 2, hc.cz],
      neighbors: [],
      active: true
    });
  }

  // Neighbor adjacency
  for (let i = 0; i < cells.length; i++) {
    const ci = cells[i];
    for (let j = i + 1; j < cells.length; j++) {
      const cj = cells[j];
      const d = dist3(ci.centroid, cj.centroid);
      if (d < R * 2.1) {
        ci.neighbors.push(j);
        cj.neighbors.push(i);
      }
    }
  }

  return cells;
}

/**
 * Build Solid Polyhedral Buffer Data (triangles, normals, cell indices)
 * gap: 0.0 (welded together) to 0.4 (exploded modular blocks with gap)
 */
export function buildSolidMeshData(cells, gap = 0.0) {
  const positions = [];
  const normals = [];
  const cellIndices = [];
  const wireEdges = [];

  for (const cell of cells) {
    if (!cell.active || !cell.faces) continue;
    const c = cell.centroid;
    const shrink = Math.max(0, Math.min(0.5, gap));

    for (const face of cell.faces) {
      const v = face.vertices;
      if (v.length < 3) continue;

      // Apply centroid-directed shrink if gap > 0
      const shifted = shrink > 0 ? v.map(pt => [
        pt[0] + (c[0] - pt[0]) * shrink,
        pt[1] + (c[1] - pt[1]) * shrink,
        pt[2] + (c[2] - pt[2]) * shrink
      ]) : v;

      // Collect wireframe edges
      for (let k = 0; k < shifted.length; k++) {
        const nextK = (k + 1) % shifted.length;
        wireEdges.push(shifted[k], shifted[nextK]);
      }

      // Triangulate face fan from vertex 0
      const norm = face.normal;
      for (let m = 1; m < shifted.length - 1; m++) {
        const A = shifted[0];
        const B = shifted[m];
        const C = shifted[m + 1];

        positions.push(...A, ...B, ...C);
        normals.push(...norm, ...norm, ...norm);
        cellIndices.push(cell.id, cell.id, cell.id);
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    cellIndices: new Int32Array(cellIndices),
    wireEdges: new Float32Array(wireEdges.flat())
  };
}

/**
 * Extract all unique 3D edges across polyhedra
 */
export function extractUniqueEdges(cells) {
  const edgeMap = new Map();
  const edges = [];

  const quant = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;

  for (const cell of cells) {
    if (!cell.active || !cell.faces) continue;
    for (const f of cell.faces) {
      const v = f.vertices;
      const n = v.length;
      for (let i = 0; i < n; i++) {
        const p1 = v[i];
        const p2 = v[(i + 1) % n];
        const k1 = quant(p1);
        const k2 = quant(p2);
        const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;

        if (!edgeMap.has(key)) {
          edgeMap.set(key, true);
          edges.push({ p1, p2, cellId: cell.id });
        }
      }
    }
  }

  return edges;
}

/**
 * Build Hollow Porous Biomimetic Lattice (Struts / Beams along edges)
 * Creates 3D box or hexagonal beam geometry around every unique cell edge
 */
export function buildHollowLatticeMeshData(cells, strutRadius = 0.08) {
  const edges = extractUniqueEdges(cells);
  const positions = [];
  const normals = [];
  const cellIndices = [];

  // Generate 4-sided prismatic beam for each edge segment
  for (const edge of edges) {
    const { p1, p2, cellId } = edge;
    const dir = sub3(p2, p1);
    const len = len3(dir);
    if (len < 1e-4) continue;
    const uDir = norm3(dir);

    // Compute two orthogonal vectors perpendicular to uDir
    let up = [0, 1, 0];
    if (Math.abs(uDir[1]) > 0.9) up = [1, 0, 0];
    const uSide = norm3(cross3(uDir, up));
    const uNorm = norm3(cross3(uDir, uSide));

    const r = Math.max(0.01, strutRadius);
    const offsets = [
      add3(scale3(uSide, r), scale3(uNorm, r)),
      add3(scale3(uSide, -r), scale3(uNorm, r)),
      add3(scale3(uSide, -r), scale3(uNorm, -r)),
      add3(scale3(uSide, r), scale3(uNorm, -r))
    ];

    const ring1 = offsets.map(off => add3(p1, off));
    const ring2 = offsets.map(off => add3(p2, off));

    // 4 side quad faces
    for (let i = 0; i < 4; i++) {
      const nextI = (i + 1) % 4;
      const a = ring1[i];
      const b = ring1[nextI];
      const c = ring2[nextI];
      const d = ring2[i];

      const edgeA = sub3(b, a);
      const edgeB = sub3(d, a);
      const faceNorm = norm3(cross3(edgeA, edgeB));

      // Triangle 1: a, b, c
      positions.push(...a, ...b, ...c);
      normals.push(...faceNorm, ...faceNorm, ...faceNorm);
      cellIndices.push(cellId, cellId, cellId);

      // Triangle 2: a, c, d
      positions.push(...a, ...c, ...d);
      normals.push(...faceNorm, ...faceNorm, ...faceNorm);
      cellIndices.push(cellId, cellId, cellId);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    cellIndices: new Int32Array(cellIndices)
  };
}

/**
 * Build Perforated / Windowed Cells (Open Walk-Through Pavilion Chambers)
 * Each face has an inner cutout aperture
 */
export function buildPerforatedMeshData(cells, holeRatio = 0.55, gap = 0.02) {
  const positions = [];
  const normals = [];
  const cellIndices = [];

  for (const cell of cells) {
    if (!cell.active || !cell.faces) continue;
    const c = cell.centroid;
    const shrink = Math.max(0, Math.min(0.3, gap));

    for (const face of cell.faces) {
      const v = face.vertices;
      if (v.length < 3) continue;

      // Outer ring
      const outer = shrink > 0 ? v.map(pt => [
        pt[0] + (c[0] - pt[0]) * shrink,
        pt[1] + (c[1] - pt[1]) * shrink,
        pt[2] + (c[2] - pt[2]) * shrink
      ]) : v;

      // Compute face center
      let fcx = 0, fcy = 0, fcz = 0;
      for (const pt of outer) { fcx += pt[0]; fcy += pt[1]; fcz += pt[2]; }
      fcx /= outer.length; fcy /= outer.length; fcz /= outer.length;
      const faceCenter = [fcx, fcy, fcz];

      // Inner ring (window cutout)
      const ratio = Math.max(0.1, Math.min(0.85, holeRatio));
      const inner = outer.map(pt => [
        pt[0] * (1 - ratio) + faceCenter[0] * ratio,
        pt[1] * (1 - ratio) + faceCenter[1] * ratio,
        pt[2] * (1 - ratio) + faceCenter[2] * ratio
      ]);

      const norm = face.normal;
      const n = outer.length;

      // Annular border quads between outer ring and inner cutout
      for (let i = 0; i < n; i++) {
        const nextI = (i + 1) % n;
        const o0 = outer[i];
        const o1 = outer[nextI];
        const i1 = inner[nextI];
        const i0 = inner[i];

        positions.push(...o0, ...o1, ...i1);
        normals.push(...norm, ...norm, ...norm);
        cellIndices.push(cell.id, cell.id, cell.id);

        positions.push(...o0, ...i1, ...i0);
        normals.push(...norm, ...norm, ...norm);
        cellIndices.push(cell.id, cell.id, cell.id);
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    cellIndices: new Int32Array(cellIndices)
  };
}

/**
 * EXPORT STUDIO: Wavefront OBJ File Generation
 * Supports:
 * - singleMesh: true -> unified welded single object
 * - singleMesh: false -> separated by cell (`o Cell_0`, `o Cell_1`, ..., with distinct materials)
 * - mode: 'solid' | 'lattice' | 'perforated'
 */
export function exportCellsToOBJ(cells, options = {}) {
  const {
    singleMesh = true,
    mode = 'solid',
    gap = 0.03,
    strutThickness = 0.08,
    holeRatio = 0.55
  } = options;

  let lines = [
    '# FORM / LAB — Cellular Space & Lattice Studio',
    `# Mode: ${mode.toUpperCase()} | Format: ${singleMesh ? 'Single Merged Mesh' : 'Separated Individual Cells'}`,
    `# Total Active Cells: ${cells.filter(c => c.active).length}`,
    ''
  ];

  if (mode === 'lattice') {
    const data = buildHollowLatticeMeshData(cells, strutThickness);
    return buildOBJFromMeshData(data, singleMesh, 'Cellular_Lattice');
  } else if (mode === 'perforated') {
    const data = buildPerforatedMeshData(cells, holeRatio, gap);
    return buildOBJFromMeshData(data, singleMesh, 'Cellular_Pavilion');
  }

  // Solid Polyhedra mode
  let vertexOffset = 1;
  const activeCells = cells.filter(c => c.active);

  if (singleMesh) {
    lines.push('o Cellular_Assembly');
    lines.push('g Cellular_Merged');
    lines.push('usemtl Cellular_Material');

    for (const cell of activeCells) {
      const c = cell.centroid;
      const shrink = Math.max(0, Math.min(0.5, gap));

      for (const face of cell.faces) {
        const v = face.vertices;
        if (v.length < 3) continue;

        const shifted = shrink > 0 ? v.map(pt => [
          pt[0] + (c[0] - pt[0]) * shrink,
          pt[1] + (c[1] - pt[1]) * shrink,
          pt[2] + (c[2] - pt[2]) * shrink
        ]) : v;

        const startIdx = vertexOffset;
        for (const pt of shifted) {
          lines.push(`v ${pt[0].toFixed(5)} ${pt[1].toFixed(5)} ${pt[2].toFixed(5)}`);
          vertexOffset++;
        }
        const faceIndices = [];
        for (let k = 0; k < shifted.length; k++) {
          faceIndices.push(startIdx + k);
        }
        lines.push(`f ${faceIndices.join(' ')}`);
      }
    }
  } else {
    // Separated by cell: each cell has its own named object 'o Cell_ID'
    for (const cell of activeCells) {
      lines.push('');
      lines.push(`o Cell_${cell.id}`);
      lines.push(`g Cell_${cell.id}_Group`);
      lines.push(`usemtl CellMat_${cell.id}`);

      const c = cell.centroid;
      const shrink = Math.max(0, Math.min(0.5, gap));

      for (const face of cell.faces) {
        const v = face.vertices;
        if (v.length < 3) continue;

        const shifted = shrink > 0 ? v.map(pt => [
          pt[0] + (c[0] - pt[0]) * shrink,
          pt[1] + (c[1] - pt[1]) * shrink,
          pt[2] + (c[2] - pt[2]) * shrink
        ]) : v;

        const startIdx = vertexOffset;
        for (const pt of shifted) {
          lines.push(`v ${pt[0].toFixed(5)} ${pt[1].toFixed(5)} ${pt[2].toFixed(5)}`);
          vertexOffset++;
        }
        const faceIndices = [];
        for (let k = 0; k < shifted.length; k++) {
          faceIndices.push(startIdx + k);
        }
        lines.push(`f ${faceIndices.join(' ')}`);
      }
    }
  }

  return lines.join('\n');
}

function buildOBJFromMeshData(meshData, singleMesh, defaultName) {
  const { positions, normals, cellIndices } = meshData;
  const lines = [
    '# FORM / LAB — Cellular Space & Lattice Studio',
    `# Object: ${defaultName}`,
    ''
  ];

  const totalVerts = positions.length / 3;
  if (totalVerts === 0) return '# Empty geometry\n';

  // Write all vertices and normals
  for (let i = 0; i < totalVerts; i++) {
    const ix = i * 3;
    lines.push(`v ${positions[ix].toFixed(5)} ${positions[ix + 1].toFixed(5)} ${positions[ix + 2].toFixed(5)}`);
  }
  for (let i = 0; i < totalVerts; i++) {
    const ix = i * 3;
    lines.push(`vn ${normals[ix].toFixed(4)} ${normals[ix + 1].toFixed(4)} ${normals[ix + 2].toFixed(4)}`);
  }

  const triCount = totalVerts / 3;

  if (singleMesh) {
    lines.push(`o ${defaultName}`);
    lines.push(`g ${defaultName}_Group`);
    lines.push('usemtl Material_Main');
    for (let t = 0; t < triCount; t++) {
      const i1 = t * 3 + 1;
      const i2 = t * 3 + 2;
      const i3 = t * 3 + 3;
      lines.push(`f ${i1}//${i1} ${i2}//${i2} ${i3}//${i3}`);
    }
  } else {
    // Group triangles by cell index
    const cellGroups = new Map();
    for (let t = 0; t < triCount; t++) {
      const cId = cellIndices[t * 3];
      if (!cellGroups.has(cId)) cellGroups.set(cId, []);
      cellGroups.get(cId).push(t);
    }

    for (const [cId, tris] of cellGroups.entries()) {
      lines.push('');
      lines.push(`o Cell_${cId}`);
      lines.push(`g Cell_${cId}_Group`);
      lines.push(`usemtl CellMat_${cId}`);
      for (const t of tris) {
        const i1 = t * 3 + 1;
        const i2 = t * 3 + 2;
        const i3 = t * 3 + 3;
        lines.push(`f ${i1}//${i1} ${i2}//${i2} ${i3}//${i3}`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * EXPORT ADJACENCY GRAPH JSON
 * Export complete topological network for Grasshopper / Python / Rhino
 */
export function exportCellGraphJSON(cells) {
  const activeCells = cells.filter(c => c.active);
  const nodes = activeCells.map(c => ({
    id: c.id,
    type: c.type,
    seed: c.seed,
    centroid: c.centroid,
    volume: c.volume,
    faceCount: c.faces ? c.faces.length : 0,
    vertexCount: c.vertices ? c.vertices.length : 0,
    neighbors: c.neighbors
  }));

  const linkSet = new Set();
  const edges = [];
  for (const c of activeCells) {
    for (const nb of c.neighbors) {
      const k = c.id < nb ? `${c.id}-${nb}` : `${nb}-${c.id}`;
      if (!linkSet.has(k)) {
        linkSet.add(k);
        edges.push({ source: c.id, target: nb });
      }
    }
  }

  return JSON.stringify({
    generator: 'FORM / LAB Cellular Space & Lattice Studio',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    cellCount: activeCells.length,
    edgeCount: edges.length,
    nodes,
    links: edges
  }, null, 2);
}
