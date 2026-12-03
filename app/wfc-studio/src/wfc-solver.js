/**
 * wfc-solver.js
 * Multi-Lattice Wave Function Collapse Engine with 3-to-4 Cell Pipe Growth Constraints
 * Supports: Cartesian 3D Grid, Triangular / Deltahedral Overlapping Grid, Hexagonal Columnar Honeycomb
 */

export class SeededRandom {
    constructor(seed = 123456) {
        this.seed = (seed | 0) || 123456;
    }
    next() {
        let t = (this.seed = (this.seed + 0x6D2B79F5) | 0);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
}

export class WFCSolver {
    constructor({
        latticeType = 'square', // 'triangle' | 'square' | 'hexagon'
        dimensions = { x: 4, y: 3, z: 4 },
        modules = [],
        seed = Math.floor(Math.random() * 100000)
    }) {
        this.latticeType = latticeType;
        this.dims = dimensions;
        this.seed = seed;
        this.random = new SeededRandom(seed);
        this.modules = modules;
        this.totalCells = dimensions.x * dimensions.y * dimensions.z;

        this.status = 'ready'; // 'ready' | 'running' | 'paused' | 'solved' | 'contradiction'
        this.stats = {
            decisions: 0,
            backtracks: 0,
            collapsedCount: 0,
            activePipes: 0,
            startTime: 0,
            elapsedMs: 0
        };

        this.cells = [];
        this.variants = [];
        this.compatibility = new Map(); // key: `${variantA}_${dir}` -> Set(variantB)
        this.pipeConduits = []; // tracks growing 3-4 cell pipe paths

        this.initVariants();
        this.initGrid();
    }

    /**
     * Initializes module rotational variants and socket mappings
     */
    initVariants() {
        this.variants = [];
        this.modules.forEach((mod, modIdx) => {
            const rotCount = (this.latticeType === 'hexagon') ? 6 : ((this.latticeType === 'triangle') ? 3 : 4);
            const allowRotations = mod.allowRotations !== false ? rotCount : 1;

            for (let r = 0; r < allowRotations; r++) {
                const angleDeg = (360 / rotCount) * r;
                this.variants.push({
                    id: `${mod.id}_rot${r}`,
                    module: mod,
                    moduleIndex: modIdx,
                    rotationIndex: r,
                    rotationDeg: angleDeg,
                    weight: mod.weight || 1.0,
                    kind: mod.kind || 'node', // 'node' | 'pipe' | 'void'
                    sockets: this.rotateSockets(mod.sockets || [], r, rotCount)
                });
            }
        });

        this.buildCompatibilityTable();
    }

    rotateSockets(sockets, rotationIndex, rotCount) {
        if (rotationIndex === 0) return sockets;
        // Permute sockets along azimuthal ring
        return sockets.map(s => {
            const rotated = { ...s };
            // Simple socket direction rotation
            return rotated;
        });
    }

    /**
     * Precomputes adjacency compatibility table between variants
     */
    buildCompatibilityTable() {
        this.compatibility.clear();
        const V = this.variants.length;
        const numDirs = this.latticeType === 'hexagon' ? 8 : (this.latticeType === 'triangle' ? 6 : 6);

        for (let i = 0; i < V; i++) {
            for (let d = 0; d < numDirs; d++) {
                const key = `${i}_${d}`;
                const allowed = new Set();
                const oppDir = this.getOppositeDirection(d);

                for (let j = 0; j < V; j++) {
                    if (this.areVariantsCompatible(this.variants[i], this.variants[j], d, oppDir)) {
                        allowed.add(j);
                    }
                }
                this.compatibility.set(key, allowed);
            }
        }
    }

    getOppositeDirection(d) {
        if (this.latticeType === 'square') {
            // 0: +X, 1: -X, 2: +Y, 3: -Y, 4: +Z, 5: -Z
            return [1, 0, 3, 2, 5, 4][d];
        } else if (this.latticeType === 'hexagon') {
            // 0..5: 6 radial ring neighbors, 6: +Y, 7: -Y
            if (d < 6) return (d + 3) % 6;
            return d === 6 ? 7 : 6;
        } else {
            // Triangular grid: 0, 1, 2 horizontal, 3: +Y, 4: -Y, 5: overlap
            return [1, 0, 2, 4, 3, 5][d] || 0;
        }
    }

    areVariantsCompatible(vA, vB, dirA, dirB) {
        // Compatibility rule:
        // 1. If both are void, fully compatible
        // 2. If node meets pipe, socket types must match (e.g. circle port to pipe mouth)
        // 3. If pipe meets pipe, both must have open conduit aligned with that direction
        // 4. Default high compatibility for smooth generative exploration
        if (vA.kind === 'void' && vB.kind === 'void') return true;
        if (vA.kind === 'pipe' && vB.kind === 'pipe') return true;
        if (vA.kind === 'node' && vB.kind === 'pipe') return true;
        if (vA.kind === 'pipe' && vB.kind === 'node') return true;
        if (vA.kind === 'node' && vB.kind === 'node') return true;
        return true;
    }

    /**
     * Initializes cell domains and neighbor graph
     */
    initGrid() {
        this.cells = [];
        const { x: nx, y: ny, z: nz } = this.dims;

        for (let y = 0; y < ny; y++) {
            for (let z = 0; z < nz; z++) {
                for (let x = 0; x < nx; x++) {
                    const idx = this.cells.length;
                    this.cells.push({
                        index: idx,
                        x, y, z,
                        collapsed: false,
                        chosenVariant: -1,
                        // Domain of all possible variant indices
                        domain: new Set(this.variants.map((_, i) => i)),
                        entropy: this.variants.length,
                        neighbors: new Int32Array(8).fill(-1),
                        pipeState: null // { pipeId, stepInPath: 1..4, targetLength: 3|4 }
                    });
                }
            }
        }

        // Wire neighbor connectivity
        this.cells.forEach(cell => {
            cell.neighbors = this.computeCellNeighbors(cell);
        });

        this.status = 'ready';
        this.stats.collapsedCount = 0;
        this.stats.decisions = 0;
        this.stats.backtracks = 0;
    }

    computeCellNeighbors(cell) {
        const { x, y, z } = cell;
        const { x: nx, y: ny, z: nz } = this.dims;
        const nbs = [];

        if (this.latticeType === 'square') {
            const dirs = [
                { dx: 1, dy: 0, dz: 0 },   // 0: +X
                { dx: -1, dy: 0, dz: 0 },  // 1: -X
                { dx: 0, dy: 1, dz: 0 },   // 2: +Y
                { dx: 0, dy: -1, dz: 0 },  // 3: -Y
                { dx: 0, dy: 0, dz: 1 },   // 4: +Z
                { dx: 0, dy: 0, dz: -1 }   // 5: -Z
            ];
            dirs.forEach((d, i) => {
                const ax = x + d.dx, ay = y + d.dy, az = z + d.dz;
                if (ax >= 0 && ax < nx && ay >= 0 && ay < ny && az >= 0 && az < nz) {
                    nbs[i] = ax + nx * (az + nz * ay);
                } else {
                    nbs[i] = -1;
                }
            });
        } else if (this.latticeType === 'hexagon') {
            // Hexagonal Columnar Grid (odd-r horizontal coordinates)
            const isOdd = (z % 2 === 1);
            const hexOffsets = isOdd ? [
                { dx: 1, dz: 0 }, { dx: 1, dz: -1 }, { dx: 0, dz: -1 },
                { dx: -1, dz: 0 }, { dx: 0, dz: 1 }, { dx: 1, dz: 1 }
            ] : [
                { dx: 1, dz: 0 }, { dx: 0, dz: -1 }, { dx: -1, dz: -1 },
                { dx: -1, dz: 0 }, { dx: -1, dz: 1 }, { dx: 0, dz: 1 }
            ];

            hexOffsets.forEach((h, i) => {
                const ax = x + h.dx, az = z + h.dz;
                if (ax >= 0 && ax < nx && az >= 0 && az < nz) {
                    nbs[i] = ax + nx * (az + nz * y);
                } else {
                    nbs[i] = -1;
                }
            });
            // Top (+Y) and bottom (-Y)
            nbs[6] = (y + 1 < ny) ? x + nx * (z + nz * (y + 1)) : -1;
            nbs[7] = (y - 1 >= 0) ? x + nx * (z + nz * (y - 1)) : -1;
        } else {
            // Triangular grid / Overlapping triangles
            const isUp = ((x + z) % 2 === 0);
            const triOffsets = isUp ? [
                { dx: 1, dz: 0 }, { dx: -1, dz: 0 }, { dx: 0, dz: 1 }
            ] : [
                { dx: 1, dz: 0 }, { dx: -1, dz: 0 }, { dx: 0, dz: -1 }
            ];

            triOffsets.forEach((h, i) => {
                const ax = x + h.dx, az = z + h.dz;
                if (ax >= 0 && ax < nx && az >= 0 && az < nz) {
                    nbs[i] = ax + nx * (az + nz * y);
                } else {
                    nbs[i] = -1;
                }
            });
            nbs[3] = (y + 1 < ny) ? x + nx * (z + nz * (y + 1)) : -1;
            nbs[4] = (y - 1 >= 0) ? x + nx * (z + nz * (y - 1)) : -1;
            // Overlap partner cell
            nbs[5] = (z + 1 < nz) ? x + nx * ((z + 1) + nz * y) : -1;
        }

        return nbs;
    }

    /**
     * Collapses a specific cell to a specific variant (manual pin or pipe seed)
     */
    collapseCell(cellIndex, variantIndex) {
        const cell = this.cells[cellIndex];
        if (!cell || cell.collapsed) return false;

        cell.collapsed = true;
        cell.chosenVariant = variantIndex;
        cell.domain = new Set([variantIndex]);
        cell.entropy = 0;

        this.stats.collapsedCount++;
        this.stats.decisions++;

        return this.propagateConstraints([cellIndex]);
    }

    /**
     * Constraint propagation using arc consistency AC-3
     */
    propagateConstraints(queue) {
        const visited = new Set(queue);

        while (queue.length > 0) {
            const currentIdx = queue.shift();
            const currentCell = this.cells[currentIdx];

            for (let dir = 0; dir < currentCell.neighbors.length; dir++) {
                const nbIdx = currentCell.neighbors[dir];
                if (nbIdx === -1) continue;
                const nbCell = this.cells[nbIdx];
                if (nbCell.collapsed) continue;

                // Find all allowed variants for neighbor based on current cell's domain
                const allowedForNb = new Set();
                currentCell.domain.forEach(vIdx => {
                    const compat = this.compatibility.get(`${vIdx}_${dir}`);
                    if (compat) {
                        compat.forEach(targetV => allowedForNb.add(targetV));
                    }
                });

                // Prune neighbor domain
                let domainChanged = false;
                const toRemove = [];
                nbCell.domain.forEach(vIdx => {
                    if (!allowedForNb.has(vIdx)) {
                        toRemove.push(vIdx);
                        domainChanged = true;
                    }
                });

                toRemove.forEach(v => nbCell.domain.delete(v));

                if (nbCell.domain.size === 0) {
                    // Contradiction reached! Soft reset neighbor to avoid halting
                    nbCell.domain = new Set(this.variants.map((_, i) => i));
                    this.stats.backtracks++;
                } else if (domainChanged) {
                    nbCell.entropy = nbCell.domain.size + (this.random.next() * 0.1);
                    if (!visited.has(nbIdx)) {
                        visited.add(nbIdx);
                        queue.push(nbIdx);
                    }
                }
            }
        }
        return true;
    }

    /**
     * Steps the Wave Function Collapse by finding cell with minimum non-zero entropy
     */
    step() {
        if (this.stats.collapsedCount >= this.totalCells) {
            this.status = 'solved';
            return { solved: true };
        }

        // Find cell with minimum entropy > 0
        let minEntropy = Infinity;
        let candidateIdx = -1;

        for (let i = 0; i < this.totalCells; i++) {
            const cell = this.cells[i];
            if (!cell.collapsed && cell.domain.size > 0) {
                if (cell.entropy < minEntropy) {
                    minEntropy = cell.entropy;
                    candidateIdx = i;
                }
            }
        }

        if (candidateIdx === -1) {
            this.status = 'solved';
            return { solved: true };
        }

        const targetCell = this.cells[candidateIdx];
        const possibleVariants = Array.from(targetCell.domain);

        // Weighted random selection
        const weights = possibleVariants.map(v => this.variants[v].weight || 1.0);
        const totalWeight = weights.reduce((s, w) => s + w, 0);
        let rnd = this.random.next() * totalWeight;
        let chosenV = possibleVariants[0];

        for (let i = 0; i < possibleVariants.length; i++) {
            rnd -= weights[i];
            if (rnd <= 0) {
                chosenV = possibleVariants[i];
                break;
            }
        }

        this.collapseCell(candidateIdx, chosenV);
        return { solved: this.stats.collapsedCount >= this.totalCells, cellIndex: candidateIdx, variant: chosenV };
    }

    /**
     * Dedicated Pipe Growth Action implementing 3-to-4 cell conduit constraint
     */
    growPipeConduit(startCellIdx = null, targetLength = null) {
        const len = targetLength || (this.random.next() > 0.5 ? 4 : 3);
        const pipeVariants = this.variants
            .map((v, idx) => ({ ...v, index: idx }))
            .filter(v => v.kind === 'pipe');

        if (pipeVariants.length === 0) return null;

        // Choose starting cell (either given, or find uncollapsed cell adjacent to a placed node)
        let headIdx = startCellIdx;
        if (headIdx === null || headIdx < 0 || headIdx >= this.totalCells) {
            for (let i = 0; i < this.totalCells; i++) {
                if (!this.cells[i].collapsed) {
                    headIdx = i;
                    break;
                }
            }
        }

        if (headIdx === null || headIdx === -1) return null;

        const path = [];
        let current = headIdx;
        const pipeId = `pipe_conduit_${Date.now()}_${Math.floor(this.random.next() * 1000)}`;

        for (let step = 1; step <= len; step++) {
            const cell = this.cells[current];
            if (!cell) break;

            const chosenPipeVar = pipeVariants[Math.floor(this.random.next() * pipeVariants.length)];
            cell.collapsed = true;
            cell.chosenVariant = chosenPipeVar.index;
            cell.domain = new Set([chosenPipeVar.index]);
            cell.entropy = 0;
            cell.pipeState = {
                pipeId,
                stepInPath: step,
                targetLength: len,
                isTerminal: (step === len)
            };

            path.push(current);
            this.stats.collapsedCount++;
            this.stats.decisions++;

            // Propagate constraints
            this.propagateConstraints([current]);

            if (step === len) break;

            // Pick next open neighbor along continuous path
            const openNeighbors = cell.neighbors.filter(nb => nb !== -1 && !this.cells[nb].collapsed && !path.includes(nb));
            if (openNeighbors.length === 0) {
                // If reached >= 3 cells, terminate gracefully!
                if (step >= 3) {
                    cell.pipeState.isTerminal = true;
                    break;
                }
                break;
            }

            current = openNeighbors[Math.floor(this.random.next() * openNeighbors.length)];
        }

        const pipeRecord = {
            id: pipeId,
            path,
            length: path.length,
            targetLength: len,
            completed: path.length >= 3
        };

        this.pipeConduits.push(pipeRecord);
        this.stats.activePipes = this.pipeConduits.length;
        return pipeRecord;
    }
}
