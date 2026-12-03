/**
 * wfc-cells-view.js
 * High-Performance Three.js Viewport & Interactive Rendering for WFC Cellular Lab
 */

import * as THREE from '../vendor/three.module.js';
import { OrbitControls } from '../vendor/addons/controls/OrbitControls.js';
import { OBJExporter } from '../vendor/addons/exporters/OBJExporter.js';
import {
    buildPolyhedronGeometry,
    buildPolyhedronWireframe,
    buildHubCoreGeometry,
    buildConduitPipeGeometry,
    buildMembraneGeometry,
    buildCrystalShellGeometry,
    buildSocketPortMarker
} from './wfc-cellular-geometry.js';
import { vec } from './wfc-cellular-engine.js';

export class WFCCellularViewer {
    constructor(containerElement, { onCellClick = null, onCellHover = null } = {}) {
        this.container = containerElement;
        this.onCellClick = onCellClick;
        this.onCellHover = onCellHover;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#f8fafc');

        // Camera & Renderer
        const width = this.container.clientWidth || 800;
        const height = this.container.clientHeight || 600;
        this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
        this.camera.position.set(12, 10, 14);

        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.container.appendChild(this.renderer.domElement);

        // OrbitControls
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.target.set(0, 2.5, 0);

        // Lighting
        this.initLights();

        // Scene Groups
        this.assemblyGroup = new THREE.Group();
        this.scene.add(this.assemblyGroup);

        this.portsGroup = new THREE.Group();
        this.scene.add(this.portsGroup);

        this.helpersGroup = new THREE.Group();
        this.scene.add(this.helpersGroup);

        // Ground grid
        this.gridHelper = new THREE.GridHelper(30, 30, 0x94a3b8, 0xe2e8f0);
        this.gridHelper.position.y = -0.01;
        this.scene.add(this.gridHelper);

        // Materials Cache
        this.materials = this.createMaterials();

        // State
        this.cellMeshes = new Map(); // cellId -> { group, polyMesh, wireMesh, internalMesh, cellData }
        this.hoveredCellId = null;
        this.selectedCellId = null;
        this.explodedFactor = 0.0;
        this.showWireframes = true;
        this.showOuterShells = true;
        this.showInternals = true;
        this.showSockets = false;
        this.showFrontierGlow = true;

        // Raycasting
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.setupInteractivity();

        // Render loop
        this.animate = this.animate.bind(this);
        this.clock = new THREE.Clock();
        requestAnimationFrame(this.animate);

        // Resize handler
        window.addEventListener('resize', () => this.onWindowResize());
    }

    initLights() {
        const hemiLight = new THREE.HemisphereLight(0xffffff, 0xe2e8f0, 0.75);
        hemiLight.position.set(0, 50, 0);
        this.scene.add(hemiLight);

        const dirLight = new THREE.DirectionalLight(0xffffff, 1.1);
        dirLight.position.set(16, 24, 18);
        dirLight.castShadow = true;
        dirLight.shadow.mapSize.width = 2048;
        dirLight.shadow.mapSize.height = 2048;
        dirLight.shadow.bias = -0.0001;
        this.scene.add(dirLight);

        const fillLight = new THREE.DirectionalLight(0xb4c6e7, 0.4);
        fillLight.position.set(-14, 12, -14);
        this.scene.add(fillLight);
    }

    createMaterials() {
        return {
            uncollapsed: new THREE.MeshStandardMaterial({
                color: '#e2e8f0',
                transparent: true,
                opacity: 0.22,
                roughness: 0.5,
                metalness: 0.05,
                side: THREE.DoubleSide
            }),
            frontier: new THREE.MeshStandardMaterial({
                color: '#38bdf8',
                transparent: true,
                opacity: 0.45,
                roughness: 0.3,
                emissive: '#0284c7',
                emissiveIntensity: 0.35,
                side: THREE.DoubleSide
            }),
            wireframe: new THREE.LineBasicMaterial({
                color: '#475569',
                transparent: true,
                opacity: 0.55
            }),
            wireframeFrontier: new THREE.LineBasicMaterial({
                color: '#0284c7',
                linewidth: 2
            }),
            wireframeSelected: new THREE.LineBasicMaterial({
                color: '#e11d48',
                linewidth: 3
            }),
            modules: {
                mod_hub: new THREE.MeshStandardMaterial({
                    color: '#ea580c',
                    roughness: 0.35,
                    metalness: 0.15
                }),
                mod_conduit: new THREE.MeshStandardMaterial({
                    color: '#7c3aed',
                    roughness: 0.3,
                    metalness: 0.2
                }),
                mod_membrane: new THREE.MeshStandardMaterial({
                    color: '#059669',
                    roughness: 0.45,
                    metalness: 0.1
                }),
                mod_shell: new THREE.MeshStandardMaterial({
                    color: '#0891b2',
                    roughness: 0.25,
                    metalness: 0.35,
                    transparent: true,
                    opacity: 0.85
                }),
                mod_void: new THREE.MeshStandardMaterial({
                    color: '#94a3b8',
                    transparent: true,
                    opacity: 0.15,
                    wireframe: false
                })
            },
            shellOuter: {
                mod_hub: new THREE.MeshStandardMaterial({
                    color: '#fed7aa',
                    transparent: true,
                    opacity: 0.35,
                    roughness: 0.3,
                    side: THREE.DoubleSide
                }),
                mod_conduit: new THREE.MeshStandardMaterial({
                    color: '#ddd6fe',
                    transparent: true,
                    opacity: 0.35,
                    roughness: 0.3,
                    side: THREE.DoubleSide
                }),
                mod_membrane: new THREE.MeshStandardMaterial({
                    color: '#a7f3d0',
                    transparent: true,
                    opacity: 0.35,
                    roughness: 0.3,
                    side: THREE.DoubleSide
                }),
                mod_shell: new THREE.MeshStandardMaterial({
                    color: '#bae6fd',
                    transparent: true,
                    opacity: 0.45,
                    roughness: 0.2,
                    side: THREE.DoubleSide
                }),
                mod_void: new THREE.MeshStandardMaterial({
                    color: '#cbd5e1',
                    transparent: true,
                    opacity: 0.1,
                    side: THREE.DoubleSide
                })
            }
        };
    }

    /**
     * Builds and renders the full cellular lattice
     */
    setLattice(lattice, solver = null) {
        this.lattice = lattice;
        this.solver = solver;

        // Clear existing meshes
        while (this.assemblyGroup.children.length > 0) {
            const child = this.assemblyGroup.children.pop();
            this.disposeObject(child);
        }
        while (this.portsGroup.children.length > 0) {
            const child = this.portsGroup.children.pop();
            this.disposeObject(child);
        }
        this.cellMeshes.clear();

        // Calculate assembly center for exploded view
        const allCentroids = lattice.cells.map(c => c.centroid);
        const centerSum = allCentroids.reduce((acc, c) => vec.add(acc, c), [0, 0, 0]);
        this.assemblyCenter = allCentroids.length ? vec.mul(centerSum, 1 / allCentroids.length) : [0, 0, 0];

        // Create 3D representation for each cell
        lattice.cells.forEach(cell => {
            const cellGroup = new THREE.Group();
            cellGroup.userData = { cellId: cell.id, baseCentroid: cell.centroid };

            // 1. Outer Polyhedron Shell
            const polyGeom = buildPolyhedronGeometry(cell.faces, 0.02);
            const polyMesh = new THREE.Mesh(polyGeom, this.materials.uncollapsed);
            polyMesh.castShadow = true;
            polyMesh.receiveShadow = true;
            polyMesh.userData = { cellId: cell.id };
            cellGroup.add(polyMesh);

            // 2. Cell Wireframe
            const wireGeom = buildPolyhedronWireframe(cell.faces);
            const wireMesh = new THREE.LineSegments(wireGeom, this.materials.wireframe);
            cellGroup.add(wireMesh);

            // 3. Internal morphology container
            const internalContainer = new THREE.Group();
            cellGroup.add(internalContainer);

            this.assemblyGroup.add(cellGroup);

            this.cellMeshes.set(cell.id, {
                group: cellGroup,
                polyMesh,
                wireMesh,
                internalContainer,
                cellData: cell
            });
        });

        // Add shared socket port discs
        this.buildSocketPorts(lattice);

        // Update visuals with current solver state
        this.updateStates();
        this.applyExplodedView(this.explodedFactor);
    }

    buildSocketPorts(lattice) {
        const seenPairs = new Set();
        lattice.cells.forEach(cell => {
            cell.faces.forEach(face => {
                if (face.neighbor >= 0 && !seenPairs.has(`${Math.min(cell.id, face.neighbor)}_${Math.max(cell.id, face.neighbor)}`)) {
                    seenPairs.add(`${Math.min(cell.id, face.neighbor)}_${Math.max(cell.id, face.neighbor)}`);
                    const marker = buildSocketPortMarker(face.center, face.normal, 0.22);
                    this.portsGroup.add(marker);
                }
            });
        });
        this.portsGroup.visible = this.showSockets;
    }

    /**
     * Updates visual appearance based on WFC Solver states
     */
    updateStates() {
        if (!this.solver) return;

        this.solver.cellsState.forEach((state, cellId) => {
            const meshBundle = this.cellMeshes.get(cellId);
            if (!meshBundle) return;

            const { polyMesh, wireMesh, internalContainer, cellData } = meshBundle;

            if (state.collapsed) {
                const modId = state.chosenModule;
                const mat = this.materials.shellOuter[modId] || this.materials.uncollapsed;
                polyMesh.material = mat;
                polyMesh.visible = this.showOuterShells && modId !== 'mod_void';

                // Rebuild internal geometry for the collapsed module if not built yet
                if (!internalContainer.userData.builtModule || internalContainer.userData.builtModule !== modId) {
                    while (internalContainer.children.length > 0) {
                        const child = internalContainer.children.pop();
                        this.disposeObject(child);
                    }

                    let internalMesh = null;
                    if (modId === 'mod_hub') {
                        internalMesh = buildHubCoreGeometry(cellData);
                        this.applyMaterialToGroup(internalMesh, this.materials.modules.mod_hub);
                    } else if (modId === 'mod_conduit') {
                        internalMesh = buildConduitPipeGeometry(cellData);
                        this.applyMaterialToGroup(internalMesh, this.materials.modules.mod_conduit);
                    } else if (modId === 'mod_membrane') {
                        internalMesh = buildMembraneGeometry(cellData);
                        this.applyMaterialToGroup(internalMesh, this.materials.modules.mod_membrane);
                    } else if (modId === 'mod_shell') {
                        internalMesh = buildCrystalShellGeometry(cellData);
                        this.applyMaterialToGroup(internalMesh, this.materials.modules.mod_shell);
                    }

                    if (internalMesh) {
                        internalContainer.add(internalMesh);
                    }
                    internalContainer.userData.builtModule = modId;
                }

                internalContainer.visible = this.showInternals;
                wireMesh.material = this.materials.wireframe;

            } else if (state.isFrontier) {
                // Active Frontier Cell
                polyMesh.material = this.materials.frontier;
                polyMesh.visible = this.showOuterShells;
                wireMesh.material = this.materials.wireframeFrontier;
                internalContainer.visible = false;

            } else {
                // Uncollapsed distant cell
                polyMesh.material = this.materials.uncollapsed;
                polyMesh.visible = this.showOuterShells;
                wireMesh.material = this.materials.wireframe;
                internalContainer.visible = false;
            }

            // Selection / Hover highlights
            if (cellId === this.selectedCellId) {
                wireMesh.material = this.materials.wireframeSelected;
            }
        });
    }

    applyMaterialToGroup(group, material) {
        group.traverse(child => {
            if (child.isMesh) {
                child.material = material;
                child.castShadow = true;
                child.receiveShadow = true;
            }
        });
    }

    /**
     * Radial exploded view translation
     */
    applyExplodedView(factor) {
        this.explodedFactor = factor;
        const center = this.assemblyCenter || [0, 0, 0];

        this.cellMeshes.forEach(bundle => {
            const baseC = bundle.cellData.centroid;
            const dir = vec.sub(baseC, center);
            const dist = vec.len(dir);
            const offset = (dist > 0.05) ? vec.mul(vec.norm(dir), factor * 3.5) : [0, factor * 2, 0];

            bundle.group.position.set(offset[0], offset[1], offset[2]);
        });
    }

    setupInteractivity() {
        const dom = this.renderer.domElement;

        const getCellUnderPointer = (event) => {
            const rect = dom.getBoundingClientRect();
            this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

            this.raycaster.setFromCamera(this.mouse, this.camera);
            const meshes = [];
            this.cellMeshes.forEach(b => meshes.push(b.polyMesh));
            const intersects = this.raycaster.intersectObjects(meshes, false);

            if (intersects.length > 0) {
                return intersects[0].object.userData.cellId;
            }
            return null;
        };

        dom.addEventListener('pointermove', (event) => {
            const cellId = getCellUnderPointer(event);
            if (cellId !== this.hoveredCellId) {
                this.hoveredCellId = cellId;
                dom.style.cursor = cellId !== null ? 'pointer' : 'default';
                if (this.onCellHover) this.onCellHover(cellId);
            }
        });

        dom.addEventListener('pointerdown', (event) => {
            // Ignore drag starts
            this.pointerDownPos = { x: event.clientX, y: event.clientY };
        });

        dom.addEventListener('pointerup', (event) => {
            if (this.pointerDownPos) {
                const dx = Math.abs(event.clientX - this.pointerDownPos.x);
                const dy = Math.abs(event.clientY - this.pointerDownPos.y);
                if (dx > 4 || dy > 4) return; // Orbit drag, not click
            }

            const cellId = getCellUnderPointer(event);
            this.selectedCellId = cellId;
            this.updateStates();
            if (this.onCellClick) this.onCellClick(cellId);
        });
    }

    setView(preset) {
        const target = this.controls.target;
        const d = 18;
        if (preset === 'top') {
            this.camera.position.set(target.x, target.y + d, target.z + 0.001);
        } else if (preset === 'front') {
            this.camera.position.set(target.x, target.y, target.z + d);
        } else if (preset === 'right') {
            this.camera.position.set(target.x + d, target.y, target.z);
        } else {
            // Perspective standard isometric
            this.camera.position.set(target.x + 12, target.y + 10, target.z + 14);
        }
        this.controls.update();
    }

    fitView() {
        if (!this.lattice || this.lattice.cells.length === 0) return;
        const box = new THREE.Box3().setFromObject(this.assemblyGroup);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 5);

        this.controls.target.copy(center);
        this.camera.position.set(center.x + maxDim * 1.3, center.y + maxDim * 1.0, center.z + maxDim * 1.4);
        this.controls.update();
    }

    setTheme(isDark = false) {
        this.scene.background = new THREE.Color(isDark ? '#0f172a' : '#f8fafc');
        this.gridHelper.material.color.set(isDark ? '#334155' : '#e2e8f0');
        this.materials.wireframe.color.set(isDark ? '#94a3b8' : '#475569');
    }

    exportOBJ() {
        const exporter = new OBJExporter();
        return exporter.parse(this.assemblyGroup);
    }

    animate() {
        requestAnimationFrame(this.animate);
        this.controls.update();

        // Pulsing frontier glow effect
        if (this.showFrontierGlow && this.materials.frontier) {
            const time = this.clock.getElapsedTime();
            const pulse = 0.35 + 0.25 * Math.sin(time * 5.0);
            this.materials.frontier.emissiveIntensity = pulse;
        }

        this.renderer.render(this.scene, this.camera);
    }

    onWindowResize() {
        const width = this.container.clientWidth;
        const height = this.container.clientHeight;
        if (width === 0 || height === 0) return;

        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height);
    }

    disposeObject(obj) {
        if (!obj) return;
        obj.traverse(child => {
            if (child.geometry) child.geometry.dispose();
            if (child.material) {
                if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
                else child.material.dispose();
            }
        });
    }
}
