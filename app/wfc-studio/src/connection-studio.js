import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {moduleGeometry} from './meshes.js';
import {getModuleScaleFactor} from './viewer.js';

export const DIRECTIONS = [
  {dx:1, dy:0, dz:0, opposite:1, name:'+X Right', short:'+X', axis:'x'},
  {dx:-1, dy:0, dz:0, opposite:0, name:'−X Left', short:'−X', axis:'x'},
  {dx:0, dy:1, dz:0, opposite:3, name:'+Y Top', short:'+Y', axis:'y'},
  {dx:0, dy:-1, dz:0, opposite:2, name:'−Y Bottom', short:'−Y', axis:'y'},
  {dx:0, dy:0, dz:1, opposite:5, name:'+Z Front', short:'+Z', axis:'z'},
  {dx:0, dy:0, dz:-1, opposite:4, name:'−Z Back', short:'−Z', axis:'z'}
];

export const SURROUNDING_CELLS = [
  // 6 Face Neighbors (0..5)
  { id: 'face_xp', name: '+X Right', short: '+X', type: 'face', dx: 1, dy: 0, dz: 0, faceDir: 0, oppFace: 1, layer: 0, desc: 'Meets the Left (−X) face of the neighbor to the right' },
  { id: 'face_xn', name: '−X Left', short: '−X', type: 'face', dx: -1, dy: 0, dz: 0, faceDir: 1, oppFace: 0, layer: 0, desc: 'Meets the Right (+X) face of the neighbor to the left' },
  { id: 'face_yp', name: '+Y Top', short: '+Y', type: 'face', dx: 0, dy: 1, dz: 0, faceDir: 2, oppFace: 3, layer: 1, desc: 'Meets the Bottom (−Y) face of the neighbor directly above' },
  { id: 'face_yn', name: '−Y Bottom', short: '−Y', type: 'face', dx: 0, dy: -1, dz: 0, faceDir: 3, oppFace: 2, layer: -1, desc: 'Meets the Top (+Y) face of the neighbor directly below' },
  { id: 'face_zp', name: '+Z Front', short: '+Z', type: 'face', dx: 0, dy: 0, dz: 1, faceDir: 4, oppFace: 5, layer: 0, desc: 'Meets the Back (−Z) face of the neighbor in front' },
  { id: 'face_zn', name: '−Z Back', short: '−Z', type: 'face', dx: 0, dy: 0, dz: -1, faceDir: 5, oppFace: 4, layer: 0, desc: 'Meets the Front (+Z) face of the neighbor behind' },

  // 12 Edge Neighbors (6..17)
  // Top Layer (dy = 1)
  { id: 'edge_xp_yp', name: '+X +Y Top-Right', short: '+X+Y', type: 'edge', dx: 1, dy: 1, dz: 0, layer: 1, desc: 'Edge neighbor via Right (+X) and Top (+Y)' },
  { id: 'edge_xn_yp', name: '−X +Y Top-Left', short: '−X+Y', type: 'edge', dx: -1, dy: 1, dz: 0, layer: 1, desc: 'Edge neighbor via Left (−X) and Top (+Y)' },
  { id: 'edge_yp_zp', name: '+Y +Z Top-Front', short: '+Y+Z', type: 'edge', dx: 0, dy: 1, dz: 1, layer: 1, desc: 'Edge neighbor via Top (+Y) and Front (+Z)' },
  { id: 'edge_yp_zn', name: '+Y −Z Top-Back', short: '+Y−Z', type: 'edge', dx: 0, dy: 1, dz: -1, layer: 1, desc: 'Edge neighbor via Top (+Y) and Back (−Z)' },

  // Middle Layer (dy = 0)
  { id: 'edge_xp_zp', name: '+X +Z Front-Right', short: '+X+Z', type: 'edge', dx: 1, dy: 0, dz: 1, layer: 0, desc: 'Edge neighbor via Right (+X) and Front (+Z)' },
  { id: 'edge_xp_zn', name: '+X −Z Back-Right', short: '+X−Z', type: 'edge', dx: 1, dy: 0, dz: -1, layer: 0, desc: 'Edge neighbor via Right (+X) and Back (−Z)' },
  { id: 'edge_xn_zp', name: '−X +Z Front-Left', short: '−X+Z', type: 'edge', dx: -1, dy: 0, dz: 1, layer: 0, desc: 'Edge neighbor via Left (−X) and Front (+Z)' },
  { id: 'edge_xn_zn', name: '−X −Z Back-Left', short: '−X−Z', type: 'edge', dx: -1, dy: 0, dz: -1, layer: 0, desc: 'Edge neighbor via Left (−X) and Back (−Z)' },

  // Bottom Layer (dy = -1)
  { id: 'edge_xp_yn', name: '+X −Y Bottom-Right', short: '+X−Y', type: 'edge', dx: 1, dy: -1, dz: 0, layer: -1, desc: 'Edge neighbor via Right (+X) and Bottom (−Y)' },
  { id: 'edge_xn_yn', name: '−X −Y Bottom-Left', short: '−X−Y', type: 'edge', dx: -1, dy: -1, dz: 0, layer: -1, desc: 'Edge neighbor via Left (−X) and Bottom (−Y)' },
  { id: 'edge_yn_zp', name: '−Y +Z Bottom-Front', short: '−Y+Z', type: 'edge', dx: 0, dy: -1, dz: 1, layer: -1, desc: 'Edge neighbor via Bottom (−Y) and Front (+Z)' },
  { id: 'edge_yn_zn', name: '−Y −Z Bottom-Back', short: '−Y−Z', type: 'edge', dx: 0, dy: -1, dz: -1, layer: -1, desc: 'Edge neighbor via Bottom (−Y) and Back (−Z)' },

  // 8 Corner Neighbors (18..25)
  // Top Layer (dy = 1)
  { id: 'corner_xp_yp_zp', name: '+X +Y +Z Top-Front-Right', short: '+X+Y+Z', type: 'corner', dx: 1, dy: 1, dz: 1, layer: 1, desc: 'Corner vertex neighbor via Right, Top, Front' },
  { id: 'corner_xp_yp_zn', name: '+X +Y −Z Top-Back-Right', short: '+X+Y−Z', type: 'corner', dx: 1, dy: 1, dz: -1, layer: 1, desc: 'Corner vertex neighbor via Right, Top, Back' },
  { id: 'corner_xn_yp_zp', name: '−X +Y +Z Top-Front-Left', short: '−X+Y+Z', type: 'corner', dx: -1, dy: 1, dz: 1, layer: 1, desc: 'Corner vertex neighbor via Left, Top, Front' },
  { id: 'corner_xn_yp_zn', name: '−X +Y −Z Top-Back-Left', short: '−X+Y−Z', type: 'corner', dx: -1, dy: 1, dz: -1, layer: 1, desc: 'Corner vertex neighbor via Left, Top, Back' },

  // Bottom Layer (dy = -1)
  { id: 'corner_xp_yn_zp', name: '+X −Y +Z Bottom-Front-Right', short: '+X−Y+Z', type: 'corner', dx: 1, dy: -1, dz: 1, layer: -1, desc: 'Corner vertex neighbor via Right, Bottom, Front' },
  { id: 'corner_xp_yn_zn', name: '+X −Y −Z Bottom-Back-Right', short: '+X−Y−Z', type: 'corner', dx: 1, dy: -1, dz: -1, layer: -1, desc: 'Corner vertex neighbor via Right, Bottom, Back' },
  { id: 'corner_xn_yn_zp', name: '−X −Y +Z Bottom-Front-Left', short: '−X−Y+Z', type: 'corner', dx: -1, dy: -1, dz: 1, layer: -1, desc: 'Corner vertex neighbor via Left, Bottom, Front' },
  { id: 'corner_xn_yn_zn', name: '−X −Y −Z Bottom-Back-Left', short: '−X−Y−Z', type: 'corner', dx: -1, dy: -1, dz: -1, layer: -1, desc: 'Corner vertex neighbor via Left, Bottom, Back' }
];

function makeTextCanvas(text, bg='#166534', fg='#ffffff'){
  const canvas = document.createElement('canvas');
  const tempCtx = canvas.getContext('2d');
  tempCtx.font = 'bold 22px sans-serif';
  const textWidth = tempCtx.measureText(text).width;
  canvas.width = Math.max(256, Math.ceil(textWidth + 40));
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  if(ctx.roundRect){
    ctx.roundRect(4, 4, canvas.width - 8, 56, 12);
  } else {
    ctx.rect(4, 4, canvas.width - 8, 56);
  }
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, 32);
  return canvas;
}

export class ConnectionStudio {
  constructor(container, onSelectSide, onToggleSide){
    this.container = container;
    this.onSelectSide = onSelectSide;
    this.onToggleSide = onToggleSide;
    this.gap = 0.4;
    this.selectedCellIndex = 3; // Default to Bottom (-Y)
    this.filterType = 'all'; // 'all', 'faces', 'edges', 'corners'
    this.hoveredSlot = -1;
    this.interactiveObjects = [];

    // Renderer
    this.renderer = new THREE.WebGLRenderer({antialias:true, preserveDrawingBuffer:true, alpha:true});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1, 2));
    this.renderer.setClearColor(0xf2f7f2, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Scene
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a998c, 1.4));
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
    this.keyLight.position.set(4, 8, 6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.scene.add(this.keyLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.8);
    fillLight.position.set(-6, -4, -5);
    this.scene.add(fillLight);

    // Groups
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.latticeGroup = new THREE.Group();
    this.rootGroup.add(this.latticeGroup);

    this.centerGroup = new THREE.Group();
    this.rootGroup.add(this.centerGroup);

    this.slotsGroup = new THREE.Group();
    this.rootGroup.add(this.slotsGroup);

    // Camera & Orbit Controls
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    this.camera.position.set(0.48, 0.40, 0.60);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0, 0);

    // Raycasting
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.pointerDownPos = null;

    this.setupEvents();
    this.resize();
    this.animate();
  }

  setupEvents(){
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', e => {
      this.pointerDownPos = [e.clientX, e.clientY];
    });

    el.addEventListener('pointerup', e => {
      if(!this.pointerDownPos) return;
      const dist = Math.hypot(e.clientX - this.pointerDownPos[0], e.clientY - this.pointerDownPos[1]);
      if(dist < 6){
        this.handleClick(e);
      }
    });

    el.addEventListener('pointermove', e => {
      const rect = el.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.handleHover();
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  resize(){
    const width = this.container.clientWidth || 600;
    const height = this.container.clientHeight || 450;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  handleHover(){
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, true);
    if(hits.length > 0){
      let obj = hits[0].object;
      while(obj && obj.userData?.slotIndex === undefined && obj.parent) obj = obj.parent;
      if(obj?.userData?.slotIndex !== undefined){
        this.hoveredSlot = obj.userData.slotIndex;
        this.renderer.domElement.style.cursor = 'pointer';
        return;
      }
    }
    this.hoveredSlot = -1;
    this.renderer.domElement.style.cursor = 'default';
  }

  handleClick(e){
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, true);
    if(hits.length > 0){
      let obj = hits[0].object;
      while(obj && obj.userData?.slotIndex === undefined && obj.parent) obj = obj.parent;
      if(obj?.userData?.slotIndex !== undefined){
        const slotIdx = obj.userData.slotIndex;
        this.selectedCellIndex = slotIdx;
        if(this.onSelectSide){
          this.onSelectSide(slotIdx);
        }
        if(this.lastData){
          this.renderScene(this.lastData);
        }
      }
    }
  }

  setSide(cellIdx){
    this.selectedCellIndex = cellIdx;
    if(this.lastData){
      this.renderScene(this.lastData);
    }
  }

  setFilter(filterType){
    this.filterType = filterType;
    if(this.lastData){
      this.renderScene(this.lastData);
    }
  }

  setGap(gapVal){
    this.gap = Math.max(0, Math.min(1.2, gapVal));
    if(this.lastData){
      this.renderScene(this.lastData);
    }
  }

  setSeamformTheme(dark) {
    this.seamformTheme = true;
    this.seamformColors = dark
      ? { selected: 0xe2e8f0, allowed: 0x94a3b8, any: 0x64748b, closed: 0x81818c, blocked: 0xc48e98, grid: 0x666674 }
      : { selected: 0x42424a, allowed: 0x64748b, any: 0x8591a3, closed: 0x73737d, blocked: 0x9c6370, grid: 0x81818c };
    this.renderer.setClearColor(dark ? 0x18191e : 0xf1f2f5, 1);
  }

  fitView(){
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0.48, 0.40, 0.60);
    if (this.seamformTheme && this.lastData) {
      const cellSize = this.lastData.project.grid.size || 0.1;
      const radius = Math.sqrt(3) * cellSize * (1.65 + this.gap);
      const verticalHalfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
      const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * this.camera.aspect);
      const distance = radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov));
      this.camera.position.setLength(distance);
      this.camera.near = Math.max(0.0001, cellSize / 100);
      this.camera.far = distance + radius * 10;
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  update(project, centerModId){
    this.lastData = {project, centerModId};
    this.renderScene(this.lastData);
  }

  renderScene({project, centerModId}){
    this.interactiveObjects = [];

    // Clear previous
    while(this.latticeGroup.children.length > 0){
      const c = this.latticeGroup.children.pop();
      c.geometry?.dispose();
    }
    while(this.centerGroup.children.length > 0){
      const c = this.centerGroup.children.pop();
      c.geometry?.dispose();
    }
    while(this.slotsGroup.children.length > 0){
      const c = this.slotsGroup.children.pop();
      c.traverse(node => {
        if(node.geometry) node.geometry.dispose();
        if(node.material?.map) node.material.map.dispose();
      });
    }

    const centerMod = project.modules.find(m => m.id === centerModId) || project.modules[0];
    if(!centerMod) return;

    const cellSize = project.grid.size || 0.1;

    // 1. Build the 3x3x3 Cube Lattice Wireframe
    const cube3Extent = cellSize * 3;
    const outerBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(cube3Extent, cube3Extent, cube3Extent)),
      new THREE.LineBasicMaterial({color: this.seamformColors?.grid ?? 0x86a994, transparent: true, opacity: 0.32, linewidth: 2})
    );
    this.latticeGroup.add(outerBox);

    // 27 cell subtle wireframe boundaries
    const cellEdgesGeom = new THREE.EdgesGeometry(new THREE.BoxGeometry(cellSize, cellSize, cellSize));
    const subtleMat = new THREE.LineBasicMaterial({color: this.seamformColors?.grid ?? 0xb5ccbd, transparent: true, opacity: 0.12});
    for(let xi = -1; xi <= 1; xi++){
      for(let yi = -1; yi <= 1; yi++){
        for(let zi = -1; zi <= 1; zi++){
          if(xi === 0 && yi === 0 && zi === 0) continue; // Center
          const edgeMesh = new THREE.LineSegments(cellEdgesGeom, subtleMat);
          edgeMesh.position.set(xi * cellSize, yi * cellSize, zi * cellSize);
          this.latticeGroup.add(edgeMesh);
        }
      }
    }

    // 2. Render Center Module (alone in the center of the 3x3x3 cube)
    const centerGeom = moduleGeometry(centerMod) || new THREE.BoxGeometry(cellSize * 0.8, cellSize * 0.8, cellSize * 0.8);
    const centerScale = getModuleScaleFactor(centerMod, cellSize);
    const centerMat = new THREE.MeshStandardMaterial({
      color: centerMod.color || '#3b82f6',
      roughness: 0.5,
      metalness: 0.15
    });
    const centerMesh = new THREE.Mesh(centerGeom, centerMat);
    centerMesh.scale.setScalar(centerScale);
    if(centerMod.fixedTurn){
      centerMesh.rotation.y = centerMod.fixedTurn * Math.PI / 2;
    }
    centerMesh.castShadow = true;
    centerMesh.receiveShadow = true;
    this.centerGroup.add(centerMesh);

    // Center cell bounding box (emphasized)
    const centerBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(cellSize, cellSize, cellSize)),
      new THREE.LineBasicMaterial({color: this.seamformColors?.selected ?? 0x1e623b, linewidth: 2, transparent: true, opacity: 0.75})
    );
    this.centerGroup.add(centerBox);

    // 3. Render the 26 Surrounding Cells (Faces, Edges, Corners)
    const pairs = project.socketPairs || [];
    const match = (a, b) => a === b || a === '*' || b === '*' || pairs.some(p => (p.a === a && p.b === b) || (p.a === b && p.b === a));
    const surroundingRules = project.surroundingRules?.[centerMod.id] || {};

    SURROUNDING_CELLS.forEach((cell, cellIdx) => {
      // Check filter
      const matchesFilter = this.filterType === 'all' ||
        (this.filterType === 'faces' && cell.type === 'face') ||
        (this.filterType === 'edges' && cell.type === 'edge') ||
        (this.filterType === 'corners' && cell.type === 'corner');

      if(!matchesFilter) return;

      const isSelected = cellIdx === this.selectedCellIndex;
      let isWall = false;
      let isAny = false;
      let canConnect = false;
      let allowedModules = [];

      if(cell.type === 'face'){
        const socket = centerMod.sockets[cell.faceDir] || '0';
        isWall = socket === '0';
        isAny = socket === '*';

        allowedModules = project.modules.filter(m => {
          if(isWall) return false;
          const targetSock = m.sockets[cell.oppFace] || '0';
          const socketMatches = match(socket, targetSock) && targetSock !== '0';
          const isBlocked = (project.blocked || []).some(r =>
            (r.a === centerMod.id && r.b === m.id && (r.dir === -1 || r.dir === cell.faceDir)) ||
            (r.a === m.id && r.b === centerMod.id && (r.dir === -1 || r.dir === cell.oppFace))
          );
          return !isBlocked && (isAny || socketMatches);
        });

        canConnect = allowedModules.length > 0 || isAny;
      } else {
        // Edge or Corner cell rule
        const rule = surroundingRules[cell.id];
        if(!rule || rule.mode === 'any'){
          isAny = true;
          canConnect = true;
          allowedModules = project.modules.filter(m => m.enabled);
        } else if(rule.mode === 'void'){
          canConnect = true;
          allowedModules = project.modules.filter(m => m.kind === 'void');
        } else if(rule.mode === 'blocked'){
          isWall = true;
          canConnect = false;
          allowedModules = [];
        } else if(rule.mode === 'custom'){
          allowedModules = project.modules.filter(m => (rule.allowedModules || []).includes(m.id));
          canConnect = allowedModules.length > 0;
        }
      }

      // Position tile along 3D offset with explosion gap
      const dist = cellSize * (1.0 + this.gap);
      const posX = cell.dx * dist;
      const posY = cell.dy * dist;
      const posZ = cell.dz * dist;

      const tileGroup = new THREE.Group();
      tileGroup.position.set(posX, posY, posZ);
      tileGroup.userData = {slotIndex: cellIdx};

      // 3D Translucent Cell Box
      let boxColor = isSelected ? 0x10b981 : isAny ? 0x3b82f6 : canConnect ? 0x22c55e : isWall ? 0x9ca3af : 0xef4444;
      if(!isSelected && cell.type === 'corner') boxColor = canConnect ? 0x14b8a6 : boxColor;
      if(!isSelected && cell.type === 'edge') boxColor = canConnect ? 0x059669 : boxColor;

      const status = isWall ? 'closed' : isAny ? 'any' : canConnect ? 'allowed' : 'blocked';
      if (this.seamformColors) boxColor = this.seamformColors[isSelected ? 'selected' : status];

      const boxOpacity = isSelected ? 0.40 : canConnect ? 0.22 : isWall ? 0.08 : 0.12;
      const cellBoxGeom = new THREE.BoxGeometry(cellSize, cellSize, cellSize);
      const cellBoxMat = new THREE.MeshBasicMaterial({
        color: boxColor,
        transparent: true,
        opacity: boxOpacity,
        depthWrite: false
      });
      const cellBoxMesh = new THREE.Mesh(cellBoxGeom, cellBoxMat);
      cellBoxMesh.userData = {slotIndex: cellIdx};
      tileGroup.add(cellBoxMesh);

      // Cell Outline
      const cellEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(cellBoxGeom),
        new THREE.LineBasicMaterial({
          color: this.seamformColors ? boxColor : isSelected ? 0x059669 : boxColor,
          linewidth: isSelected ? 3 : 1,
          transparent: true,
          opacity: isSelected ? 0.95 : cell.type === 'face' ? 0.5 : 0.35
        })
      );
      cellEdges.userData = {slotIndex: cellIdx};
      tileGroup.add(cellEdges);

      // Render 3D preview mesh ONLY of explicitly allowed modules (never randomly insert other library meshes)
      if(canConnect && allowedModules.length > 0){
        const previewMod = this.seamformTheme
          ? allowedModules.find(module => module.enabled && module.kind !== 'void') ||
            allowedModules.find(module => module.kind !== 'void')
          : allowedModules[0];
        if(previewMod){
          const prevGeom = moduleGeometry(previewMod) || new THREE.BoxGeometry(cellSize * 0.72, cellSize * 0.72, cellSize * 0.72);
          const prevScale = getModuleScaleFactor(previewMod, cellSize);
          const prevMat = new THREE.MeshStandardMaterial({
            color: previewMod.color || '#10b981',
            roughness: 0.6,
            metalness: 0.1,
            transparent: !this.seamformTheme && (allowedModules.length > 1 || isAny),
            opacity: isAny ? 0.60 : allowedModules.length > 1 ? 0.70 : 0.90
          });
          const prevMesh = new THREE.Mesh(prevGeom, prevMat);
          prevMesh.scale.setScalar(prevScale);
          if(previewMod.fixedTurn){
            prevMesh.rotation.y = previewMod.fixedTurn * Math.PI / 2;
          }
          prevMesh.userData = {slotIndex: cellIdx};
          tileGroup.add(prevMesh);
        }
      }

      // 3D Connection Bridge/Strut between Center and Surrounding Cell
      if(this.gap > 0.08){
        const centerOffsetScale = cell.type === 'face' ? 0.5 : 0.44;
        const centerPos = new THREE.Vector3(cell.dx * cellSize * centerOffsetScale, cell.dy * cellSize * centerOffsetScale, cell.dz * cellSize * centerOffsetScale);
        const tileOffsetScale = cell.type === 'face' ? 0.5 : 0.44;
        const tileFacePos = new THREE.Vector3(posX - cell.dx * cellSize * tileOffsetScale, posY - cell.dy * cellSize * tileOffsetScale, posZ - cell.dz * cellSize * tileOffsetScale);
        const midPoint = new THREE.Vector3().addVectors(centerPos, tileFacePos).multiplyScalar(0.5);
        const gapLength = centerPos.distanceTo(tileFacePos);

        const strutRadius = cell.type === 'face' ? cellSize * 0.065 : cell.type === 'edge' ? cellSize * 0.038 : cellSize * 0.03;
        const cylGeom = new THREE.CylinderGeometry(strutRadius, strutRadius, gapLength, 10);
        const dirVec = new THREE.Vector3(cell.dx, cell.dy, cell.dz).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec);
        cylGeom.applyQuaternion(quat);

        const cylMat = new THREE.MeshStandardMaterial({
          color: boxColor,
          emissive: this.seamformColors ? 0x000000 : isSelected ? 0x059669 : isAny ? 0x1d4ed8 : canConnect ? 0x15803d : 0x000000,
          roughness: 0.4
        });
        const cylMesh = new THREE.Mesh(cylGeom, cylMat);
        cylMesh.position.copy(midPoint);
        cylMesh.userData = {slotIndex: cellIdx};
        this.slotsGroup.add(cylMesh);
      }

      // 3D Floating Label Badge
      let badgeLabel = cell.short;
      if(isWall) badgeLabel += ' (0·Closed)';
      else if(isAny) badgeLabel += ' (*·Any)';
      else if(allowedModules.length > 0) badgeLabel += ` (${allowedModules.map(m=>m.name).join(', ')})`;
      else badgeLabel += ' (Blocked)';

      const badgeBg = this.seamformColors
        ? (isSelected ? '#25262d' : status === 'blocked' ? '#77545f' : '#454751')
        : isSelected ? '#059669' : isAny ? '#2563eb' : canConnect ? (cell.type === 'face' ? '#15803d' : '#0f766e') : isWall ? '#4b5563' : '#b91c1c';
      if (this.seamformTheme) {
        const icon = isWall ? '■' : isAny ? '✦' : canConnect ? '●' : '×';
        badgeLabel = icon + ' ' + cell.short;
      }
      const badgeCanvas = makeTextCanvas(badgeLabel, badgeBg);
      const texture = new THREE.CanvasTexture(badgeCanvas);
      const spriteMat = new THREE.SpriteMaterial({map: texture, depthTest: false, depthWrite: false, transparent: true});
      const sprite = new THREE.Sprite(spriteMat);
      const spriteH = cellSize * (this.seamformTheme ? 0.25 : 0.34);
      const spriteW = (badgeCanvas.width / 64) * spriteH;
      sprite.scale.set(spriteW, spriteH, 1);
      sprite.position.set(posX, posY + cellSize * 0.65, posZ);
      sprite.userData = {slotIndex: cellIdx};
      this.slotsGroup.add(sprite);

      this.slotsGroup.add(tileGroup);
      this.interactiveObjects.push(cellBoxMesh, cellEdges, tileGroup, sprite);
    });
  }

  animate(){
    requestAnimationFrame(() => this.animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(){
    if(this.resizeObserver){
      this.resizeObserver.disconnect();
    }
    this.renderer.dispose();
  }
}
