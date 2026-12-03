import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export class CellStudio {
  constructor(container, onClickCell, onHoverCell) {
    this.container = container;
    this.onClickCell = onClickCell;
    this.onHoverCell = onHoverCell;
    this.activeLayer = 0;
    this.brushMode = 'add'; // 'add', 'erase', 'toggle', 'pin', 'color'
    this.brushSize = 1;     // 1, 2, 3
    this.project = null;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0xf5f8f5, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Scene & Lights
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a998c, 1.4));
    this.dirLight = new THREE.DirectionalLight(0xffffff, 2.4);
    this.dirLight.position.set(8, 14, 10);
    this.dirLight.castShadow = true;
    this.scene.add(this.dirLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
    fillLight.position.set(-10, -6, -8);
    this.scene.add(fillLight);

    // Groups
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.envelopeGroup = new THREE.Group();
    this.rootGroup.add(this.envelopeGroup);

    this.pinnedGroup = new THREE.Group();
    this.rootGroup.add(this.pinnedGroup);

    this.inactiveLayerGroup = new THREE.Group();
    this.rootGroup.add(this.inactiveLayerGroup);

    // Floor lattice grid guide
    this.guideGroup = new THREE.Group();
    this.rootGroup.add(this.guideGroup);

    // Bounding box wireframe
    this.boundaryBox = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.35 })
    );
    this.rootGroup.add(this.boundaryBox);

    // Brush Hover Cursor
    this.hoverBox = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.5, depthWrite: false })
    );
    this.hoverWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0x047857, linewidth: 2 })
    );
    this.hoverBox.add(this.hoverWire);
    this.hoverBox.visible = false;
    this.scene.add(this.hoverBox);

    // Camera & Controls
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.01, 1000);
    this.camera.position.set(2, 2.5, 3);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0, 0);

    // Raycasting
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.pointerStart = null;

    this.renderer.domElement.addEventListener('pointerdown', e => {
      this.pointerStart = [e.clientX, e.clientY];
    });

    this.renderer.domElement.addEventListener('pointerup', e => {
      if (!this.pointerStart || Math.hypot(e.clientX - this.pointerStart[0], e.clientY - this.pointerStart[1]) > 6) return;
      this.handlePointerClick(e);
    });

    this.renderer.domElement.addEventListener('pointermove', e => {
      this.handlePointerMove(e);
    });

    this.renderer.domElement.addEventListener('pointerleave', () => {
      this.hoverBox.visible = false;
      if (this.onHoverCell) this.onHoverCell(null);
    });

    this.animate = this.animate.bind(this);
    this.animate();
    if (typeof ResizeObserver !== 'undefined' && this.container) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  cellWorldPos(x, y, z, grid = this.project?.grid) {
    if (!grid) return new THREE.Vector3();
    const { nx, ny, nz, size } = grid;
    return new THREE.Vector3(
      (x - nx / 2 + 0.5) * size,
      (y + 0.5) * size,
      (z - nz / 2 + 0.5) * size
    );
  }

  cellAtRay(event) {
    if (!this.project?.grid) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.mouse, this.camera);

    const { nx, ny, nz, size } = this.project.grid;
    const y = Math.max(0, Math.min(ny - 1, this.activeLayer));
    const targetY = (y + 0.5) * size;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -targetY);
    const point = new THREE.Vector3();

    if (!this.raycaster.ray.intersectPlane(plane, point)) return null;
    const x = Math.floor(point.x / size + nx / 2);
    const z = Math.floor(point.z / size + nz / 2);
    if (x < 0 || x >= nx || z < 0 || z >= nz) return null;
    return { x, y, z };
  }

  handlePointerMove(event) {
    const cell = this.cellAtRay(event);
    if (!cell) {
      this.hoverBox.visible = false;
      if (this.onHoverCell) this.onHoverCell(null);
      return;
    }
    const { size } = this.project.grid;
    const bSize = this.brushSize || 1;
    const centerPos = this.cellWorldPos(cell.x + (bSize - 1) / 2, cell.y, cell.z + (bSize - 1) / 2);

    this.hoverBox.position.copy(centerPos);
    this.hoverBox.scale.set(size * bSize, size * 0.98, size * bSize);

    let hex = 0x10b981; // add
    if (this.brushMode === 'erase') hex = 0xef4444;
    else if (this.brushMode === 'toggle') hex = 0x06b6d4;
    else if (this.brushMode === 'pin') hex = 0xf97316;
    else if (this.brushMode === 'color') hex = 0xa855f7;

    this.hoverBox.material.color.setHex(hex);
    this.hoverWire.material.color.setHex(hex);
    this.hoverBox.visible = true;

    if (this.onHoverCell) this.onHoverCell(cell);
  }

  handlePointerClick(event) {
    const cell = this.cellAtRay(event);
    if (cell && this.onClickCell) {
      this.onClickCell(cell, this.brushMode, this.brushSize);
    }
  }

  update(project, activeLayer = 0) {
    this.project = project;
    this.activeLayer = activeLayer;
    if (!project || !project.grid) return;

    const { nx, ny, nz, size } = project.grid;

    // 1. Boundary Wireframe
    const bGeom = new THREE.BoxGeometry(nx * size, ny * size, nz * size);
    const bEdges = new THREE.EdgesGeometry(bGeom);
    this.boundaryBox.geometry.dispose();
    this.boundaryBox.geometry = bEdges;
    this.boundaryBox.position.set(0, (ny * size) / 2, 0);
    bGeom.dispose();

    // 2. Active Layer Guide Plane
    while (this.guideGroup.children.length) {
      const c = this.guideGroup.children.pop();
      c.geometry?.dispose(); c.material?.dispose();
    }
    const guidePts = [];
    const layerY = (this.activeLayer + 0.5) * size;
    const halfX = (nx * size) / 2, halfZ = (nz * size) / 2;
    for (let x = 0; x <= nx; x++) {
      const px = x * size - halfX;
      guidePts.push(new THREE.Vector3(px, layerY, -halfZ), new THREE.Vector3(px, layerY, halfZ));
    }
    for (let z = 0; z <= nz; z++) {
      const pz = z * size - halfZ;
      guidePts.push(new THREE.Vector3(-halfX, layerY, pz), new THREE.Vector3(halfX, layerY, pz));
    }
    const guideGeom = new THREE.BufferGeometry().setFromPoints(guidePts);
    const guideMat = new THREE.LineBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.85, linewidth: 2 });
    this.guideGroup.add(new THREE.LineSegments(guideGeom, guideMat));

    // 3. Envelope Active Cells
    while (this.envelopeGroup.children.length) {
      const c = this.envelopeGroup.children.pop();
      c.geometry?.dispose(); c.material?.dispose();
    }

    const env = project.envelope;
    let activeKeys = [];
    if (!env || !env.enabled || !Array.isArray(env.activeCells)) {
      for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) activeKeys.push(x + ',' + y + ',' + z);
    } else {
      activeKeys = env.activeCells;
    }

    if (activeKeys.length > 0) {
      const boxGeom = new THREE.BoxGeometry(size * 0.95, size * 0.95, size * 0.95);
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.38,
        roughness: 0.6,
        metalness: 0.1
      });
      const activeInst = new THREE.InstancedMesh(boxGeom, boxMat, activeKeys.length);
      activeInst.castShadow = true;
      activeInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      let count = 0;
      for (const key of activeKeys) {
        const [x, y, z] = key.split(',').map(Number);
        if (x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz) {
          dummy.position.copy(this.cellWorldPos(x, y, z, project.grid));
          dummy.updateMatrix();
          activeInst.setMatrixAt(count++, dummy.matrix);
        }
      }
      activeInst.instanceMatrix.needsUpdate = true;
      this.envelopeGroup.add(activeInst);
    }

    // 4. Inactive Layer Wireframes on the current active floor
    while (this.inactiveLayerGroup.children.length) {
      const c = this.inactiveLayerGroup.children.pop();
      c.geometry?.dispose(); c.material?.dispose();
    }
    const activeSet = new Set(activeKeys);
    const wirePts = [];
    const cellBoxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(size * 0.94, size * 0.94, size * 0.94));
    const wireArr = cellBoxEdges.attributes.position.array;
    for (let x = 0; x < nx; x++) {
      for (let z = 0; z < nz; z++) {
        const key = x + ',' + this.activeLayer + ',' + z;
        if (!activeSet.has(key)) {
          const center = this.cellWorldPos(x, this.activeLayer, z, project.grid);
          for (let i = 0; i < wireArr.length; i += 3) {
            wirePts.push(
              center.x + wireArr[i],
              center.y + wireArr[i + 1],
              center.z + wireArr[i + 2]
            );
          }
        }
      }
    }
    cellBoxEdges.dispose();

    if (wirePts.length > 0) {
      const inactGeom = new THREE.BufferGeometry();
      inactGeom.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
      const inactMat = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.25 });
      this.inactiveLayerGroup.add(new THREE.LineSegments(inactGeom, inactMat));
    }

    // 5. Pinned Cells Markers
    while (this.pinnedGroup.children.length) {
      const c = this.pinnedGroup.children.pop();
      c.geometry?.dispose(); c.material?.dispose();
    }
    if (project.pins && project.pins.length > 0) {
      const pinGeom = new THREE.BoxGeometry(size * 0.5, size * 0.5, size * 0.5);
      const pinMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4 });
      const pinInst = new THREE.InstancedMesh(pinGeom, pinMat, project.pins.length);
      const dummy = new THREE.Object3D();
      let pCount = 0;
      for (const pin of project.pins) {
        dummy.position.copy(this.cellWorldPos(pin.x, pin.y, pin.z, project.grid));
        dummy.updateMatrix();
        pinInst.setMatrixAt(pCount++, dummy.matrix);
      }
      pinInst.instanceMatrix.needsUpdate = true;
      this.pinnedGroup.add(pinInst);
    }
  }

  fitView() {
    if (!this.project?.grid) return;
    const { nx, ny, nz, size } = this.project.grid;
    const center = new THREE.Vector3(0, (ny * size) / 2, 0);
    const radius = Math.hypot(nx * size, ny * size, nz * size) * 0.9;
    this.controls.target.copy(center);
    this.camera.position.set(center.x + radius * 0.9, center.y + radius * 0.8, center.z + radius * 1.1);
    this.camera.lookAt(center);
    this.controls.update();
  }

  setView(mode) {
    if (!this.project?.grid) return;
    const { nx, ny, nz, size } = this.project.grid;
    const center = new THREE.Vector3(0, (ny * size) / 2, 0);
    const radius = Math.hypot(nx * size, ny * size, nz * size) * 0.9;

    this.controls.target.copy(center);
    if (mode === 'top') {
      this.camera.position.set(0, center.y + radius * 1.6, 0.001);
    } else if (mode === 'front') {
      this.camera.position.set(0, center.y, center.z + radius * 1.5);
    } else { // perspective
      this.camera.position.set(center.x + radius * 0.85, center.y + radius * 0.75, center.z + radius * 1.1);
    }
    this.camera.lookAt(center);
    this.controls.update();
  }

  resize() {
    if (!this.container || !this.renderer) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  animate() {
    requestAnimationFrame(this.animate);
    if (this.controls) this.controls.update();
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
