/**
 * Discrete Funicular Wave Function Collapse (WFC) Solver
 * Specialized for Costa/Scherk funicular minimal surface quad tiles:
 * - 4 Quadrants: NW Purple, SW Blue, NE Orange, SE Green
 * - Horizontal Floor Quad Slabs
 * - Vertical Shear Fins
 * - Void / Open Air
 */

export const FUNICULAR_MODULES = [
  {
    id: 'quarter_nw',
    name: 'Quarter NW (Purple)',
    type: 'quarter',
    turn: 2,
    quadrantId: 2,
    color: '#cba1db',
    // [+X, -X, +Y, -Y, +Z, -Z]
    sockets: ['THROAT_N', 'FLANGE', 'STORY_UP', 'STORY_DN', 'THROAT_W', 'FLANGE'],
    defaultWeight: 50
  },
  {
    id: 'quarter_ne',
    name: 'Quarter NE (Orange)',
    type: 'quarter',
    turn: 3,
    quadrantId: 3,
    color: '#e1a876',
    sockets: ['FLANGE', 'THROAT_N', 'STORY_UP', 'STORY_DN', 'THROAT_E', 'FLANGE'],
    defaultWeight: 50
  },
  {
    id: 'quarter_sw',
    name: 'Quarter SW (Blue)',
    type: 'quarter',
    turn: 1,
    quadrantId: 1,
    color: '#71b9ba',
    sockets: ['THROAT_S', 'FLANGE', 'STORY_UP', 'STORY_DN', 'FLANGE', 'THROAT_W'],
    defaultWeight: 50
  },
  {
    id: 'quarter_se',
    name: 'Quarter SE (Green)',
    type: 'quarter',
    turn: 0,
    quadrantId: 0,
    color: '#a8c873',
    sockets: ['FLANGE', 'THROAT_S', 'STORY_UP', 'STORY_DN', 'FLANGE', 'THROAT_E'],
    defaultWeight: 50
  },
  {
    id: 'horizontal',
    name: 'Horizontal Slab',
    type: 'horizontal',
    turn: 0,
    quadrantId: -1,
    color: '#8ba89f',
    sockets: ['FLANGE', 'FLANGE', 'STORY_UP', 'STORY_DN', 'FLANGE', 'FLANGE'],
    defaultWeight: 50
  },
  {
    id: 'vertical_x',
    name: 'Vertical Fin (X)',
    type: 'vertical',
    turn: 0,
    quadrantId: -1,
    color: '#7f938d',
    sockets: ['WALL_X', 'WALL_X', 'STORY_UP', 'STORY_DN', 'FLANGE', 'FLANGE'],
    defaultWeight: 20
  },
  {
    id: 'vertical_z',
    name: 'Vertical Fin (Z)',
    type: 'vertical',
    turn: 1,
    quadrantId: -1,
    color: '#7f938d',
    sockets: ['FLANGE', 'FLANGE', 'STORY_UP', 'STORY_DN', 'WALL_Z', 'WALL_Z'],
    defaultWeight: 20
  },
  {
    id: 'void',
    name: 'Null (Void)',
    type: 'null',
    turn: 0,
    quadrantId: -1,
    color: '#f0f3ed',
    sockets: ['VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID'],
    defaultWeight: 35
  }
];

// Directions: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
export const DIRS = [
  { dx: 1, dy: 0, dz: 0, opp: 1, name: '+X' },
  { dx: -1, dy: 0, dz: 0, opp: 0, name: '-X' },
  { dx: 0, dy: 1, dz: 0, opp: 3, name: '+Y' },
  { dx: 0, dy: -1, dz: 0, opp: 2, name: '-Y' },
  { dx: 0, dy: 0, dz: 1, opp: 5, name: '+Z' },
  { dx: 0, dy: 0, dz: -1, opp: 4, name: '-Z' }
];

/**
 * Check socket compatibility between socketA (dir) and socketB (oppDir).
 */
export function socketsCompatible(sockA, sockB, dirIndex, options = { allowCantilever: true }) {
  if (sockA === sockB) {
    return true;
  }
  // Throat seams can ONLY match their exact throat counterpart!
  if (sockA.startsWith('THROAT_') || sockB.startsWith('THROAT_')) {
    return false;
  }
  // Story stacking
  if ((sockA === 'STORY_UP' && sockB === 'STORY_DN') || (sockA === 'STORY_DN' && sockB === 'STORY_UP')) {
    return true;
  }
  // Floor plate can connect to story ceiling or floor
  if (dirIndex === 2 || dirIndex === 3) {
    if ((sockA === 'STORY_UP' || sockA === 'STORY_DN') && (sockB === 'VOID' || sockB === 'STORY_UP' || sockB === 'STORY_DN')) {
      return true;
    }
  }
  // Cantilever boundary: horizontal slabs / outer flanges can terminate in open air (VOID)
  if (options.allowCantilever !== false) {
    if ((sockA === 'FLANGE' && sockB === 'VOID') || (sockA === 'VOID' && sockB === 'FLANGE')) {
      return true;
    }
    if ((sockA.startsWith('WALL_') && sockB === 'VOID') || (sockA === 'VOID' && sockB.startsWith('WALL_'))) {
      return true;
    }
  }
  // Wall connecting to flange
  if ((sockA.startsWith('WALL_') && sockB === 'FLANGE') || (sockA === 'FLANGE' && sockB.startsWith('WALL_'))) {
    return true;
  }

  return false;
}

/**
 * Build compatibility table [dir][moduleA] -> Set of allowed moduleB indices.
 */
export function buildCompatibilityTable(modules = FUNICULAR_MODULES, options = { allowCantilever: true }) {
  const table = [];
  for (let d = 0; d < 6; d++) {
    const opp = DIRS[d].opp;
    const perMod = [];
    for (let i = 0; i < modules.length; i++) {
      const allowed = [];
      const sockA = modules[i].sockets[d];
      for (let j = 0; j < modules.length; j++) {
        const sockB = modules[j].sockets[opp];
        if (socketsCompatible(sockA, sockB, d, options)) {
          allowed.push(j);
        }
      }
      perMod.push(allowed);
    }
    table.push(perMod);
  }
  return table;
}

/**
 * Seeded PRNG (Mulberry32) for reproducible WFC collapses
 */
export class SeededPRNG {
  constructor(seed = 42) {
    this.seed = seed | 0;
  }
  next() {
    let t = (this.seed += 0x6d2b79f5) | 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/**
 * Funicular Wave Function Collapse Solver
 */
export class FunicularWFCSolver {
  constructor({
    nx = 6,
    ny = 1,
    nz = 6,
    seed = 42,
    modules = FUNICULAR_MODULES,
    weights = null,
    allowCantilever = true,
    boundary = 'open'
  } = {}) {
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this.total = nx * ny * nz;
    this.seed = seed;
    this.prng = new SeededPRNG(seed);
    this.modules = modules.map(m => ({ ...m }));
    this.allowCantilever = allowCantilever;
    this.boundary = boundary;

    // Apply custom weights
    if (weights) {
      this.modules.forEach(m => {
        if (weights[m.id] !== undefined) {
          m.weight = weights[m.id];
        } else {
          m.weight = m.defaultWeight ?? 50;
        }
      });
    } else {
      this.modules.forEach(m => {
        m.weight = m.defaultWeight ?? 50;
      });
    }

    this.numModules = this.modules.length;
    this.compat = buildCompatibilityTable(this.modules, { allowCantilever });

    // Cell state:
    // domain[cellIndex * numModules + modIndex] is boolean (1=possible, 0=removed)
    this.domain = new Uint8Array(this.total * this.numModules).fill(1);
    this.remaining = new Int16Array(this.total).fill(this.numModules);
    this.chosen = new Int16Array(this.total).fill(-1);

    // Neighbors lookup: [cellIndex * 6 + dir] = neighbor cellIndex or -1
    this.neighbors = new Int32Array(this.total * 6).fill(-1);
    this.initNeighbors();

    // History stack for undo / backtracking
    this.history = [];
    this.decisions = 0;
    this.backtracks = 0;
    this.status = 'ready'; // 'ready', 'solving', 'collapsed', 'contradiction'
    this.propagationQueue = [];
  }

  cellCoord(index) {
    const x = index % this.nx;
    const y = Math.floor(index / (this.nx * this.nz));
    const z = Math.floor(index / this.nx) % this.nz;
    return { x, y, z };
  }

  cellIndex(x, y, z) {
    if (x < 0 || x >= this.nx || y < 0 || y >= this.ny || z < 0 || z >= this.nz) {
      return -1;
    }
    return x + this.nx * (z + this.nz * y);
  }

  initNeighbors() {
    for (let i = 0; i < this.total; i++) {
      const { x, y, z } = this.cellCoord(i);
      for (let d = 0; d < 6; d++) {
        const dir = DIRS[d];
        let nx = x + dir.dx;
        let ny = y + dir.dy;
        let nz = z + dir.dz;

        if (this.boundary === 'wrap') {
          nx = (nx + this.nx) % this.nx;
          nz = (nz + this.nz) % this.nz;
        }

        if (nx >= 0 && nx < this.nx && ny >= 0 && ny < this.ny && nz >= 0 && nz < this.nz) {
          this.neighbors[i * 6 + d] = this.cellIndex(nx, ny, nz);
        } else {
          this.neighbors[i * 6 + d] = -1;
        }
      }
    }
  }

  isPossible(cell, mod) {
    return this.domain[cell * this.numModules + mod] === 1;
  }

  removePossibility(cell, mod) {
    const idx = cell * this.numModules + mod;
    if (this.domain[idx] === 1) {
      this.domain[idx] = 0;
      this.remaining[cell]--;
      return true;
    }
    return false;
  }

  /**
   * Propagate constraints across the grid.
   * Returns false if any cell becomes empty (contradiction).
   */
  propagate() {
    while (this.propagationQueue.length > 0) {
      const cell = this.propagationQueue.pop();
      if (this.remaining[cell] === 0) {
        return false; // Contradiction!
      }

      for (let d = 0; d < 6; d++) {
        const neighbor = this.neighbors[cell * 6 + d];
        if (neighbor === -1) continue;

        let neighborChanged = false;
        for (let modB = 0; modB < this.numModules; modB++) {
          if (!this.isPossible(neighbor, modB)) continue;

          // Check if modB is supported by at least one possible modA in cell
          const oppDir = DIRS[d].opp;
          const allowedA = this.compat[oppDir][modB];
          let supported = false;
          for (let k = 0; k < allowedA.length; k++) {
            if (this.isPossible(cell, allowedA[k])) {
              supported = true;
              break;
            }
          }

          if (!supported) {
            this.removePossibility(neighbor, modB);
            neighborChanged = true;
            if (this.remaining[neighbor] === 0) {
              return false; // Contradiction!
            }
          }
        }

        if (neighborChanged) {
          this.propagationQueue.push(neighbor);
        }
      }
    }
    return true;
  }

  /**
   * Pin a specific cell to a single module
   */
  pinCell(x, y, z, moduleId) {
    const idx = this.cellIndex(x, y, z);
    if (idx < 0) return false;
    const modIdx = this.modules.findIndex(m => m.id === moduleId);
    if (modIdx < 0) return false;

    // Remove all others
    for (let m = 0; m < this.numModules; m++) {
      if (m !== modIdx && this.isPossible(idx, m)) {
        this.removePossibility(idx, m);
      }
    }
    this.chosen[idx] = modIdx;
    this.propagationQueue.push(idx);
    return this.propagate();
  }

  /**
   * Pin a complete 4-quadrant funicular column with throat meeting at (cx, cz)
   * cx, cz are cell coordinates of the NW quadrant [cx, cz].
   * The column spans [cx, cz] (NW), [cx+1, cz] (NE), [cx, cz+1] (SW), [cx+1, cz+1] (SE).
   */
  pinColumn(cx, cy = 0, cz) {
    if (cx + 1 >= this.nx || cz + 1 >= this.nz) return false;
    const okNW = this.pinCell(cx, cy, cz, 'quarter_nw');
    const okNE = this.pinCell(cx + 1, cy, cz, 'quarter_ne');
    const okSW = this.pinCell(cx, cy, cz + 1, 'quarter_sw');
    const okSE = this.pinCell(cx + 1, cy, cz + 1, 'quarter_se');
    return okNW && okNE && okSW && okSE;
  }

  /**
   * Calculate Shannon entropy of an uncollapsed cell.
   * Lower entropy = more constrained = pick first.
   */
  calcEntropy(cell) {
    let sumWeight = 0;
    let sumWeightLog = 0;
    for (let m = 0; m < this.numModules; m++) {
      if (this.isPossible(cell, m)) {
        const w = Math.max(0.001, this.modules[m].weight);
        sumWeight += w;
        sumWeightLog += w * Math.log(w);
      }
    }
    if (sumWeight === 0) return 0;
    const entropy = Math.log(sumWeight) - sumWeightLog / sumWeight;
    // Add tiny jitter to break ties deterministically
    return entropy - 0.0001 * this.prng.next();
  }

  /**
   * Select cell with lowest entropy > 0.
   * Returns -1 if all cells collapsed.
   */
  selectNextCell() {
    let minEntropy = Infinity;
    let bestCell = -1;

    for (let i = 0; i < this.total; i++) {
      const rem = this.remaining[i];
      if (rem > 1) {
        const ent = this.calcEntropy(i);
        if (ent < minEntropy) {
          minEntropy = ent;
          bestCell = i;
        }
      }
    }
    return bestCell;
  }

  /**
   * Pick a module to collapse to in the given cell, weighted by module.weight.
   */
  pickModule(cell) {
    let totalWeight = 0;
    const candidates = [];
    for (let m = 0; m < this.numModules; m++) {
      if (this.isPossible(cell, m)) {
        const w = Math.max(0.001, this.modules[m].weight);
        candidates.push({ mod: m, weight: w });
        totalWeight += w;
      }
    }

    if (candidates.length === 0) return -1;

    let r = this.prng.next() * totalWeight;
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) return c.mod;
    }
    return candidates[candidates.length - 1].mod;
  }

  /**
   * Perform a single step of WFC collapse:
   * 1. Pick lowest entropy cell
   * 2. Choose module weighted by probability
   * 3. Collapse & propagate
   */
  step() {
    if (this.status === 'contradiction' || this.status === 'collapsed') {
      return { done: true, status: this.status };
    }

    const cell = this.selectNextCell();
    if (cell === -1) {
      // Check if all cells collapsed cleanly
      for (let i = 0; i < this.total; i++) {
        if (this.remaining[i] === 1 && this.chosen[i] === -1) {
          for (let m = 0; m < this.numModules; m++) {
            if (this.isPossible(i, m)) {
              this.chosen[i] = m;
              break;
            }
          }
        }
      }
      this.status = 'collapsed';
      return { done: true, status: 'collapsed' };
    }

    // Save snapshot for backtracking
    const snapshot = {
      cell,
      domain: new Uint8Array(this.domain),
      remaining: new Int16Array(this.remaining),
      chosen: new Int16Array(this.chosen),
      decisions: this.decisions
    };
    this.history.push(snapshot);
    if (this.history.length > 300) {
      this.history.shift(); // Keep memory bounded
    }

    const mod = this.pickModule(cell);
    if (mod === -1) {
      this.status = 'contradiction';
      return { done: false, status: 'contradiction', cell };
    }

    this.decisions++;
    // Collapse cell to mod
    for (let m = 0; m < this.numModules; m++) {
      if (m !== mod && this.isPossible(cell, m)) {
        this.removePossibility(cell, m);
      }
    }
    this.chosen[cell] = mod;
    this.propagationQueue.push(cell);

    const success = this.propagate();
    if (!success) {
      // Try backtrack
      this.backtracks++;
      if (this.history.length > 0) {
        const prev = this.history.pop();
        this.domain.set(prev.domain);
        this.remaining.set(prev.remaining);
        this.chosen.set(prev.chosen);
        // Exclude the failed choice
        this.removePossibility(prev.cell, mod);
        this.propagationQueue.push(prev.cell);
        this.propagate();
        return { done: false, status: 'backtrack', cell: prev.cell };
      } else {
        this.status = 'contradiction';
        return { done: true, status: 'contradiction', cell };
      }
    }

    return { done: false, status: 'solving', cell, mod };
  }

  /**
   * Run full WFC collapse until complete or contradiction
   */
  solve(maxSteps = 5000) {
    let steps = 0;
    while (steps < maxSteps) {
      const res = this.step();
      steps++;
      if (res.done) break;
    }
    return {
      status: this.status,
      steps,
      decisions: this.decisions,
      backtracks: this.backtracks,
      resolved: this.chosen.filter(c => c >= 0).length,
      total: this.total
    };
  }

  /**
   * Convert collapsed WFC grid into tile descriptors compatible with weldQuadAssembly:
   * [{ type: 'quarter'|'horizontal'|'vertical'|'null', gx, gy, gz, turn, quadrantId }]
   */
  getAssemblyTiles() {
    const tiles = [];
    for (let i = 0; i < this.total; i++) {
      let modIdx = this.chosen[i];
      if (modIdx < 0) {
        // Fallback: pick the first possible module or void
        for (let m = 0; m < this.numModules; m++) {
          if (this.isPossible(i, m)) {
            modIdx = m;
            break;
          }
        }
      }
      if (modIdx < 0) modIdx = this.modules.findIndex(m => m.type === 'null');

      const mod = this.modules[modIdx] || this.modules[this.modules.length - 1];
      const { x, y, z } = this.cellCoord(i);

      tiles.push({
        type: mod.type,
        gx: x,
        gy: y,
        gz: z,
        turn: mod.turn || 0,
        quadrantId: mod.quadrantId !== undefined ? mod.quadrantId : (mod.turn || 0),
        color: mod.color,
        name: mod.name,
        moduleId: mod.id
      });
    }
    return tiles;
  }
}
