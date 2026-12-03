let rhinoPromise = null;

export function loadRhino3dm(vendorBaseUrl = new URL('../ps/vendor/', import.meta.url).href) {
  if (!rhinoPromise) {
    rhinoPromise = new Promise((resolve, reject) => {
      const init = () => {
        if (typeof window.rhino3dm !== 'function') {
          reject(new Error('Rhino 3DM library failed to initialize.'));
          return;
        }
        window.rhino3dm({
          locateFile: name => new URL(name, vendorBaseUrl).href,
        }).then(resolve, reject);
      };
      if (typeof window.rhino3dm === 'function') {
        init();
        return;
      }
      const script = document.createElement('script');
      script.src = new URL('rhino3dm.js', vendorBaseUrl).href;
      script.onload = init;
      script.onerror = () => reject(new Error('Rhino 3DM library could not load.'));
      document.head.append(script);
    });
  }
  return rhinoPromise;
}

export function rotateByQuaternion(point, quaternion) {
  const [x, y, z] = point;
  const [qx, qy, qz, qw] = quaternion || [0, 0, 0, 1];
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

export function cellPointToRhinoMm(point, cell, snapshot) {
  const [rx, ry, rz] = rotateByQuaternion(point, cell.quaternion);
  const scaleMm = snapshot.size * 1000;
  const wx = (rx + cell.x + 0.5 - snapshot.nx / 2) * scaleMm;
  const wy = (ry + cell.y + 0.5) * scaleMm;
  const wz = (rz + cell.z + 0.5 - snapshot.nz / 2) * scaleMm;
  // Convert Three.js Y-up metres to Rhino Z-up millimetres (preserves right-handedness).
  return [wx, -wz, wy];
}

const VALENCY_COLORS = {
  2: { r: 6, g: 182, b: 212, a: 255 },
  3: { r: 139, g: 92, b: 246, a: 255 },
  4: { r: 245, g: 158, b: 11, a: 255 },
};

export function buildAssembly3dm(rhino, snapshot, options = {}) {
  if (!snapshot || !Array.isArray(snapshot.cells) || !snapshot.cells.length || !Array.isArray(snapshot.modules)) {
    throw new Error('Generate and select a solved WFC outcome before exporting.');
  }
  const {
    includeLines = true,
    includeSolids = true,
    solidRecords = null,
    isRecordValid = null,
  } = options;

  const doc = new rhino.File3dm();
  const layers = new Map();
  let lineCount = 0;
  let meshCount = 0;

  function ensureLayer(name, color) {
    if (layers.has(name)) return layers.get(name);
    const layer = new rhino.Layer();
    try {
      layer.name = name;
      if (color) layer.color = color;
      const index = doc.layers().add(layer);
      layers.set(name, index);
      return index;
    } finally {
      layer.delete();
    }
  }

  try {
    doc.applicationName = 'WFC Form Finder';
    doc.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    doc.settings().modelAbsoluteTolerance = 0.01;

    const moduleMap = new Map(snapshot.modules.map(m => [m.id, m]));

    for (const cell of snapshot.cells) {
      const id = cell.module || cell.key;
      const module = moduleMap.get(id);
      if (!module) continue;

      const cellTag = `${module.name || id} (${cell.x},${cell.y},${cell.z})`;

      if (includeLines && Array.isArray(module.geometry?.lines) && module.geometry.lines.length) {
        const valency = module.valency;
        const layerName = valency ? `Centerlines_V${valency}` : 'Centerlines';
        const layerColor = VALENCY_COLORS[valency] || { r: 20, g: 125, b: 158, a: 255 };
        const layerIndex = ensureLayer(layerName, layerColor);

        const attr = new rhino.ObjectAttributes();
        try {
          attr.layerIndex = layerIndex;
          attr.name = cellTag;
          for (const line of module.geometry.lines) {
            const pA = cellPointToRhinoMm(line.a, cell, snapshot);
            const pB = cellPointToRhinoMm(line.b, cell, snapshot);
            const curve = new rhino.LineCurve(pA, pB);
            try {
              doc.objects().addCurve(curve, attr);
              lineCount++;
            } finally {
              curve.delete();
            }
          }
        } finally {
          attr.delete();
        }
      }

      if (includeSolids && solidRecords && solidRecords.has(id)) {
        const record = solidRecords.get(id);
        const valid = record?.normalized && (!isRecordValid || isRecordValid(module, record));
        if (valid) {
          const { positions, indices } = record.normalized;
          const solidLayerName = `Solids_${(module.name || id).replace(/[^\w\s-]/g, '_')}`;
          const layerIndex = ensureLayer(solidLayerName, { r: 193, g: 184, b: 165, a: 255 });

          const mesh = new rhino.Mesh();
          const attr = new rhino.ObjectAttributes();
          try {
            const vertices = mesh.vertices();
            for (let i = 0; i < positions.length; i += 3) {
              const pt = cellPointToRhinoMm(
                [positions[i], positions[i + 1], positions[i + 2]],
                cell,
                snapshot
              );
              vertices.add(pt[0], pt[1], pt[2]);
            }
            const faces = mesh.faces();
            for (let i = 0; i < indices.length; i += 3) {
              faces.addTriFace(indices[i], indices[i + 1], indices[i + 2]);
            }
            mesh.normals().computeNormals();
            attr.layerIndex = layerIndex;
            attr.name = `${cellTag} · Solid`;
            doc.objects().addMesh(mesh, attr);
            meshCount++;
          } finally {
            mesh.delete();
            attr.delete();
          }
        }
      }
    }

    if (lineCount === 0 && meshCount === 0) {
      throw new Error('No geometry found in this WFC outcome to export.');
    }

    const bytes = doc.toByteArray();
    return { bytes, lineCount, meshCount };
  } finally {
    doc.delete();
  }
}

export function buildMultiPipe3dm(rhino, items, options = {}) {
  const { includeLines = true } = options;
  const doc = new rhino.File3dm();
  const layers = new Map();
  let meshCount = 0;
  let lineCount = 0;

  function ensureLayer(name, color) {
    if (layers.has(name)) return layers.get(name);
    const layer = new rhino.Layer();
    try {
      layer.name = name;
      if (color) layer.color = color;
      const index = doc.layers().add(layer);
      layers.set(name, index);
      return index;
    } finally {
      layer.delete();
    }
  }

  // Convert Three.js Y-up metres -> Rhino Z-up millimetres
  const toRhinoMm = p => [p[0] * 1000, -p[2] * 1000, p[1] * 1000];

  try {
    doc.applicationName = 'WFC Form Finder · MultiPipe';
    doc.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
    doc.settings().modelAbsoluteTolerance = 0.01;

    for (const item of items) {
      if (item.verts?.length && item.faces?.length) {
        const layerIndex = ensureLayer(
          item.layer || 'MultiPipe_Tiles',
          item.color || { r: 34, g: 165, b: 90, a: 255 }
        );
        const mesh = new rhino.Mesh();
        const attr = new rhino.ObjectAttributes();
        try {
          const vertices = mesh.vertices();
          for (const v of item.verts) {
            const p = toRhinoMm(v);
            vertices.add(p[0], p[1], p[2]);
          }
          const faces = mesh.faces();
          for (const f of item.faces) {
            if (f.length === 4) {
              faces.addQuadFace(f[0], f[1], f[2], f[3]);
            } else if (f.length === 3) {
              faces.addTriFace(f[0], f[1], f[2]);
            } else if (f.length > 4) {
              for (let i = 1; i + 1 < f.length; i++) {
                faces.addTriFace(f[0], f[i], f[i + 1]);
              }
            }
          }
          mesh.normals().computeNormals();
          attr.layerIndex = layerIndex;
          attr.name = item.name || 'MultiPipe Tile';
          doc.objects().addMesh(mesh, attr);
          meshCount++;
        } finally {
          mesh.delete();
          attr.delete();
        }
      }

      if (includeLines && item.lines?.length) {
        const lineLayer = ensureLayer(
          item.lineLayer || 'Centerlines',
          { r: 20, g: 125, b: 158, a: 255 }
        );
        const attr = new rhino.ObjectAttributes();
        try {
          attr.layerIndex = lineLayer;
          attr.name = `${item.name || 'Tile'} · Centerline`;
          for (const line of item.lines) {
            const curve = new rhino.LineCurve(toRhinoMm(line.a), toRhinoMm(line.b));
            try {
              doc.objects().addCurve(curve, attr);
              lineCount++;
            } finally {
              curve.delete();
            }
          }
        } finally {
          attr.delete();
        }
      }
    }

    if (meshCount === 0 && lineCount === 0) {
      throw new Error('No tile geometry available to export.');
    }
    return { bytes: doc.toByteArray(), meshCount, lineCount };
  } finally {
    doc.delete();
  }
}

export function trigger3dmDownload(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.3dm') ? filename : `${filename}.3dm`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
