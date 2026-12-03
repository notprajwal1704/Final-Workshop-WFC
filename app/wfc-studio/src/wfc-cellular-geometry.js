/**
 * wfc-cellular-geometry.js
 * Procedural 3D Mesh Synthesis for Cellular Morphogenesis
 * Builds Three.js geometries for Voronoi Polyhedra, Triangular Prisms, Minimal Surface Sleeves & Conduits
 */

import * as THREE from '../vendor/three.module.js';
import { vec } from './wfc-cellular-engine.js';

/**
 * Triangulates a planar 3D polygon
 */
function triangulatePolygon3D(vertices, normal) {
    if (vertices.length < 3) return [];
    if (vertices.length === 3) return [0, 1, 2];

    const indices = [];
    // Fan triangulation from vertex 0 (safe for convex polygons produced by halfspace clipping)
    for (let i = 1; i < vertices.length - 1; i++) {
        indices.push(0, i, i + 1);
    }
    return indices;
}

/**
 * Builds BufferGeometry for a 3D Polyhedron from planar faces
 */
export function buildPolyhedronGeometry(faces, inset = 0.0) {
    const positions = [];
    const normals = [];
    const indices = [];

    // Compute cell center for inset scaling
    let allVerts = [];
    faces.forEach(f => {
        if (f.vertices) allVerts.push(...f.vertices);
    });
    const cSum = allVerts.reduce((acc, v) => vec.add(acc, v), [0, 0, 0]);
    const center = allVerts.length ? vec.mul(cSum, 1 / allVerts.length) : [0, 0, 0];

    faces.forEach(face => {
        const vRaw = face.vertices;
        if (!vRaw || vRaw.length < 3) return;

        // Inset vertices slightly if requested (for panel gap / chamfer effect)
        const v = (inset > 0)
            ? vRaw.map(pt => vec.add(pt, vec.mul(vec.sub(center, pt), inset)))
            : vRaw;

        const baseIdx = positions.length / 3;
        const norm = face.normal || [0, 1, 0];

        v.forEach(pt => {
            positions.push(pt[0], pt[1], pt[2]);
            normals.push(norm[0], norm[1], norm[2]);
        });

        const triIdxs = triangulatePolygon3D(v, norm);
        triIdxs.forEach(idx => {
            indices.push(baseIdx + idx);
        });
    });

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
}

/**
 * Builds wireframe line segments geometry for a polyhedron
 */
export function buildPolyhedronWireframe(faces) {
    const points = [];
    const edgeSet = new Set();

    faces.forEach(face => {
        const v = face.vertices;
        if (!v || v.length < 2) return;
        const n = v.length;
        for (let i = 0; i < n; i++) {
            const p1 = v[i];
            const p2 = v[(i + 1) % n];
            // Quantize edge key to avoid duplicates
            const k1 = `${p1[0].toFixed(3)},${p1[1].toFixed(3)},${p1[2].toFixed(3)}`;
            const k2 = `${p2[0].toFixed(3)},${p2[1].toFixed(3)},${p2[2].toFixed(3)}`;
            const edgeKey = k1 < k2 ? `${k1}_${k2}` : `${k2}_${k1}`;
            if (!edgeSet.has(edgeKey)) {
                edgeSet.add(edgeKey);
                points.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
            }
        }
    });

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return geom;
}

/**
 * Builds minimal surface sleeve node (Hub Core) inside a cellular module
 */
export function buildHubCoreGeometry(cell, radius = 0.28, sleeveLength = 0.85) {
    const group = new THREE.Group();
    const c = cell.centroid;

    // Central spherical hub
    const sphereGeom = new THREE.SphereGeometry(radius * 1.15, 16, 12);
    const sphereMesh = new THREE.Mesh(sphereGeom);
    sphereMesh.position.set(c[0], c[1], c[2]);
    group.add(sphereMesh);

    // Catenoid sleeve collars extending to each neighbor face center
    cell.faces.forEach(face => {
        if (face.neighbor < 0) return;
        const target = face.center;
        const dir = vec.sub(target, c);
        const dist = vec.len(dir);
        if (dist < 0.1) return;

        const collarLen = dist * sleeveLength;
        const cylGeom = new THREE.CylinderGeometry(radius * 0.75, radius * 1.05, collarLen, 12, 1, false);
        cylGeom.translate(0, collarLen * 0.5, 0);

        const cylMesh = new THREE.Mesh(cylGeom);
        cylMesh.position.set(c[0], c[1], c[2]);

        // Orient cylinder towards face center
        const up = new THREE.Vector3(0, 1, 0);
        const targetDir = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(up, targetDir);
        cylMesh.setRotationFromQuaternion(quat);

        group.add(cylMesh);

        // Flange ring at port opening
        const torusGeom = new THREE.TorusGeometry(radius * 0.85, 0.05, 8, 16);
        const torusMesh = new THREE.Mesh(torusGeom);
        const portPos = vec.add(c, vec.mul(vec.norm(dir), collarLen));
        torusMesh.position.set(portPos[0], portPos[1], portPos[2]);
        torusMesh.setRotationFromQuaternion(quat);
        torusMesh.rotateX(Math.PI / 2);
        group.add(torusMesh);
    });

    return group;
}

/**
 * Builds directional conduit pipe connecting selected neighbor faces
 */
export function buildConduitPipeGeometry(cell, radius = 0.22) {
    const group = new THREE.Group();
    const c = cell.centroid;

    const activeNeighbors = cell.faces.filter(f => f.neighbor >= 0);
    if (activeNeighbors.length < 2) {
        // Fallback: stub to available neighbor
        return buildHubCoreGeometry(cell, radius * 0.9, 0.7);
    }

    // Connect top 2 or 3 faces that form the most direct through-route
    let bestPair = [activeNeighbors[0], activeNeighbors[1]];
    let maxOpposite = 1;
    for (let i = 0; i < activeNeighbors.length; i++) {
        for (let j = i + 1; j < activeNeighbors.length; j++) {
            const d1 = vec.norm(vec.sub(activeNeighbors[i].center, c));
            const d2 = vec.norm(vec.sub(activeNeighbors[j].center, c));
            const dot = vec.dot(d1, d2);
            // Most opposite faces have lowest dot product (near -1)
            if (dot < maxOpposite) {
                maxOpposite = dot;
                bestPair = [activeNeighbors[i], activeNeighbors[j]];
            }
        }
    }

    // Central elbow sphere
    const elbowSphere = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.1, 14, 10));
    elbowSphere.position.set(c[0], c[1], c[2]);
    group.add(elbowSphere);

    // Build pipe arms to both faces
    bestPair.forEach(face => {
        const target = face.center;
        const dir = vec.sub(target, c);
        const dist = vec.len(dir);
        const armLen = dist * 0.95;

        const cylGeom = new THREE.CylinderGeometry(radius, radius, armLen, 14);
        cylGeom.translate(0, armLen * 0.5, 0);

        const arm = new THREE.Mesh(cylGeom);
        arm.position.set(c[0], c[1], c[2]);

        const quat = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            new THREE.Vector3(dir[0], dir[1], dir[2]).normalize()
        );
        arm.setRotationFromQuaternion(quat);
        group.add(arm);

        // Flanged collar ring
        const collar = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.15, 0.045, 8, 16));
        const portPos = vec.add(c, vec.mul(vec.norm(dir), armLen));
        collar.position.set(portPos[0], portPos[1], portPos[2]);
        collar.setRotationFromQuaternion(quat);
        collar.rotateX(Math.PI / 2);
        group.add(collar);
    });

    return group;
}

/**
 * Builds porous membrane / trabecular lattice inside cell
 */
export function buildMembraneGeometry(cell, strutRadius = 0.08) {
    const group = new THREE.Group();
    const c = cell.centroid;

    // Center node
    const centerNode = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0));
    centerNode.position.set(c[0], c[1], c[2]);
    group.add(centerNode);

    // Radiating porous struts to face centers and vertices
    cell.faces.forEach((face, fIdx) => {
        const target = face.center;
        const dir = vec.sub(target, c);
        const dist = vec.len(dir);

        const strutGeom = new THREE.CylinderGeometry(strutRadius, strutRadius * 1.2, dist * 0.92, 8);
        strutGeom.translate(0, dist * 0.46, 0);
        const strut = new THREE.Mesh(strutGeom);
        strut.position.set(c[0], c[1], c[2]);

        const quat = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            new THREE.Vector3(dir[0], dir[1], dir[2]).normalize()
        );
        strut.setRotationFromQuaternion(quat);
        group.add(strut);
    });

    return group;
}

/**
 * Builds crystalline faceted shell panels with framed window cutouts
 */
export function buildCrystalShellGeometry(cell) {
    const group = new THREE.Group();
    const c = cell.centroid;

    // Inset polyhedral core
    const shellGeom = buildPolyhedronGeometry(cell.faces, 0.12);
    const shellMesh = new THREE.Mesh(shellGeom);
    group.add(shellMesh);

    return group;
}

/**
 * Builds circular socket port disc for shared facet boundaries
 */
export function buildSocketPortMarker(center, normal, radius = 0.35, colorHex = '#10b981') {
    const group = new THREE.Group();
    const ringGeom = new THREE.RingGeometry(radius * 0.6, radius, 16);
    const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8
    });
    const ringMesh = new THREE.Mesh(ringGeom, ringMat);
    ringMesh.position.set(center[0], center[1], center[2]);

    const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(normal[0], normal[1], normal[2]).normalize()
    );
    ringMesh.setRotationFromQuaternion(quat);
    group.add(ringMesh);
    return group;
}
