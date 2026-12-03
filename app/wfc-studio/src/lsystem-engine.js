/**
 * lsystem-engine.js
 * 3D Turtle Grammar Engine, 3D Voxel Snapping & WFC Active-Cell Bridge
 */

export const LSYSTEM_PRESETS = {
  tree3d: {
    name: '3D Orthogonal Branching Tree',
    axiom: 'F',
    rules: {
      'F': 'F[&+F][^-F][&/F][^-/F]'
    },
    angle: 90,
    iterations: 2,
    stepLength: 1,
    description: 'Orthogonal 90° branching tree ideal for cubic lattice modular assemblies.'
  },
  hilbert3d: {
    name: '3D Hilbert Space-Filling Curve',
    axiom: 'X',
    rules: {
      'X': '^\\XF^\\XFX-F^//XFX&F+//XFX-F/X-/'
    },
    angle: 90,
    iterations: 2,
    stepLength: 1,
    description: 'Peano-Hilbert 3D continuous space-filling voxel loop.'
  },
  towerTruss: {
    name: 'Spiral Columnar Truss',
    axiom: 'F',
    rules: {
      'F': 'F[+F][-F][^F]F'
    },
    angle: 90,
    iterations: 3,
    stepLength: 1,
    description: 'Vertical ascending structural tower with cantilevered branch brackets.'
  },
  cantileverBush: {
    name: 'Asymmetric Cantilever Canopy',
    axiom: 'X',
    rules: {
      'X': 'F[+X][-X][^F]FX',
      'F': 'FF'
    },
    angle: 90,
    iterations: 2,
    stepLength: 1,
    description: 'Spreading horizontal canopy with cantilevered cubic nodes.'
  }
};

/**
 * Expand an L-System axiom string using production rules for N iterations.
 */
export function expandLSystem(axiom, rules, iterations) {
  let current = axiom;
  for (let iter = 0; iter < iterations; iter++) {
    let next = '';
    for (let i = 0; i < current.length; i++) {
      const char = current[i];
      if (rules && rules[char]) {
        next += rules[char];
      } else {
        next += char;
      }
    }
    current = next;
    // Safety cap to avoid memory exhaustion
    if (current.length > 50000) break;
  }
  return current;
}

/**
 * 3D Turtle orientation vector operations
 */
function rotateVectorAroundAxis(v, axis, rad) {
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dot = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const cross = [
    axis[1] * v[2] - axis[2] * v[1],
    axis[2] * v[0] - axis[0] * v[2],
    axis[0] * v[1] - axis[1] * v[0]
  ];
  return [
    v[0] * cos + cross[0] * sin + axis[0] * dot * (1 - cos),
    v[1] * cos + cross[1] * sin + axis[1] * dot * (1 - cos),
    v[2] * cos + cross[2] * sin + axis[2] * dot * (1 - cos)
  ];
}

/**
 * Execute 3D Turtle interpretation of an expanded string.
 * Returns { segments: [{p0, p1}], voxels: Map(key -> {x, y, z, degree, dirs}) }
 */
export function run3DTurtle(expandedStr, angleDeg = 90, stepLength = 1) {
  const rad = (angleDeg * Math.PI) / 180;

  // Turtle state: position and orthonormal frame (heading, up, right)
  let pos = [0, 0, 0];
  let heading = [0, 1, 0]; // Up along Y initially
  let up = [0, 0, 1];      // Z forward
  let right = [1, 0, 0];   // X right

  const stack = [];
  const segments = [];
  const voxelMap = new Map(); // "x,y,z" -> { x, y, z, dirs: Set, count }

  function addVoxel(pt, dir = null) {
    // Snap to grid integer multiples of stepLength
    const gx = Math.round(pt[0] / stepLength);
    const gy = Math.round(pt[1] / stepLength);
    const gz = Math.round(pt[2] / stepLength);
    const key = `${gx},${gy},${gz}`;
    if (!voxelMap.has(key)) {
      voxelMap.set(key, { x: gx, y: gy, z: gz, dirs: new Set(), degree: 0 });
    }
    const item = voxelMap.get(key);
    if (dir) {
      item.dirs.add(dir);
      item.degree = item.dirs.size;
    }
    return key;
  }

  // Record initial origin cell
  addVoxel(pos);

  for (let i = 0; i < expandedStr.length; i++) {
    const char = expandedStr[i];

    switch (char) {
      case 'F':
      case 'G': {
        const nextPos = [
          pos[0] + heading[0] * stepLength,
          pos[1] + heading[1] * stepLength,
          pos[2] + heading[2] * stepLength
        ];

        // Determine discrete step direction
        const dx = Math.round(heading[0]);
        const dy = Math.round(heading[1]);
        const dz = Math.round(heading[2]);
        const dirForward = `${dx},${dy},${dz}`;
        const dirBack = `${-dx},${-dy},${-dz}`;

        const k0 = addVoxel(pos, dirForward);
        const k1 = addVoxel(nextPos, dirBack);

        segments.push({
          p0: [...pos],
          p1: [...nextPos],
          dir: dirForward
        });

        pos = nextPos;
        break;
      }

      case 'f': {
        pos = [
          pos[0] + heading[0] * stepLength,
          pos[1] + heading[1] * stepLength,
          pos[2] + heading[2] * stepLength
        ];
        break;
      }

      case '+': { // Turn left around up axis
        heading = rotateVectorAroundAxis(heading, up, rad);
        right = rotateVectorAroundAxis(right, up, rad);
        break;
      }

      case '-': { // Turn right around up axis
        heading = rotateVectorAroundAxis(heading, up, -rad);
        right = rotateVectorAroundAxis(right, up, -rad);
        break;
      }

      case '&': { // Pitch down around right axis
        heading = rotateVectorAroundAxis(heading, right, rad);
        up = rotateVectorAroundAxis(up, right, rad);
        break;
      }

      case '^': { // Pitch up around right axis
        heading = rotateVectorAroundAxis(heading, right, -rad);
        up = rotateVectorAroundAxis(up, right, -rad);
        break;
      }

      case '\\': { // Roll left around heading axis
        up = rotateVectorAroundAxis(up, heading, rad);
        right = rotateVectorAroundAxis(right, heading, rad);
        break;
      }

      case '/': { // Roll right around heading axis
        up = rotateVectorAroundAxis(up, heading, -rad);
        right = rotateVectorAroundAxis(right, heading, -rad);
        break;
      }

      case '|': { // Turn 180 degrees
        heading = rotateVectorAroundAxis(heading, up, Math.PI);
        right = rotateVectorAroundAxis(right, up, Math.PI);
        break;
      }

      case '[': { // Push state
        stack.push({
          pos: [...pos],
          heading: [...heading],
          up: [...up],
          right: [...right]
        });
        break;
      }

      case ']': { // Pop state
        if (stack.length > 0) {
          const s = stack.pop();
          pos = s.pos;
          heading = s.heading;
          up = s.up;
          right = s.right;
        }
        break;
      }
    }
  }

  // Compute bounding box
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];

  const voxels = Array.from(voxelMap.values());
  for (const v of voxels) {
    min[0] = Math.min(min[0], v.x);
    min[1] = Math.min(min[1], v.y);
    min[2] = Math.min(min[2], v.z);
    max[0] = Math.max(max[0], v.x);
    max[1] = Math.max(max[1], v.y);
    max[2] = Math.max(max[2], v.z);
  }

  if (voxels.length === 0) {
    min = [0, 0, 0];
    max = [0, 0, 0];
  }

  return {
    segments,
    voxels,
    voxelMap,
    bounds: { min, max, size: [max[0] - min[0] + 1, max[1] - min[1] + 1, max[2] - min[2] + 1] }
  };
}

/**
 * Classify cubic cell module type from degree and direction set
 */
export function classifyVoxelModule(voxel) {
  const degree = voxel.degree || voxel.dirs?.size || 0;
  if (degree === 0) return 'mod_void';
  if (degree === 1) return 'mod_end';
  if (degree === 2) {
    // Check if opposite directions (collinear -> linear) or 90 degree turn (elbow)
    const dirs = Array.from(voxel.dirs).map(d => d.split(',').map(Number));
    const [d1, d2] = dirs;
    const dot = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
    return Math.abs(dot + 1) < 0.1 ? 'mod_linear' : 'mod_elbow';
  }
  if (degree === 3) return 'mod_tee';
  if (degree >= 4) return 'mod_cross';
  return 'mod_linear';
}

/**
 * Convert 3D L-System voxels into an Active Cell Mask & Seeds for WFC
 */
export function lsystemToWFCSpec(voxels, gridBounds = null) {
  // If gridBounds provided, offset voxels so min is within bounds
  const activeCellSet = new Set();
  const preassignedModules = new Map();

  for (const v of voxels) {
    const key = `${v.x},${v.y},${v.z}`;
    activeCellSet.add(key);
    const mod = classifyVoxelModule(v);
    preassignedModules.set(key, mod);
  }

  return {
    activeCellSet,
    preassignedModules,
    cellCount: activeCellSet.size
  };
}
