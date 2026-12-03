/**
 * wfc-cellular-engine.js
 * Multi-Lattice Cellular Topology & Generalized Graph Wave Function Collapse
 * 
 * Supports:
 * 1. Voronoi Modules: 3D Organic Voronoi Polyhedra, Lloyd Centroidal Relaxation, Kelvin BCC Foam
 * 2. Triangular Modules: Equilateral Triangular Prisms & Deltahedral Honeycombs
 * 3. Cubic Modules: Classical 3D Cartesian Grid
 */

// ==========================================
// 1. Vector & Geometric Math Helpers
// ==========================================
export const vec = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]
    ],
    len: a => Math.hypot(a[0], a[1], a[2]),
    dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
    norm: a => {
        const l = Math.hypot(a[0], a[1], a[2]);
        return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
    },
    mid: (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]
};

// Seeded PRNG for deterministic reproducible growth
export class SeededPRNG {
    constructor(seed = 42) {
        this.s = (seed | 0) || 42;
    }
    next() {
        let t = (this.s = (this.s + 0x6D2B79F5) | 0);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(min, max) {
        return min + this.next() * (max - min);
    }
    choice(arr) {
        return arr[Math.floor(this.next() * arr.length)];
    }
}

// ==========================================
// 2. 3D Voronoi Polyhedron Clipper
// ==========================================
export function createBoxPolyhedron(min, max) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    return [
        { normal: [0, 0, -1], vertices: [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], neighbor: -1 },
        { normal: [0, 0, 1], vertices: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], neighbor: -1 },
        { normal: [0, -1, 0], vertices: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], neighbor: -1 },
        { normal: [0, 1, 0], vertices: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], neighbor: -1 },
        { normal: [-1, 0, 0], vertices: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], neighbor: -1 },
        { normal: [1, 0, 0], vertices: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], neighbor: -1 },
    ];
}

export function clipFaceByPlane(face, planePoint, planeNormal, eps = 1e-6) {
    const verts = face.vertices;
    const n = verts.length;
    if (n < 3) return { newFace: null, cutSegments: [] };

    const dists = verts.map(v => vec.dot(vec.sub(v, planePoint), planeNormal));
    const newVerts = [];
    const cutPoints = [];

    for (let i = 0; i < n; i++) {
        const vCurr = verts[i];
        const vNext = verts[(i + 1) % n];
        const dCurr = dists[i];
        const dNext = dists[(i + 1) % n];

        if (dCurr <= eps) {
            newVerts.push(vCurr);
        }

        if ((dCurr > eps && dNext < -eps) || (dCurr < -eps && dNext > eps)) {
            const t = dCurr / (dCurr - dNext);
            const intersect = vec.add(vCurr, vec.mul(vec.sub(vNext, vCurr), t));
            newVerts.push(intersect);
            cutPoints.push(intersect);
        }
    }

    const cutSegments = [];
    if (cutPoints.length >= 2) {
        cutSegments.push([cutPoints[0], cutPoints[1]]);
    }

    if (newVerts.length < 3) return { newFace: null, cutSegments };
    return {
        newFace: { ...face, vertices: newVerts },
        cutSegments
    };
}

export function clipPolyhedronByHalfspace(poly, planePoint, planeNormal, neighborId) {
    const newFaces = [];
    const allCutSegments = [];

    for (const face of poly) {
        const { newFace, cutSegments } = clipFaceByPlane(face, planePoint, planeNormal);
        if (newFace) newFaces.push(newFace);
        if (cutSegments && cutSegments.length > 0) {
            allCutSegments.push(...cutSegments);
        }
    }

    if (allCutSegments.length >= 2) {
        const pts = [];
        allCutSegments.forEach(seg => {
            [seg[0], seg[1]].forEach(p => {
                if (!pts.some(q => vec.dist(p, q) < 1e-5)) {
                    pts.push(p);
                }
            });
        });

        if (pts.length >= 3) {
            const sum = pts.reduce((acc, p) => vec.add(acc, p), [0, 0, 0]);
            const c = vec.mul(sum, 1 / pts.length);

            let u = vec.norm(vec.cross(planeNormal, Math.abs(planeNormal[1]) > 0.88 ? [1, 0, 0] : [0, 1, 0]));
            let v = vec.cross(planeNormal, u);

            pts.sort((a, b) => {
                const da = vec.sub(a, c), db = vec.sub(b, c);
                const angA = Math.atan2(vec.dot(da, v), vec.dot(da, u));
                const angB = Math.atan2(vec.dot(db, v), vec.dot(db, u));
                return angA - angB;
            });

            newFaces.push({
                normal: planeNormal,
                vertices: pts,
                neighbor: neighborId
            });
        }
    }

    return newFaces;
}

export function computeFaceMetrics(face) {
    const v = face.vertices;
    if (!v || v.length < 3) return { area: 0, center: [0, 0, 0] };
    let area = 0;
    let cx = 0, cy = 0, cz = 0;
    const p0 = v[0];
    for (let i = 1; i < v.length - 1; i++) {
        const p1 = v[i], p2 = v[i + 1];
        const e1 = vec.sub(p1, p0), e2 = vec.sub(p2, p0);
        const cr = vec.cross(e1, e2);
        const triArea = 0.5 * vec.len(cr);
        area += triArea;
        const triCx = (p0[0] + p1[0] + p2[0]) / 3;
        const triCy = (p0[1] + p1[1] + p2[1]) / 3;
        const triCz = (p0[2] + p1[2] + p2[2]) / 3;
        cx += triCx * triArea;
        cy += triCy * triArea;
        cz += triCz * triArea;
    }
    if (area > 1e-9) {
        cx /= area; cy /= area; cz /= area;
    }
    return { area, center: [cx, cy, cz] };
}

export function computePolyhedronCentroidAndVolume(poly) {
    if (!poly || poly.length === 0) return { centroid: [0, 0, 0], volume: 0 };
    let totalVol = 0;
    let cx = 0, cy = 0, cz = 0;
    const pRef = poly[0]?.vertices?.[0] || [0, 0, 0];

    for (const face of poly) {
        const v = face.vertices;
        if (!v || v.length < 3) continue;
        for (let i = 1; i < v.length - 1; i++) {
            const p1 = v[i], p2 = v[i + 1];
            const a = vec.sub(v[0], pRef), b = vec.sub(p1, pRef), c = vec.sub(p2, pRef);
            const vol = Math.abs(vec.dot(a, vec.cross(b, c))) / 6.0;
            totalVol += vol;
            const tetCx = (pRef[0] + v[0][0] + p1[0] + p2[0]) * 0.25;
            const tetCy = (pRef[1] + v[0][1] + p1[1] + p2[1]) * 0.25;
            const tetCz = (pRef[2] + v[0][2] + p1[2] + p2[2]) * 0.25;
            cx += tetCx * vol;
            cy += tetCy * vol;
            cz += tetCz * vol;
        }
    }
    if (totalVol > 1e-9) {
        return {
            centroid: [cx / totalVol, cy / totalVol, cz / totalVol],
            volume: totalVol
        };
    }
    return { centroid: pRef, volume: 0 };
}

// ==========================================
// 3. Voronoi Lattice Generator
// ==========================================
export function generateVoronoiLattice({
    cellCount = 36,
    bounds = { x: 8, y: 5, z: 8 },
    distribution = 'organic', // 'organic' | 'kelvin' | 'columnar'
    relaxationSteps = 3,
    seed = 42
}) {
    const prng = new SeededPRNG(seed);
    const halfX = bounds.x * 0.5, halfZ = bounds.z * 0.5;
    const bMin = [-halfX, 0, -halfZ];
    const bMax = [halfX, bounds.y, halfZ];

    let seedPoints = [];

    if (distribution === 'kelvin') {
        // Space-filling BCC (Body-Centered Cubic) lattice generating truncated octahedra
        const spacing = 2.4;
        const nx = Math.ceil(bounds.x / spacing);
        const ny = Math.ceil(bounds.y / spacing);
        const nz = Math.ceil(bounds.z / spacing);

        for (let y = 0; y < ny; y++) {
            for (let z = 0; z < nz; z++) {
                for (let x = 0; x < nx; x++) {
                    const cx = (x - (nx - 1) / 2) * spacing;
                    const cy = y * spacing + 0.5 * spacing;
                    const cz = (z - (nz - 1) / 2) * spacing;
                    if (cy <= bounds.y && seedPoints.length < cellCount) {
                        seedPoints.push([cx, cy, cz]);
                    }
                    // BCC interior point
                    const bccX = cx + spacing * 0.5;
                    const bccY = cy + spacing * 0.5;
                    const bccZ = cz + spacing * 0.5;
                    if (bccY <= bounds.y && seedPoints.length < cellCount) {
                        seedPoints.push([bccX, bccY, bccZ]);
                    }
                }
            }
        }
    } else if (distribution === 'columnar') {
        // Hexagonal columnar basalt cells (columns in X-Z, segmented in Y)
        const hexR = 1.6;
        const hexH = bounds.y / Math.max(2, Math.floor(bounds.y / 2.0));
        const layers = Math.floor(bounds.y / hexH);
        const hexW = Math.sqrt(3) * hexR;
        const cols = Math.ceil(bounds.x / hexW);
        const rows = Math.ceil(bounds.z / (hexR * 1.5));

        for (let l = 0; l < layers; l++) {
            const cy = (l + 0.5) * hexH;
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    if (seedPoints.length >= cellCount) break;
                    const offset = (r % 2 === 1) ? hexW * 0.5 : 0;
                    const cx = (c - (cols - 1) / 2) * hexW + offset + prng.range(-0.15, 0.15);
                    const cz = (r - (rows - 1) / 2) * (hexR * 1.5) + prng.range(-0.15, 0.15);
                    seedPoints.push([cx, cy, cz]);
                }
            }
        }
    } else {
        // Organic Lloyd Relaxed Poisson distribution
        for (let i = 0; i < cellCount; i++) {
            seedPoints.push([
                prng.range(-halfX * 0.88, halfX * 0.88),
                prng.range(0.3, bounds.y - 0.3),
                prng.range(-halfZ * 0.88, halfZ * 0.88)
            ]);
        }
    }

    // Ensure we don't exceed cellCount
    if (seedPoints.length > cellCount) {
        seedPoints = seedPoints.slice(0, cellCount);
    }

    // Centroidal Voronoi Relaxation (Lloyd iterations)
    const effectiveRelaxSteps = (distribution === 'kelvin') ? 0 : relaxationSteps;
    for (let step = 0; step < effectiveRelaxSteps; step++) {
        const nextSeeds = [];
        seedPoints.forEach((s, i) => {
            let poly = createBoxPolyhedron(bMin, bMax);
            seedPoints.forEach((other, j) => {
                if (i === j) return;
                const dist = vec.dist(s, other);
                if (dist > bounds.x * 0.85) return; // distance cull
                const mid = vec.mid(s, other);
                const dir = vec.norm(vec.sub(other, s));
                poly = clipPolyhedronByHalfspace(poly, mid, dir, j);
            });
            const { centroid } = computePolyhedronCentroidAndVolume(poly);
            // Constrain within bounding box
            nextSeeds.push([
                Math.max(bMin[0] + 0.2, Math.min(bMax[0] - 0.2, centroid[0])),
                Math.max(bMin[1] + 0.2, Math.min(bMax[1] - 0.2, centroid[1])),
                Math.max(bMin[2] + 0.2, Math.min(bMax[2] - 0.2, centroid[2]))
            ]);
        });
        seedPoints = nextSeeds;
    }

    // Final clipping to build cells & adjacency graph
    const cells = [];
    seedPoints.forEach((s, i) => {
        let poly = createBoxPolyhedron(bMin, bMax);
        // Find candidate neighbors sorted by distance
        const candidates = [];
        seedPoints.forEach((other, j) => {
            if (i === j) return;
            candidates.push({ id: j, dist: vec.dist(s, other), pos: other });
        });
        candidates.sort((a, b) => a.dist - b.dist);

        // Clip against nearest neighbors
        const maxCheck = Math.min(candidates.length, 36);
        for (let k = 0; k < maxCheck; k++) {
            const other = candidates[k];
            const mid = vec.mid(s, other.pos);
            const dir = vec.norm(vec.sub(other.pos, s));
            poly = clipPolyhedronByHalfspace(poly, mid, dir, other.id);
        }

        // Calculate face centers, areas, and shared neighbors
        const neighborSet = new Set();
        const faces = [];
        poly.forEach(f => {
            const metrics = computeFaceMetrics(f);
            if (metrics.area > 0.05) { // filter degenerate sliver faces
                faces.push({
                    normal: f.normal,
                    vertices: f.vertices,
                    neighbor: f.neighbor,
                    area: metrics.area,
                    center: metrics.center
                });
                if (f.neighbor >= 0) {
                    neighborSet.add(f.neighbor);
                }
            }
        });

        const { centroid, volume } = computePolyhedronCentroidAndVolume(faces);

        cells.push({
            id: i,
            seed: s,
            centroid,
            volume,
            faces,
            neighbors: Array.from(neighborSet).sort((a, b) => a - b),
            polyhedron: faces,
            latticeType: 'voronoi'
        });
    });

    return {
        type: 'voronoi',
        distribution,
        cells,
        bounds,
        bMin,
        bMax
    };
}

// ==========================================
// 4. Triangular Modules Lattice Generator
// ==========================================
export function generateTriangularLattice({
    edgeLen = 2.4,
    rows = 4,
    cols = 5,
    layers = 3,
    layerHeight = 2.0,
    latticeSubtype = 'prism' // 'prism' | 'octet'
}) {
    const cells = [];
    const hTri = (Math.sqrt(3) / 2) * edgeLen;
    const totalW = cols * (edgeLen * 0.5);
    const totalD = rows * hTri;
    const totalH = layers * layerHeight;

    const bMin = [-totalW * 0.5, 0, -totalD * 0.5];
    const bMax = [totalW * 0.5, totalH, totalD * 0.5];

    if (latticeSubtype === 'octet') {
        // Octet-Truss (alternating regular tetrahedra and octahedra)
        const a = edgeLen;
        const sTet = a / (2 * Math.sqrt(2));
        const sOct = a / Math.sqrt(2);

        // Generate alternating grid nodes
        for (let y = 0; y < layers; y++) {
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const isOcta = ((r + c + y) % 2 === 0);
                    const cx = (c - (cols - 1) / 2) * a;
                    const cy = y * (a * Math.sqrt(2 / 3)) + a * 0.5;
                    const cz = (r - (rows - 1) / 2) * (a * Math.sqrt(3) / 2);
                    const cellId = cells.length;

                    // Triangular faces of octahedron (8) or tetrahedron (4)
                    const faces = [];
                    const faceCount = isOcta ? 8 : 4;

                    for (let f = 0; f < faceCount; f++) {
                        const ang = (f * (Math.PI * 2 / faceCount));
                        const fn = [Math.cos(ang) * 0.8, (f % 2 === 0 ? 0.6 : -0.6), Math.sin(ang) * 0.8];
                        const normFn = vec.norm(fn);
                        const fc = vec.add([cx, cy, cz], vec.mul(normFn, isOcta ? sOct * 0.5 : sTet * 0.5));
                        faces.push({
                            normal: normFn,
                            center: fc,
                            area: (Math.sqrt(3) / 4) * a * a,
                            vertices: [
                                vec.add(fc, [a * 0.25, 0, -a * 0.25]),
                                vec.add(fc, [-a * 0.25, 0, -a * 0.25]),
                                vec.add(fc, [0, a * 0.35, a * 0.25])
                            ],
                            neighbor: -1
                        });
                    }

                    cells.push({
                        id: cellId,
                        gridCoord: { r, c, y },
                        isOcta,
                        centroid: [cx, cy, cz],
                        volume: isOcta ? (Math.sqrt(2) / 3) * Math.pow(a, 3) : (Math.pow(a, 3) / (6 * Math.sqrt(2))),
                        faces,
                        neighbors: [],
                        latticeType: 'octet'
                    });
                }
            }
        }

        // Connect adjacent tetrahedra and octahedra
        cells.forEach(c1 => {
            cells.forEach(c2 => {
                if (c1.id !== c2.id && c1.isOcta !== c2.isOcta) {
                    const d = vec.dist(c1.centroid, c2.centroid);
                    if (d < a * 1.15 && !c1.neighbors.includes(c2.id)) {
                        c1.neighbors.push(c2.id);
                    }
                }
            });
        });

    } else {
        // Equilateral Triangular Prisms (Layered 5-face cells: 2 triangular caps + 3 lateral rectangular faces)
        for (let y = 0; y < layers; y++) {
            const yB = y * layerHeight;
            const yT = (y + 1) * layerHeight;
            const cy = (yB + yT) * 0.5;

            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const isUp = ((r + c) % 2 === 0);
                    const cx = (c - (cols - 1) / 2) * (edgeLen * 0.5);
                    const cz = (r - (rows - 1) / 2) * hTri;
                    const cellId = cells.length;

                    // Vertices of triangular prism
                    let vBottom, vTop;
                    if (isUp) {
                        // Pointing +Z
                        vBottom = [
                            [cx, yB, cz + (2 / 3) * hTri],
                            [cx - edgeLen * 0.5, yB, cz - (1 / 3) * hTri],
                            [cx + edgeLen * 0.5, yB, cz - (1 / 3) * hTri]
                        ];
                        vTop = [
                            [cx, yT, cz + (2 / 3) * hTri],
                            [cx - edgeLen * 0.5, yT, cz - (1 / 3) * hTri],
                            [cx + edgeLen * 0.5, yT, cz - (1 / 3) * hTri]
                        ];
                    } else {
                        // Pointing -Z
                        vBottom = [
                            [cx, yB, cz - (2 / 3) * hTri],
                            [cx + edgeLen * 0.5, yB, cz + (1 / 3) * hTri],
                            [cx - edgeLen * 0.5, yB, cz + (1 / 3) * hTri]
                        ];
                        vTop = [
                            [cx, yT, cz - (2 / 3) * hTri],
                            [cx + edgeLen * 0.5, yT, cz + (1 / 3) * hTri],
                            [cx - edgeLen * 0.5, yT, cz + (1 / 3) * hTri]
                        ];
                    }

                    // 5 Faces: Bottom (-Y), Top (+Y), and 3 sides
                    const faces = [
                        // Bottom triangle (-Y)
                        {
                            normal: [0, -1, 0],
                            vertices: [vBottom[2], vBottom[1], vBottom[0]],
                            center: [cx, yB, cz],
                            area: 0.5 * edgeLen * hTri,
                            neighbor: -1,
                            faceType: 'tri_bottom'
                        },
                        // Top triangle (+Y)
                        {
                            normal: [0, 1, 0],
                            vertices: [vTop[0], vTop[1], vTop[2]],
                            center: [cx, yT, cz],
                            area: 0.5 * edgeLen * hTri,
                            neighbor: -1,
                            faceType: 'tri_top'
                        },
                        // Side 1
                        {
                            normal: vec.norm(vec.cross(vec.sub(vBottom[1], vBottom[0]), [0, 1, 0])),
                            vertices: [vBottom[0], vBottom[1], vTop[1], vTop[0]],
                            center: vec.mid(vBottom[0], vTop[1]),
                            area: edgeLen * layerHeight,
                            neighbor: -1,
                            faceType: 'rect_side'
                        },
                        // Side 2
                        {
                            normal: vec.norm(vec.cross(vec.sub(vBottom[2], vBottom[1]), [0, 1, 0])),
                            vertices: [vBottom[1], vBottom[2], vTop[2], vTop[1]],
                            center: vec.mid(vBottom[1], vTop[2]),
                            area: edgeLen * layerHeight,
                            neighbor: -1,
                            faceType: 'rect_side'
                        },
                        // Side 3
                        {
                            normal: vec.norm(vec.cross(vec.sub(vBottom[0], vBottom[2]), [0, 1, 0])),
                            vertices: [vBottom[2], vBottom[0], vTop[0], vTop[2]],
                            center: vec.mid(vBottom[2], vTop[0]),
                            area: edgeLen * layerHeight,
                            neighbor: -1,
                            faceType: 'rect_side'
                        }
                    ];

                    cells.push({
                        id: cellId,
                        gridCoord: { r, c, y },
                        isUp,
                        centroid: [cx, cy, cz],
                        volume: (0.5 * edgeLen * hTri) * layerHeight,
                        faces,
                        neighbors: [],
                        latticeType: 'triangular_prism'
                    });
                }
            }
        }

        // Wire 5 neighbors for each triangular prism
        cells.forEach(cell => {
            const { r, c, y } = cell.gridCoord;
            const findCell = (nr, nc, ny) => cells.find(t => t.gridCoord.r === nr && t.gridCoord.c === nc && t.gridCoord.y === ny);
            const nbs = [];

            // Horizontal neighbors
            const left = findCell(r, c - 1, y);
            if (left) nbs.push(left.id);
            const right = findCell(r, c + 1, y);
            if (right) nbs.push(right.id);
            const verticalTri = cell.isUp ? findCell(r - 1, c, y) : findCell(r + 1, c, y);
            if (verticalTri) nbs.push(verticalTri.id);

            // Vertical neighbors (stacking)
            const below = findCell(r, c, y - 1);
            if (below) nbs.push(below.id);
            const above = findCell(r, c, y + 1);
            if (above) nbs.push(above.id);

            cell.neighbors = nbs;
        });
    }

    return {
        type: 'triangular',
        latticeSubtype,
        cells,
        bounds: { x: totalW, y: totalH, z: totalD },
        bMin,
        bMax
    };
}

// ==========================================
// 5. Cubic Modules Lattice Generator (Reference)
// ==========================================
export function generateCubicLattice({
    nx = 4,
    ny = 3,
    nz = 4,
    cellSize = 2.0
}) {
    const cells = [];
    const totalW = nx * cellSize;
    const totalH = ny * cellSize;
    const totalD = nz * cellSize;

    const bMin = [-totalW * 0.5, 0, -totalD * 0.5];
    const bMax = [totalW * 0.5, totalH, totalD * 0.5];

    for (let y = 0; y < ny; y++) {
        for (let z = 0; z < nz; z++) {
            for (let x = 0; x < nx; x++) {
                const cx = (x - (nx - 1) / 2) * cellSize;
                const cy = (y + 0.5) * cellSize;
                const cz = (z - (nz - 1) / 2) * cellSize;
                const s = cellSize * 0.5;
                const cellId = cells.length;

                const faces = [
                    { normal: [1, 0, 0], center: [cx + s, cy, cz], area: cellSize * cellSize, neighbor: -1 },
                    { normal: [-1, 0, 0], center: [cx - s, cy, cz], area: cellSize * cellSize, neighbor: -1 },
                    { normal: [0, 1, 0], center: [cx, cy + s, cz], area: cellSize * cellSize, neighbor: -1 },
                    { normal: [0, -1, 0], center: [cx, cy - s, cz], area: cellSize * cellSize, neighbor: -1 },
                    { normal: [0, 0, 1], center: [cx, cy, cz + s], area: cellSize * cellSize, neighbor: -1 },
                    { normal: [0, 0, -1], center: [cx, cy, cz - s], area: cellSize * cellSize, neighbor: -1 },
                ];

                cells.push({
                    id: cellId,
                    gridCoord: { x, y, z },
                    centroid: [cx, cy, cz],
                    volume: Math.pow(cellSize, 3),
                    faces,
                    neighbors: [],
                    latticeType: 'cube'
                });
            }
        }
    }

    // 6-way orthogonal neighbors
    cells.forEach(cell => {
        const { x, y, z } = cell.gridCoord;
        const findCell = (ax, ay, az) => cells.find(c => c.gridCoord.x === ax && c.gridCoord.y === ay && c.gridCoord.z === az);
        const dirs = [
            [1, 0, 0], [-1, 0, 0],
            [0, 1, 0], [0, -1, 0],
            [0, 0, 1], [0, 0, -1]
        ];
        const nbs = [];
        dirs.forEach(([dx, dy, dz], fIdx) => {
            const nb = findCell(x + dx, y + dy, z + dz);
            if (nb) {
                nbs.push(nb.id);
                cell.faces[fIdx].neighbor = nb.id;
            }
        });
        cell.neighbors = nbs;
    });

    return {
        type: 'cube',
        cells,
        bounds: { x: totalW, y: totalH, z: totalD },
        bMin,
        bMax
    };
}

// ==========================================
// 6. Cellular Modules Definitions
// ==========================================
export const DEFAULT_CELLULAR_MODULES = [
    {
        id: 'mod_hub',
        name: 'Hub Core Node',
        kind: 'hub',
        color: '#f97316', // Vibrant Orange / Warm Terracotta
        weight: 1.2,
        description: 'Multi-port minimal surface sleeve node connecting shared facet ports to adjacent cells.'
    },
    {
        id: 'mod_conduit',
        name: 'Branch Conduit Pipe',
        kind: 'conduit',
        color: '#8b5cf6', // Violet / Purple Conduit
        weight: 1.0,
        description: 'Directional tubular conduit spanning contiguous cells. Creates continuous vascular channels.'
    },
    {
        id: 'mod_membrane',
        name: 'Porous Membrane Infill',
        kind: 'membrane',
        color: '#10b981', // Emerald / Sage Bio Membrane
        weight: 0.9,
        description: 'Micro-porous biological gyroid infill for structural dampening and air/light permeation.'
    },
    {
        id: 'mod_shell',
        name: 'Crystalline Shell Panel',
        kind: 'shell',
        color: '#06b6d4', // Cyan / Mineral Shell
        weight: 0.8,
        description: 'Beveled polyhedral shell with perimeter ribs and faceted cladding panels.'
    },
    {
        id: 'mod_void',
        name: 'Open Void Chamber',
        kind: 'void',
        color: '#cbd5e1', // Slate Grey / Translucent Void
        weight: 0.5,
        description: 'Negative space chamber for lightwells, courtyards, and architectural circulation.'
    }
];

// Socket Compatibility Table
// Each module defines which other modules it can connect with across shared facets
export const MODULE_COMPATIBILITY = {
    mod_hub: ['mod_hub', 'mod_conduit', 'mod_membrane', 'mod_shell'],
    mod_conduit: ['mod_hub', 'mod_conduit', 'mod_membrane'],
    mod_membrane: ['mod_hub', 'mod_conduit', 'mod_membrane', 'mod_shell'],
    mod_shell: ['mod_hub', 'mod_membrane', 'mod_shell', 'mod_void'],
    mod_void: ['mod_shell', 'mod_void']
};

// ==========================================
// 7. Generalized Graph WFC Growth Solver
// ==========================================
export class CellularWFCSolver {
    constructor({
        lattice,
        modules = DEFAULT_CELLULAR_MODULES,
        compatibility = MODULE_COMPATIBILITY,
        seed = 42,
        growthMode = 'frontier' // 'frontier' | 'entropy'
    }) {
        this.lattice = lattice;
        this.modules = modules;
        this.compatibility = compatibility;
        this.seed = seed;
        this.random = new SeededPRNG(seed);
        this.growthMode = growthMode;

        this.status = 'ready'; // 'ready' | 'running' | 'solved' | 'contradiction'
        this.stepCount = 0;
        this.growthFrontier = new Set();
        this.growthOriginId = null;

        this.cellsState = new Map();
        this.initStates();
    }

    initStates() {
        this.cellsState.clear();
        this.growthFrontier.clear();
        this.stepCount = 0;
        this.status = 'ready';

        const allModuleIds = this.modules.map(m => m.id);

        this.lattice.cells.forEach(cell => {
            this.cellsState.set(cell.id, {
                id: cell.id,
                collapsed: false,
                chosenModule: null,
                domain: new Set(allModuleIds),
                entropy: allModuleIds.length,
                isSeedOrigin: false,
                isFrontier: false,
                stepCollapsed: -1
            });
        });
    }

    setGrowthOrigin(cellId, startingModuleId = 'mod_hub') {
        const state = this.cellsState.get(cellId);
        if (!state) return;

        this.growthOriginId = cellId;
        state.isSeedOrigin = true;
        this.collapseCell(cellId, startingModuleId);
    }

    collapseCell(cellId, moduleId) {
        const state = this.cellsState.get(cellId);
        if (!state || state.collapsed) return;

        state.collapsed = true;
        state.chosenModule = moduleId;
        state.domain = new Set([moduleId]);
        state.entropy = 0;
        state.stepCollapsed = ++this.stepCount;

        // Remove from frontier
        this.growthFrontier.delete(cellId);
        state.isFrontier = false;

        // Propagate constraints to neighbors and add to frontier
        this.propagateFrom(cellId);

        // Check if fully solved
        let allDone = true;
        for (const s of this.cellsState.values()) {
            if (!s.collapsed) { allDone = false; break; }
        }
        if (allDone) {
            this.status = 'solved';
        }
    }

    propagateFrom(sourceCellId) {
        const sourceState = this.cellsState.get(sourceCellId);
        const sourceModule = sourceState.chosenModule;
        const allowedNeighbors = this.compatibility[sourceModule] || [];

        const cellDef = this.lattice.cells[sourceCellId];
        if (!cellDef || !cellDef.neighbors) return;

        cellDef.neighbors.forEach(nbId => {
            const nbState = this.cellsState.get(nbId);
            if (!nbState || nbState.collapsed) return;

            // Constrain domain to intersection with allowed
            const oldSize = nbState.domain.size;
            const newDomain = new Set();
            nbState.domain.forEach(cand => {
                if (allowedNeighbors.includes(cand)) {
                    newDomain.add(cand);
                }
            });

            if (newDomain.size === 0) {
                // If strict compatibility causes contradiction, fallback to soft void
                newDomain.add('mod_void');
            }

            nbState.domain = newDomain;
            nbState.entropy = newDomain.size;

            // Add uncollapsed neighbor to active growth frontier
            this.growthFrontier.add(nbId);
            nbState.isFrontier = true;
        });
    }

    /**
     * Advances the cellular growth by 1 cell
     */
    step() {
        if (this.status === 'solved' || this.status === 'contradiction') return false;

        let targetCellId = null;

        if (this.growthMode === 'frontier' && this.growthFrontier.size > 0) {
            // Frontier Mode: Pick cell on active frontier with lowest entropy
            let minEntropy = Infinity;
            const candidates = [];
            for (const fId of this.growthFrontier) {
                const s = this.cellsState.get(fId);
                if (s.entropy < minEntropy) {
                    minEntropy = s.entropy;
                    candidates.length = 0;
                    candidates.push(fId);
                } else if (s.entropy === minEntropy) {
                    candidates.push(fId);
                }
            }
            targetCellId = this.random.choice(candidates);
        } else {
            // Global Lowest Entropy WFC
            let minEntropy = Infinity;
            const candidates = [];
            for (const [id, s] of this.cellsState) {
                if (!s.collapsed && s.entropy > 0) {
                    if (s.entropy < minEntropy) {
                        minEntropy = s.entropy;
                        candidates.length = 0;
                        candidates.push(id);
                    } else if (s.entropy === minEntropy) {
                        candidates.push(id);
                    }
                }
            }
            if (candidates.length > 0) {
                targetCellId = this.random.choice(candidates);
            }
        }

        if (targetCellId === null) {
            this.status = 'solved';
            return false;
        }

        const state = this.cellsState.get(targetCellId);
        const availableModules = Array.from(state.domain);

        if (availableModules.length === 0) {
            state.chosenModule = 'mod_void';
            this.collapseCell(targetCellId, 'mod_void');
            return true;
        }

        // Weighted random selection based on module weights
        const weights = availableModules.map(mId => {
            const m = this.modules.find(x => x.id === mId);
            return m ? m.weight : 1.0;
        });
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        let roll = this.random.range(0, totalWeight);
        let chosen = availableModules[0];

        for (let i = 0; i < availableModules.length; i++) {
            roll -= weights[i];
            if (roll <= 0) {
                chosen = availableModules[i];
                break;
            }
        }

        this.collapseCell(targetCellId, chosen);
        return true;
    }

    solveAll(maxSteps = 2000) {
        let count = 0;
        while (this.status !== 'solved' && count < maxSteps) {
            const progressed = this.step();
            if (!progressed) break;
            count++;
        }
        return this.status === 'solved';
    }

    getStats() {
        let collapsed = 0;
        for (const s of this.cellsState.values()) {
            if (s.collapsed) collapsed++;
        }
        return {
            total: this.lattice.cells.length,
            collapsed,
            remaining: this.lattice.cells.length - collapsed,
            frontierSize: this.growthFrontier.size,
            status: this.status,
            stepCount: this.stepCount
        };
    }
}
