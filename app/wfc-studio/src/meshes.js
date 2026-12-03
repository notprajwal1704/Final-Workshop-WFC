import * as THREE from 'three';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {PALETTE} from './cells.js';

function box(x,y,z,px=0,py=0,pz=0){return new THREE.BoxGeometry(x,y,z).translate(px,py,pz);}

function quadMesh(p0, p1, p2, p3, t=0.04){
  // Creates a thick quadrilateral plate between 4 3D points [x,y,z]
  const v0 = new THREE.Vector3(...p0), v1 = new THREE.Vector3(...p1);
  const v2 = new THREE.Vector3(...p2), v3 = new THREE.Vector3(...p3);
  const e1 = new THREE.Vector3().subVectors(v1, v0);
  const e2 = new THREE.Vector3().subVectors(v3, v0);
  const normal = new THREE.Vector3().crossVectors(e1, e2).normalize();
  if (normal.lengthSq() < 1e-4) {
    const alt = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(v2, v1), new THREE.Vector3().subVectors(v0, v1)).normalize();
    normal.copy(alt);
  }
  const offset = normal.clone().multiplyScalar(t * 0.5);

  const a0 = v0.clone().add(offset), a1 = v1.clone().add(offset), a2 = v2.clone().add(offset), a3 = v3.clone().add(offset);
  const b0 = v0.clone().sub(offset), b1 = v1.clone().sub(offset), b2 = v2.clone().sub(offset), b3 = v3.clone().sub(offset);

  const verts = [
    // Top face
    a0.x, a0.y, a0.z,  a1.x, a1.y, a1.z,  a2.x, a2.y, a2.z,
    a0.x, a0.y, a0.z,  a2.x, a2.y, a2.z,  a3.x, a3.y, a3.z,
    // Bottom face
    b0.x, b0.y, b0.z,  b2.x, b2.y, b2.z,  b1.x, b1.y, b1.z,
    b0.x, b0.y, b0.z,  b3.x, b3.y, b3.z,  b2.x, b2.y, b2.z,
    // Side 0-1
    a0.x, a0.y, a0.z,  b0.x, b0.y, b0.z,  b1.x, b1.y, b1.z,
    a0.x, a0.y, a0.z,  b1.x, b1.y, b1.z,  a1.x, a1.y, a1.z,
    // Side 1-2
    a1.x, a1.y, a1.z,  b1.x, b1.y, b1.z,  b2.x, b2.y, b2.z,
    a1.x, a1.y, a1.z,  b2.x, b2.y, b2.z,  a2.x, a2.y, a2.z,
    // Side 2-3
    a2.x, a2.y, a2.z,  b2.x, b2.y, b2.z,  b3.x, b3.y, b3.z,
    a2.x, a2.y, a2.z,  b3.x, b3.y, b3.z,  a3.x, a3.y, a3.z,
    // Side 3-0
    a3.x, a3.y, a3.z,  b3.x, b3.y, b3.z,  b0.x, b0.y, b0.z,
    a3.x, a3.y, a3.z,  b0.x, b0.y, b0.z,  a0.x, a0.y, a0.z,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}
function hollowX(L,w,h,px=0,py=0,pz=0,t=0.035){
  return [
    box(L,t,w,px,py+(h-t)/2,pz),
    box(L,t,w,px,py-(h-t)/2,pz),
    box(L,h-2*t,t,px,py,pz+(w-t)/2),
    box(L,h-2*t,t,px,py,pz-(w-t)/2)
  ];
}
function hollowY(h,w,d,px=0,py=0,pz=0,t=0.035){
  return [
    box(w,h,t,px,py,pz+(d-t)/2),
    box(w,h,t,px,py,pz-(d-t)/2),
    box(t,h,d-2*t,px+(w-t)/2,py,pz),
    box(t,h,d-2*t,px-(w-t)/2,py,pz)
  ];
}
function hollowZ(L,w,h,px=0,py=0,pz=0,t=0.035){
  return [
    box(w,t,L,px,py+(h-t)/2,pz),
    box(w,t,L,px,py-(h-t)/2,pz),
    box(t,h-2*t,L,px+(w-t)/2,py,pz),
    box(t,h-2*t,L,px-(w-t)/2,py,pz)
  ];
}
function openFrame(s=0.85,t=0.04){
  const h=s/2,e=t;
  return [
    box(s,e,e,0,h,h),box(s,e,e,0,h,-h),box(s,e,e,0,-h,h),box(s,e,e,0,-h,-h),
    box(e,e,s,h,h,0),box(e,e,s,-h,h,0),box(e,e,s,h,-h,0),box(e,e,s,-h,-h,0),
    box(e,s,e,h,0,h),box(e,s,e,-h,0,h),box(e,s,e,h,0,-h),box(e,s,e,-h,0,-h)
  ];
}
// Function to find open boundary edges in a BufferGeometry
// An edge [A, B] is an open boundary edge if it appears in only 1 triangle face
export function findBoundaryEdges(geometry) {
  if (!geometry || !geometry.attributes || !geometry.attributes.position) return [];
  const pos = geometry.attributes.position;
  const index = geometry.index ? geometry.index.array : null;
  const triCount = index ? index.length / 3 : pos.count / 3;

  const edgeMap = new Map();
  const quant = (x, y, z) => `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index[t * 3] : t * 3;
    const i1 = index ? index[t * 3 + 1] : t * 3 + 1;
    const i2 = index ? index[t * 3 + 2] : t * 3 + 2;

    const p0 = [pos.getX(i0), pos.getY(i0), pos.getZ(i0)];
    const p1 = [pos.getX(i1), pos.getY(i1), pos.getZ(i1)];
    const p2 = [pos.getX(i2), pos.getY(i2), pos.getZ(i2)];

    const k0 = quant(...p0);
    const k1 = quant(...p1);
    const k2 = quant(...p2);

    const edges = [
      { a: p0, b: p1, key: k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`, dir: [k0, k1] },
      { a: p1, b: p2, key: k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`, dir: [k1, k2] },
      { a: p2, b: p0, key: k2 < k0 ? `${k2}|${k0}` : `${k0}|${k2}`, dir: [k2, k0] }
    ];

    for (const e of edges) {
      if (!edgeMap.has(e.key)) edgeMap.set(e.key, { count: 0, a: e.a, b: e.b, dir: e.dir });
      edgeMap.get(e.key).count++;
    }
  }

  const boundaryEdges = [];
  for (const info of edgeMap.values()) {
    if (info.count === 1) boundaryEdges.push(info);
  }
  return boundaryEdges;
}

// Automatically seal all open boundary loops of an open mesh with planar end-caps,
// turning open shells and tubes into 100% closed watertight manifolds for 3D printing.
export function closeOpenMeshHoles(geometry) {
  const boundaryEdges = findBoundaryEdges(geometry);
  if (boundaryEdges.length === 0) return geometry;

  const remaining = boundaryEdges.slice();
  const loops = [];

  while (remaining.length > 0) {
    const loop = [];
    const cur = remaining.shift();
    loop.push(cur.a);
    let curEndKey = cur.dir[1];

    let found = true;
    while (found && remaining.length > 0) {
      found = false;
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i].dir[0] === curEndKey) {
          const nextEdge = remaining.splice(i, 1)[0];
          loop.push(nextEdge.a);
          curEndKey = nextEdge.dir[1];
          found = true;
          break;
        } else if (remaining[i].dir[1] === curEndKey) {
          const nextEdge = remaining.splice(i, 1)[0];
          loop.push(nextEdge.b);
          curEndKey = nextEdge.dir[0];
          found = true;
          break;
        }
      }
    }
    if (loop.length >= 3) loops.push(loop);
  }

  if (loops.length === 0) return geometry;

  const pos = geometry.attributes.position;
  const index = geometry.index ? geometry.index.array : null;

  const newPositions = [];
  for (let i = 0; i < pos.count; i++) {
    newPositions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
  }

  const newIndices = index ? Array.from(index) : [];
  if (!index) {
    for (let i = 0; i < pos.count; i++) newIndices.push(i);
  }

  for (const loop of loops) {
    let cx = 0, cy = 0, cz = 0;
    for (const p of loop) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= loop.length; cy /= loop.length; cz /= loop.length;

    const centerIdx = newPositions.length / 3;
    newPositions.push(cx, cy, cz);

    const startIdx = newPositions.length / 3;
    for (const p of loop) {
      newPositions.push(p[0], p[1], p[2]);
    }

    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      newIndices.push(centerIdx, startIdx + i, startIdx + nextI);
    }
  }

  const closedGeo = new THREE.BufferGeometry();
  closedGeo.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
  closedGeo.setIndex(newIndices);
  closedGeo.computeVertexNormals();
  closedGeo.computeBoundingBox();
  return closedGeo;
}

export function moduleGeometry(module, options = {}) {
  if(module.geometry?.lines){
    const parts=module.geometry.lines.map(({a,b})=>{
      const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b),delta=end.clone().sub(start);
      const geo=new THREE.CylinderGeometry(.006,.006,delta.length(),6);
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize()));
      geo.translate(...start.add(end).multiplyScalar(.5).toArray());return geo;
    });
    const result=mergeGeometries(parts);parts.forEach(g=>g.dispose());return result;
  }

  if(module.kind==='void')return null;
  if(module.geometry){
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(module.geometry.positions,3));geometry.setIndex(Array.from(module.geometry.indices));geometry.computeBoundingBox();
    if(!module.geometry?.is100Box && !module.keepOrigin){
      const center=geometry.boundingBox.getCenter(new THREE.Vector3());
      geometry.translate(-center.x,-center.y,-center.z);
    }
    const ox=Number(module.offsetX)||0;
    const oy=Number(module.offsetY)||0;
    const oz=Number(module.offsetZ)||0;
    if(ox!==0||oy!==0||oz!==0){
      geometry.translate(ox,oy,oz);
    }
    if(!module.preserveScale && !module.geometry?.unscaled){
      const size=geometry.boundingBox.getSize(new THREE.Vector3());
      const span=Math.max(size.x,size.y,size.z);
      if(span>0){
        geometry.scale(1/span,1/span,1/span);
      }
    }
    geometry.computeVertexNormals();geometry.computeBoundingBox();return geometry;
  }
  const form = options?.formOverride || module.form || 'solid';
  let parts;
  if (form === 'frame') {
    parts = openFrame(0.85, 0.04);
  } else if (form === 'hollow') {
    switch(module.kind){
      case 'end_cap':parts=hollowX(.5,.2,.2,-.25,0,0);break;
      case 'end_cap_v':parts=hollowY(.5,.2,.2,0,-.25,0);break;
      case 'beam':parts=hollowX(1,.2,.2,0,0,0);break;
      case 'elbow':parts=[...hollowX(.6,.2,.2,.2,0,0),...hollowZ(.6,.2,.2,0,0,.2)];break;
      case 'tee':parts=[...hollowX(1,.2,.2,0,0,0),...hollowZ(.5,.2,.2,0,0,.25)];break;
      case 'hub':parts=[...hollowX(1,.2,.2,0,0,0),...hollowZ(1,.2,.2,0,0,0)];break;
      case 'column':parts=hollowY(1,.2,.2,0,0,0);break;
      case 'column_connected':
      case 'column_node':
      case 'cross3d':
      case 'junction':parts=[...hollowX(1,.2,.2,0,0,0),...hollowY(1,.2,.2,0,0,0),...hollowZ(1,.2,.2,0,0,0)];break;
      case 'vbeam':parts=hollowY(1,.2,.2,0,0,0);break;
      case 'velbow_up':parts=[...hollowX(.6,.2,.2,.2,0,0),...hollowY(.6,.2,.2,0,.2,0)];break;
      case 'velbow_down':parts=[...hollowX(.6,.2,.2,.2,0,0),...hollowY(.6,.2,.2,0,-.2,0)];break;
      case 'vtee_col':parts=[...hollowY(1,.2,.2,0,0,0),...hollowX(.5,.2,.2,.25,0,0)];break;
      case 'vtee_rise':parts=[...hollowX(1,.2,.2,0,0,0),...hollowY(.5,.2,.2,0,.25,0)];break;
      case 'vtee_drop':parts=[...hollowX(1,.2,.2,0,0,0),...hollowY(.5,.2,.2,0,-.25,0)];break;
      default:parts=openFrame(0.8, 0.035);
    }
  } else {
    switch(module.kind){
      case 'end_cap':parts=[box(.5,.2,.2,-.25,0,0)];break;
      case 'end_cap_v':parts=[box(.2,.5,.2,0,-.25,0)];break;
      case 'beam':parts=[box(1,.2,.2,0,0,0)];break;
      case 'elbow':parts=[box(.6,.2,.2,.2,0,0),box(.2,.2,.6,0,0,.2)];break;
      case 'tee':parts=[box(1,.2,.2,0,0,0),box(.2,.2,.5,0,0,.25)];break;
      case 'hub':parts=[box(1,.2,.2,0,0,0),box(.2,.2,1,0,0,0)];break;
      case 'column':parts=[box(.2,1,.2,0,0,0)];break;
      case 'column_connected':
      case 'column_node':
      case 'cross3d':
      case 'junction':parts=[box(1,.2,.2,0,0,0),box(.2,1,.2,0,0,0),box(.2,.2,1,0,0,0)];break;
      case 'vbeam':parts=[box(.2,1,.2,0,0,0)];break;
      case 'velbow_up':parts=[box(.6,.2,.2,.2,0,0),box(.2,.6,.2,0,.2,0)];break;
      case 'velbow_down':parts=[box(.6,.2,.2,.2,0,0),box(.2,.6,.2,0,-.2,0)];break;
      case 'vtee_col':parts=[box(.2,1,.2,0,0,0),box(.5,.2,.2,.25,0,0)];break;
      case 'vtee_rise':parts=[box(1,.2,.2,0,0,0),box(.2,.5,.2,0,.25,0)];break;
      case 'vtee_drop':parts=[box(1,.2,.2,0,0,0),box(.2,.5,.2,0,-.25,0)];break;
      case 'riser_shelf':parts=[box(0.5,1.0,0.05,-0.25,0,0),box(0.5,0.05,1.0,0.25,0,0)];break;
      case 'portal_arch':parts=[box(0.05,1.0,1.0,-0.475,0,0),box(0.6,0.05,1.0,-0.2,0.475,0),box(0.4,0.05,1.0,0.3,0,0)];break;
      case 'corner_wing':parts=[box(0.3,1.0,0.3,-0.35,0,-0.35),box(0.4,0.05,0.5,0,0.2,-0.25),box(0.5,0.05,0.4,-0.25,-0.2,0)];break;
      case 'stepped_terrace':parts=[box(0.5,0.05,1.0,-0.25,-0.25,0),box(0.05,0.55,1.0,0,0,0),box(0.5,0.05,1.0,0.25,0.25,0)];break;
      case 'trough_bridge':parts=[box(0.05,0.8,1.0,-0.475,0.1,0),box(0.05,0.8,1.0,0.475,0.1,0),box(1.0,0.05,1.0,0,-0.275,0)];break;
      case 'quad_vault':parts=[box(0.5,0.05,0.6,0.25,-0.2,0),box(0.5,0.05,0.6,-0.25,-0.2,0),box(0.6,0.05,0.5,0,-0.2,0.25),box(0.6,0.05,0.5,0,-0.2,-0.25),box(0.3,0.8,0.3,0,0.1,0)];break;
      case 'face1':parts=[box(0.04,1.0,1.0,0.48,0,0)];break;
      case 'face2':parts=[box(1.0,0.04,1.0,0,-0.48,0),box(1.0,1.0,0.04,0,0,0.48)];break;
      case 'face3':parts=[box(0.04,1.0,1.0,0.48,0,0),box(1.0,0.04,1.0,0,-0.48,0),box(1.0,1.0,0.04,0,0,0.48)];break;
      case 'face4':parts=[box(0.04,1.0,1.0,0.48,0,0),box(0.04,1.0,1.0,-0.48,0,0),box(1.0,0.04,1.0,0,0.48,0),box(1.0,0.04,1.0,0,-0.48,0)];break;
      case 'staple':parts=[box(1.0,0.5,0.04,0,-0.25,-0.48),box(1.0,0.04,0.5,0,0,-0.25),box(1.0,0.5,0.04,0,0.25,0),box(1.0,0.04,0.5,0,0.48,0.25)];break;
      case 'three_up_down':parts=[box(1.0,0.04,1.0,0,0,0),box(1.0,0.5,0.04,0,0.25,0.48),box(0.04,0.5,1.0,0.48,0.25,0),box(0.04,0.5,1.0,-0.48,-0.25,0),box(1.0,0.5,0.04,0,-0.25,-0.48)];break;
      case 'bridge':parts=[box(1.0,0.04,1.0,0,0,0),box(0.04,1.0,1.0,0.48,0,0),box(0.04,1.0,1.0,-0.48,0,0)];break;
      case 'extrude_stair':parts=[box(1.0,0.04,0.5,0,-0.25,-0.25),box(1.0,0.5,0.04,0,0,0),box(1.0,0.04,0.5,0,0.25,0.25),box(0.04,1.0,1.0,0.48,0,0)];break;
      case 'perp_bridge':parts=[box(1.0,0.04,1.0,0,0,0),box(0.04,0.5,1.0,0.48,0.25,0),box(0.04,0.5,1.0,-0.48,-0.25,0),box(0.5,0.04,0.5,0.25,0.2,-0.25)];break;
      case 'minimal_poster6':parts=[box(0.04,1.0,0.5,0.48,0,0),box(0.04,1.0,0.5,-0.48,0,0),box(0.5,1.0,0.04,0,0,0.48),box(0.5,1.0,0.04,0,0,-0.48),box(1.0,0.04,0.5,0,0.48,0),box(1.0,0.04,0.5,0,-0.48,0)];break;
      default:parts=[box(.8,.8,.8,0,0,0)];
    }
  }
  const result=mergeGeometries(parts);parts.forEach(p=>p.dispose());result.computeVertexNormals();return result;
}

function flatten(object){
  const parts=[];let vertices=0;
  object.updateMatrixWorld(true);
  object.traverse(child=>{
    if(!child.isMesh||!child.geometry?.attributes.position)return;
    const count=child.isInstancedMesh?child.count:1;
    for(let instance=0;instance<count;instance++){
      const world=child.matrixWorld.clone();
      if(child.isInstancedMesh){const matrix=new THREE.Matrix4();child.getMatrixAt(instance,matrix);world.multiply(matrix);}
      const source=child.geometry,geometry=new THREE.BufferGeometry();
      const attribute=source.attributes.position,positions=new Float32Array(attribute.count*3);
      for(let i=0;i<attribute.count;i++){positions[i*3]=attribute.getX(i);positions[i*3+1]=attribute.getY(i);positions[i*3+2]=attribute.getZ(i);}
      geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
      if(source.index)geometry.setIndex(source.index.clone());else geometry.setIndex(Array.from({length:geometry.attributes.position.count},(_,i)=>i));
      geometry.applyMatrix4(world);vertices+=geometry.attributes.position.count;
      if(vertices>500000)throw new Error('Use a mesh with at most 500,000 vertices.');
      parts.push(geometry);
    }
  });
  if(!parts.length)throw new Error('The file contains no triangle mesh.');
  const merged=mergeGeometries(parts);parts.forEach(g=>g.dispose());
  if(!merged)throw new Error('Could not combine the mesh geometry.');
  merged.computeBoundingBox();
  const min=merged.boundingBox.min;
  const max=merged.boundingBox.max;
  const size=merged.boundingBox.getSize(new THREE.Vector3());
  const center=merged.boundingBox.getCenter(new THREE.Vector3());
  const maxDim=Math.max(size.x,size.y,size.z);
  if(!Number.isFinite(maxDim)||maxDim<1e-10)throw new Error('The mesh has no usable size.');

  // Check if modeled in a 100x100x100 bounding box:
  // Case A: Modeled around CAD origin (0,0,0) within [-55, 55] mm
  const isModeledCentered=(min.x>=-55&&max.x<=55&&min.y>=-55&&max.y<=55&&min.z>=-55&&max.z<=55);
  // Case B: Modeled from [0, 100] within [-5, 105] mm
  const isModeledZeroTo100=(min.x>=-5&&max.x<=105&&min.y>=-5&&max.y<=105&&min.z>=-5&&max.z<=105);

  let shiftX=-center.x,shiftY=-center.y,shiftZ=-center.z;
  let is100Box=false;
  if(isModeledCentered){
    shiftX=0;shiftY=0;shiftZ=0;
    is100Box=true;
  }else if(isModeledZeroTo100){
    shiftX=-50;shiftY=-50;shiftZ=-50;
    is100Box=true;
  }

  merged.translate(shiftX,shiftY,shiftZ);
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  const finalSize=merged.boundingBox.getSize(new THREE.Vector3());
  const positions=Array.from(merged.attributes.position.array),indices=Array.from(merged.index.array);merged.dispose();
  if(!positions.every(Number.isFinite)||indices.length%3)throw new Error('The mesh contains invalid triangles.');
  return {positions,indices,originalSize:[finalSize.x,finalSize.y,finalSize.z],unscaled:true,is100Box,initialShift:[shiftX,shiftY,shiftZ]};
}

export async function importMesh(file){
  if(file.size>25*1024*1024)throw new Error('Use mesh files smaller than 25 MB.');
  const extension=file.name.split('.').at(-1).toLowerCase();let object;
  if(extension==='obj')object=new OBJLoader().parse(await file.text());
  else if(extension==='stl')object=new THREE.Mesh(new STLLoader().parse(await file.arrayBuffer()));
  else if(['glb','gltf'].includes(extension)){
    const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{
      if(!/^(data:|blob:)/i.test(url))throw new Error('Use a self-contained GLB or embedded glTF. External mesh assets are not loaded.');
      return url;
    });
    const data=extension==='glb'?await file.arrayBuffer():await file.text();
    const result=await new Promise((resolve,reject)=>new GLTFLoader(manager).parse(data,'',resolve,reject));
    object=result.scene;
  }else throw new Error('Choose an OBJ, STL or self-contained GLB file.');
  const geometry=flatten(object);
  object.traverse(child=>{child.geometry?.dispose();const materials=Array.isArray(child.material)?child.material:[child.material];materials.filter(Boolean).forEach(material=>{for(const value of Object.values(material))if(value?.isTexture)value.dispose();material.dispose();});});
  return {geometry,sourceName:file.name};
}

export function makeCustomModule(name,geometry,sourceName=''){
  return {id:'mesh_'+crypto.randomUUID(),name:name.slice(0,80),kind:'custom',ruleColour:'orange',sockets:['A','A','A','A','A','A'],weight:0.5,color:PALETTE[0].hex,rotations:false,fixedTurn:0,enabled:true,formula:'1',placement:'true',min:0,max:null,scale:1,geometry,sourceName,preserveScale:true,offsetX:0,offsetY:0,offsetZ:0};
}
