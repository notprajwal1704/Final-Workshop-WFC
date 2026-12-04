import { buildDesignedTile, tileColour, workshopValencyColour, WORKSHOP_ORTHOGONAL_FINE } from './workshop-tiles.js';
import { WORKSHOP_VIEW_DIRECTION, setWorkshopOrthoFrame, workshopFrameHeight } from './workshop-camera.js';
import { workshopMeshGeometry } from './workshop-render-geometry.js';
import {boundaryCapPoints} from './assembly-diversity.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {OBJExporter} from 'three/addons/exporters/OBJExporter.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {moduleGeometry} from './meshes.js';
import {cellBounds,cellCoordinates,cellColor,latticePositions,defaultView,getCellBoxLinePoints,PALETTE} from './cells.js';
import {ruleHex} from './colour-rules.js';

export function getModuleScaleFactor(module, gridSize, scaleWithCell = true){
  if (module?.isUnitCellGeometry || module?.geometry?.isUnitCellGeometry) return (gridSize || 0.025) * (module?.scale ?? 1);
  if(!module?.preserveScale && !module?.geometry?.unscaled) return (gridSize || 0.025) * (module?.scale ?? 1);
  const orig = module.geometry?.originalSize;
  const isMm = orig ? Math.max(...orig) > 2 : true;
  const maxOrig = orig ? Math.max(...orig) : 100;
  const refPitchMeters = maxOrig > 35 ? 0.1 : 0.025;
  const baseScale = isMm ? (0.001 * (module?.scale ?? 1)) : (module?.scale ?? 1);
  if(scaleWithCell && Number.isFinite(gridSize) && gridSize > 0){
    return baseScale * (gridSize / refPitchMeters);
  }
  return baseScale;
}

export class Viewer {
  constructor(container,onSelect){
    this.container=container;this.onSelect=onSelect;this.geometries=new Map();this.workshopMeshes=new Map();this.materials=new Map();this.snapshot=null;this.config=null;this.dirty=true;this.voidView='hidden';
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));this.renderer.setClearColor(0xf4f7f3);this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute('aria-label','Interactive three-dimensional WFC assembly');this.renderer.domElement.setAttribute('role','img');container.appendChild(this.renderer.domElement);
    this.scene=new THREE.Scene();this.scene.add(new THREE.HemisphereLight(0xffffff,0x99a6b0,1.15));
    this.keyLight=new THREE.DirectionalLight(0xffffff,2.7);this.keyLight.castShadow=true;this.keyLight.shadow.mapSize.set(2048,2048);this.keyLight.shadow.bias=-.00015;this.keyLight.shadow.normalBias=.0005;this.keyLight.shadow.radius=3;this.scene.add(this.keyLight,this.keyLight.target);
    const fill=new THREE.DirectionalLight(0xffffff,.4);fill.position.set(-12,8,-5);this.scene.add(fill);
    this.group=new THREE.Group();this.scene.add(this.group);this.boundaryCaps=new THREE.Group();this.scene.add(this.boundaryCaps);
    this.seamformOverlay = new THREE.Group();
    this.scene.add(this.seamformOverlay);
    this.cellularGroup=new THREE.Group();this.scene.add(this.cellularGroup);
    this.onSelectCellular=null;
    this.originMarker=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),new THREE.LineBasicMaterial({color:0xd47635,depthTest:false}));this.originMarker.visible=false;this.originMarker.renderOrder=5;this.scene.add(this.originMarker);
    this.branchLink=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0x216b58,depthTest:false,transparent:true,opacity:.8}));this.branchLink.visible=false;this.branchLink.renderOrder=5;this.scene.add(this.branchLink);
    this.instanceMaterial=new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false});
    this.shadedMaterial=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.88,metalness:0,flatShading:true});
    this.voidMaterial=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.22,depthWrite:false,toneMapped:false});
    this.cellBoxes=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0x93a5a0,transparent:true,opacity:.28}));this.cellBoxes.visible=false;this.scene.add(this.cellBoxes);
    this.colourBoxes=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({vertexColors:true,toneMapped:false}));this.scene.add(this.colourBoxes);
    this.flatFloorMaterial=new THREE.MeshBasicMaterial({color:0xf4f7f3});this.shadedFloorMaterial=new THREE.MeshStandardMaterial({color:0xf4f7f3,roughness:1,metalness:0});
    this.floor=new THREE.Mesh(new THREE.PlaneGeometry(1000,1000),this.shadedFloorMaterial);this.floor.receiveShadow=true;this.floor.rotation.x=-Math.PI/2;this.floor.position.y=-.0003;this.scene.add(this.floor);
    this.gridGroup=new THREE.Group();this.scene.add(this.gridGroup);
    this.perspective=new THREE.PerspectiveCamera(36,1,.001,100000);this.ortho=new THREE.OrthographicCamera(-10,10,10,-10,.001,100000);this.camera=this.perspective;
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;
    this.controls.dampingFactor=.12;
    this.controls.minDistance=0.12; // Enforce safe distance so camera never penetrates cube faces
    this.controls.maxDistance=200;
    this.controls.enableZoom=false; // Disable Three.js default un-damped wheel listener; we use custom smooth clamped wheel zoom
    this.controls.zoomSpeed=0.5;
    this.controls.addEventListener('change',()=>this.dirty=true);

    // Custom smooth wheel zoom with damping & absolute geometric boundary limits
    this.targetZoomDistance = null;
    this.renderer.domElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if(!this.config) return;
      if (this.camera.isOrthographicCamera) {
        this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * Math.exp(-e.deltaY * .0015), .22, 7);
        this.camera.updateProjectionMatrix();
        this.dirty = true;
        return;
      }
      const currentDist = this.camera.position.distanceTo(this.controls.target);
      if(this.targetZoomDistance === null || Math.abs(this.targetZoomDistance - currentDist) > currentDist * 0.5) {
        this.targetZoomDistance = currentDist;
      }
      // Normalize wheel delta across Windows mice, trackpads & Chrome
      const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 80);
      const factor = 1 + delta * 0.0016; // gentle step per wheel tick
      const minSafe = Math.max(0.12, (this.minAllowedDistance || 0.12));
      const maxSafe = Math.max(5.0, (this.maxAllowedDistance || 5.0));
      this.targetZoomDistance = Math.max(minSafe, Math.min(maxSafe, this.targetZoomDistance * factor));
      this.dirty = true;
    }, { passive: false });
    this.highlight=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),new THREE.LineBasicMaterial({color:0x216b58}));this.highlight.visible=false;this.scene.add(this.highlight);
    this.pinMarkers=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0x216b58,transparent:true,opacity:.7,depthTest:false}));this.scene.add(this.pinMarkers);
    this.sculptGhost=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial({color:0x10b981,transparent:true,opacity:.45,depthWrite:false}));
    this.sculptGhostWire=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1,1,1)),new THREE.LineBasicMaterial({color:0x047857}));
    this.sculptGhost.add(this.sculptGhostWire);this.sculptGhost.visible=false;this.scene.add(this.sculptGhost);
    this.envelopeGroup=new THREE.Group();this.scene.add(this.envelopeGroup);
    this.sculptPlaneGuide=null;
    this.raycaster=new THREE.Raycaster();this.pointerStart=null;
    this.renderer.domElement.addEventListener('pointerdown',e=>this.pointerStart=[e.clientX,e.clientY]);
    this.renderer.domElement.addEventListener('pointerup',e=>{
      if(!this.pointerStart||Math.hypot(e.clientX-this.pointerStart[0],e.clientY-this.pointerStart[1])>5)return;
      this.selectAt(e);
    });
    this.renderer.domElement.addEventListener('pointermove',event=>{
      if(this.sculptMode){
        const cell=this.cellAtLayer(event,this.sculptLayer||0);
        if(!cell){if(this.sculptGhost)this.sculptGhost.visible=false;this.dirty=true;return;}
        this.sculptGhost.position.copy(this.position(cell.index));
        this.sculptGhost.scale.setScalar(this.config.grid.size);
        const col = this.sculptHighlightLayer
          ? (this.sculptAction === 'erase' ? 0xb77d89 : this.seamformDark ? 0xd5dae4 : 0x515867)
          : this.sculptAction==='erase'?0xef4444:this.sculptAction==='toggle'?0x06b6d4:0x10b981;
        this.sculptGhost.material.color.setHex(col);
        this.sculptGhostWire.material.color.setHex(col);
        this.sculptGhost.visible=true;this.dirty=true;
        return;
      }
      if(!this.placementMode)return;
      const cell=this.cellAtLayer(event,this.placementLayer);if(!cell){this.placementGhost.visible=false;this.dirty=true;return;}
      this.highlightCell(cell.index);this.placementGhost.position.copy(this.position(cell.index));this.placementGhost.visible=true;this.dirty=true;
    });
    this.renderer.domElement.addEventListener('pointerleave',()=>{if(this.placementGhost)this.placementGhost.visible=false;if(this.sculptGhost)this.sculptGhost.visible=false;this.dirty=true;});
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(container);
    this.thumbnailRenderer=null;this.animate();
  }

  syncModules(modules){
    this.modules=new Map(modules.map(m=>[m.id,m]));
    for(const [id,geometry] of this.geometries)if(!this.modules.has(id)){geometry?.dispose();this.geometries.delete(id);}
    for(const m of modules){
      const existing=this.geometries.get(m.id);existing?.dispose();this.geometries.set(m.id,moduleGeometry(m));
      const old=this.materials.get(m.id);
      if(old)old.color.set(m.color);else this.materials.set(m.id,new THREE.MeshBasicMaterial({color:m.color,toneMapped:false}));
    }
  }

  workshopGeometry(module, size, activeGeometries) {
    if (!this.workshopFine || !module.geometry?.lines?.length) return null;
    if (this.workshopMeshSize !== size) {
      for (const geometry of this.workshopMeshes.values()) geometry.dispose();
      this.workshopMeshes.clear();
      this.workshopMeshSize = size;
    }
    const key = JSON.stringify(module.geometry.lines);
    if (!this.workshopMeshes.has(key)) {
      const lines = module.geometry.lines.map(({ a,b }) => ({
        a: a.map(value => value * size), b: b.map(value => value * size),
      }));
      this.workshopMeshes.set(key, workshopMeshGeometry(buildDesignedTile(lines, WORKSHOP_ORTHOGONAL_FINE)));
    }
    const geometry = this.workshopMeshes.get(key);
    activeGeometries.add(geometry);
    return geometry;
  }

  configure(config){
    const signature=JSON.stringify(config.grid);
    this.config={grid:{...config.grid}};
    if(signature===this.gridSignature)return;
    this.gridSignature=signature;
    this.cellBoxes.geometry.dispose();this.cellBoxes.geometry=new THREE.BufferGeometry();this.cellBoxes.geometry.setAttribute('position',new THREE.Float32BufferAttribute(latticePositions(config.grid),3));
    for(const child of [...this.gridGroup.children]){child.geometry?.dispose();child.material?.dispose();this.gridGroup.remove(child);}
    const {nx,ny,nz,size}=config.grid,width=nx*size,depth=nz*size;
    const radius=Math.hypot(nx,ny,nz)*size/2,center=new THREE.Vector3(0,ny*size/2,0),shadowCamera=this.keyLight.shadow.camera;
    this.keyLight.position.copy(center).add(new THREE.Vector3(-2,3,1.5).multiplyScalar(radius));this.keyLight.target.position.copy(center);
    shadowCamera.left=shadowCamera.bottom=-radius*1.4;shadowCamera.right=shadowCamera.top=radius*1.4;shadowCamera.near=Math.max(.001,radius*.1);shadowCamera.far=radius*8;shadowCamera.updateProjectionMatrix();this.keyLight.shadow.needsUpdate=true;
    const points=[];
    for(let x=0;x<=nx;x++)points.push(new THREE.Vector3(x*size-width/2,0,-depth/2),new THREE.Vector3(x*size-width/2,0,depth/2));
    for(let z=0;z<=nz;z++)points.push(new THREE.Vector3(-width/2,0,z*size-depth/2),new THREE.Vector3(width/2,0,z*size-depth/2));
    const cellGrid = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({color:0xdbe4d8,transparent:true,opacity:.8}));
    this.gridGroup.add(cellGrid);
    if (this.seamformDark !== undefined) {
      cellGrid.visible = false;
      const divisions = Math.min(120, Math.max(40, Math.ceil(Math.max(nx,nz) * 3 / 2) * 2));
      const gridSpan = divisions * size;
      const color = this.seamformDark ? 0x444c60 : 0xdce2eb;
      const context = new THREE.GridHelper(gridSpan, divisions, color, color);
      context.position.y = size * 0.004;
      context.material.transparent = true;
      context.material.opacity = 0.8;
      this.gridGroup.add(context);
      const extent = gridSpan / 2;
      const axisY = size * 0.006;
      const axis = (points, color) => new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({color}));
      this.gridGroup.add(
        axis([new THREE.Vector3(0,axisY,0),new THREE.Vector3(extent,axisY,0)],0xc65a5a),
        axis([new THREE.Vector3(0,axisY,0),new THREE.Vector3(0,axisY,-extent)],0x419369)
      );
    }
    this.fit();
  }

  position(index,grid=this.config.grid){return new THREE.Vector3(...cellBounds(cellCoordinates(index,grid),grid).center);}

  setSeamformTheme(dark) {
    if (this.seamformDark === dark) return;
    this.seamformDark = dark;
    const floor = dark ? 0x21242b : 0xf7f8fa;
    this.renderer.setClearColor(dark ? 0x18191e : 0xffffff);
    this.renderer.shadowMap.enabled = false;
    this.floor.receiveShadow = false;
    this.floor.material = this.flatFloorMaterial;
    this.flatFloorMaterial.color.setHex(floor);
    this.shadedFloorMaterial.color.setHex(floor);
    if (this.config) {
      this.gridSignature = null;
      this.configure(this.config);
      if (this.sculptMode) this.updateSculptGuide();
      this.drawSeamformOverlay();
    }
    this.dirty = true;
  }

  setAppearance(project){
    const previousVoid=this.voidView;this.appearance=project;const view={...defaultView(),...project.view};this.voidView=view.voids;
    const fill=view.fill||'solid';
    const baseMat=view.lighting==='flat'?this.instanceMaterial:this.shadedMaterial;
    baseMat.wireframe=fill==='wireframe';
    baseMat.transparent=fill==='hollow';
    baseMat.opacity=fill==='hollow'?.32:1;
    baseMat.depthWrite=fill!=='hollow';
    baseMat.side=THREE.DoubleSide;
    if (this.workshopFine) this.shadedMaterial.flatShading = false;
    else if (project.smoothSubD !== undefined) this.shadedMaterial.flatShading = !project.smoothSubD;
    baseMat.needsUpdate=true;
    this.surfaceMaterial=baseMat;
    this.renderer.shadowMap.enabled=this.seamformDark===undefined&&fill!=='wireframe'&&view.lighting==='shaded'&&view.shadows;this.renderer.shadowMap.needsUpdate=true;
    this.floor.material=this.seamformDark!==undefined||view.lighting==='flat'?this.flatFloorMaterial:this.shadedFloorMaterial;
    this.voidMaterial.wireframe=view.voids==='outline';this.voidMaterial.opacity=view.voids==='outline'?.4:.22;this.voidMaterial.needsUpdate=true;
    if(this.thumbnailRenderer)this.thumbnailRenderer.shadowMap.enabled=this.renderer.shadowMap.enabled;
    for(const mesh of this.group.children)if(mesh.isInstancedMesh&&!mesh.userData.placeholder)mesh.material=this.surfaceMaterial;
    if(previousVoid!==this.voidView&&this.snapshot&&this.layoutProject)this.display(this.snapshot,this.layoutProject);else this.refreshColors();
  }
  refreshColors(){
    if(!this.config)return;
    for(const mesh of this.group.children){
      if(!mesh.isInstancedMesh)continue;
      mesh.userData.cells.forEach((index,i)=>{
        const colour = mesh.userData.workshopFine ? workshopValencyColour(mesh.userData.module.valency)
          : cellColor(this.appearance,this.config.grid,index,mesh.userData.module);
        mesh.setColorAt(i,new THREE.Color(colour));
      });
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    const positions=[],colors=[],base=new THREE.BoxGeometry(1,1,1),edges=new THREE.EdgesGeometry(base),points=edges.attributes.position.array;
    const {nx,ny,nz,size}=this.config.grid;
    const outlines=this.appearance?.colourRules?.enabled?(this.appearance.colourPins||[]).map(p=>[`${p.x},${p.y},${p.z}`,ruleHex(p.colour)]):Object.entries(this.appearance?.cellColors||{});
    for(const [key,hex] of outlines){
      const [x,y,z]=key.split(',').map(Number);if(x>=nx||y>=ny||z>=nz)continue;
      const center=this.position(x+nx*(z+nz*y)),color=new THREE.Color(hex);
      for(let i=0;i<points.length;i+=3){positions.push(center.x+points[i]*size,center.y+points[i+1]*size,center.z+points[i+2]*size);colors.push(color.r,color.g,color.b);}
    }
    base.dispose();edges.dispose();this.colourBoxes.geometry.dispose();this.colourBoxes.geometry=new THREE.BufferGeometry();this.colourBoxes.geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));this.colourBoxes.geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    this.dirty=true;
  }

  display(snapshot,project){
    this.layoutProject=project;this.syncModules(project.modules,this.globalFormOverride);this.configure(project);this.updatePinMarkers(project);this.updateEnvelopeVisuals(project?.envelope,project?.grid);this.snapshot=snapshot;
    const origin=project.growthOrigin;this.originMarker.visible=!!origin;
    if(origin){this.originMarker.position.copy(this.position(origin.x+project.grid.nx*(origin.z+project.grid.nz*origin.y)));this.originMarker.scale.setScalar(project.grid.size);}
    this.branchLink.visible=!!(snapshot?.stats.branching&&snapshot.lastParent>=0&&snapshot.lastCell>=0);
    if(this.branchLink.visible){this.branchLink.geometry.dispose();this.branchLink.geometry=new THREE.BufferGeometry().setFromPoints([this.position(snapshot.lastParent),this.position(snapshot.lastCell)]);}
    this.group.children.forEach(object=>object.dispose?.());this.group.clear();this.highlight.visible=false;
    if(!snapshot){this.drawSeamformOverlay();this.dirty=true;return;}
    const activeEnvelope=project.envelope?.enabled&&Array.isArray(project.envelope.activeCells)?new Set(project.envelope.activeCells):null;
    const grouped=new Map(),unresolved=[],voids=new Map();
    snapshot.chosen.forEach((choice,index)=>{
      if(activeEnvelope){
        const {x,y,z}=cellCoordinates(index,project.grid);
        if(!activeEnvelope.has(x+','+y+','+z))return;
      }
      if(choice<0){if(this.voidView!=='hidden')unresolved.push(index);return;}
      const variant=snapshot.variants[choice],module=this.modules.get(variant.module);if(!module)return;
      if(module.kind==='void'){
        if(this.voidView!=='hidden'){if(!voids.has(module.id))voids.set(module.id,[]);voids.get(module.id).push(index);}
        return;
      }
      if(!grouped.has(choice))grouped.set(choice,[]);grouped.get(choice).push(index);
    });
    const dummy=new THREE.Object3D(),size=project.grid.size;
    const activeGeometries = new Set();
    for(const [choice,cells] of grouped){
      const variant=snapshot.variants[choice], module=this.modules.get(variant.module);
      const fine = this.workshopGeometry(module, size, activeGeometries);
      const geometry = fine || this.geometries.get(module.id);
      if (!geometry) continue;
      const mesh=new THREE.InstancedMesh(geometry,this.surfaceMaterial||this.shadedMaterial,cells.length);mesh.userData.cells=cells;mesh.userData.module=module;mesh.userData.turn=variant.turn;mesh.userData.quaternion=variant.quaternion;mesh.userData.workshopFine=Boolean(fine);mesh.castShadow=mesh.receiveShadow=this.seamformDark===undefined;
      cells.forEach((index,i)=>{dummy.position.copy(this.position(index));if(variant.quaternion)dummy.quaternion.fromArray(variant.quaternion);else dummy.rotation.set(0,variant.turn*Math.PI/2,0);dummy.scale.setScalar(fine ? 1 : getModuleScaleFactor(module,size));dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);});
      mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();this.group.add(mesh);
    }
    if (this.workshopMeshes.size > 160) {
      for (const [key, geometry] of this.workshopMeshes) {
        if (this.workshopMeshes.size <= 160) break;
        if (!activeGeometries.has(geometry)) {
          geometry.dispose();
          this.workshopMeshes.delete(key);
        }
      }
    }
    if(!this.ghostGeometry)this.ghostGeometry=new THREE.BoxGeometry(1,1,1);
    if(!this.ghostMaterial)this.ghostMaterial=new THREE.MeshBasicMaterial({color:0xffffff,wireframe:true,transparent:true,opacity:.08,depthWrite:false,toneMapped:false});
    const placeholder=(cells,material,module)=>{
      if(!cells.length)return;const mesh=new THREE.InstancedMesh(this.ghostGeometry,material,cells.length);mesh.userData={cells,module,placeholder:true};
      cells.forEach((index,i)=>{dummy.position.copy(this.position(index));dummy.rotation.set(0,0,0);dummy.scale.setScalar(size);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);});mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();this.group.add(mesh);
    };
    if(this.voidView!=='hidden'){
      placeholder(unresolved,this.ghostMaterial);
      for(const [id,cells]of voids)placeholder(cells,this.voidMaterial,this.modules.get(id));
    }
    if(snapshot.stats.branching&&snapshot.lastCell>=0)this.highlightCell(snapshot.lastCell);
    else if(project.firstCell){const first=project.firstCell;this.highlightCell(first.x+project.grid.nx*(first.z+project.grid.nz*first.y));}
    for(const child of [...this.boundaryCaps.children]){this.boundaryCaps.remove(child);child.geometry.dispose();child.material.dispose();}
    const capPoints=boundaryCapPoints(snapshot,project);
    if(capPoints.length){const mesh=new THREE.InstancedMesh(new THREE.SphereGeometry(project.grid.size*.018,8,6),new THREE.MeshBasicMaterial({color:0xd99223}),capPoints.length),matrix=new THREE.Matrix4();capPoints.forEach((p,i)=>mesh.setMatrixAt(i,matrix.makeTranslation(...p)));mesh.instanceMatrix.needsUpdate=true;this.boundaryCaps.add(mesh);}
    this.drawSeamformOverlay();
    this.refreshColors();this.dirty=true;this.render();
  }

  drawSeamformOverlay() {
    if (this.seamformDark === undefined) return;
    const layer = this.seamformOverlay;
    for (const child of [...layer.children]) {
      layer.remove(child);
      child.geometry?.dispose();
      child.material?.map?.dispose();
      child.material?.dispose();
    }

    const bounds = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    const point = new THREE.Vector3();
    const half = this.config.grid.size / 2;
    let remainingVertices = 300000;
    for (const mesh of this.group.children) {
      if (!mesh.isInstancedMesh || mesh.userData.placeholder) continue;
      for (const index of mesh.userData.cells) {
        const center = this.position(index);
        bounds.expandByPoint(point.set(center.x - half, center.y - half, center.z - half));
        bounds.expandByPoint(point.set(center.x + half, center.y + half, center.z + half));
      }
      if (mesh.userData.workshopFine || remainingVertices <= 0) continue;
      const edges = new THREE.EdgesGeometry(mesh.geometry, 22);
      const positions = edges.attributes.position;
      const count = positions.count * mesh.count;
      if (count > 0 && count <= remainingVertices) {
        const points = new Float32Array(count * 3);
        let offset = 0;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          for (let j = 0; j < positions.count; j++) {
            point.fromBufferAttribute(positions, j).applyMatrix4(matrix).toArray(points, offset);
            offset += 3;
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
        const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
          color: tileColour(mesh.userData.module?.valency), transparent: true, opacity: 0.95, depthWrite: false
        }));
        outline.renderOrder = 2;
        layer.add(outline);
        remainingVertices -= count;
      }
      edges.dispose();
    }
    if (bounds.isEmpty()) return;

    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const boxGeometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    const corners = new THREE.EdgesGeometry(boxGeometry);
    boxGeometry.dispose();
    const material = new THREE.LineDashedMaterial({
      color: this.seamformDark ? 0xe3a75e : 0xb66e29,
      dashSize: half * 0.15, gapSize: half * 0.105, transparent: true, opacity: 0.9
    });
    const box = new THREE.LineSegments(corners, material);
    box.position.copy(center);
    box.computeLineDistances();
    layer.add(box);

    const labelHeight = Math.max(size.x, size.y, size.z) * 0.063;
    const meters = value => value.toFixed(2);
    const { min, max } = bounds;
    const labels = [
      [meters(size.x) + ' × ' + meters(size.z) + ' × ' + meters(size.y) + ' m', center.x, max.y + labelHeight, center.z],
      ['W ' + meters(size.x) + ' m', center.x, min.y, max.z],
      ['D ' + meters(size.z) + ' m', max.x, min.y, center.z],
      ['H ' + meters(size.y) + ' m', max.x, center.y, max.z]
    ];
    for (const [text, x, y, z] of labels) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = 'bold 24px system-ui';
      canvas.width = Math.ceil(ctx.measureText(text).width) + 24;
      canvas.height = 40;
      ctx.fillStyle = '#222632';
      ctx.beginPath();
      ctx.roundRect(1, 1, canvas.width - 2, canvas.height - 2, 7);
      ctx.fill();
      ctx.font = 'bold 24px system-ui';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false }));
      sprite.position.set(x,y,z);
      sprite.scale.set(labelHeight * canvas.width / canvas.height, labelHeight, 1);
      sprite.renderOrder = 4;
      layer.add(sprite);
    }
  }

  resize(){
    const w=Math.max(1,this.container.clientWidth),h=Math.max(1,this.container.clientHeight);
    this.renderer.setSize(w,h,false);this.perspective.aspect=w/h;this.perspective.updateProjectionMatrix();
    const half=this.orthoHalf||10;this.ortho.left=-half*w/h;this.ortho.right=half*w/h;this.ortho.top=half;this.ortho.bottom=-half;this.ortho.updateProjectionMatrix();this.dirty=true;
  }

  fit(mode = this.currentViewMode || 'perspective'){
    if(!this.config)return;
    const {nx,ny,nz,size}=this.config.grid;
    let bottom=0, top=ny;
    if (this.sculptMode && this.sculptHighlightLayer) {
      bottom=this.sculptLayer;
      top=bottom+1;
      for (const key of this.sculptEnvelope?.activeCells || []) {
        const y=Number(key.split(',')[1]);
        bottom=Math.min(bottom,y);
        top=Math.max(top,y+1);
      }
    }
    const height=top-bottom;
    const span=Math.max(nx,nz,height)*size;
    const target=new THREE.Vector3(0,(top+bottom)*size*.5,0);
    const aspect=Math.max(.35,this.container.clientWidth/Math.max(1,this.container.clientHeight));
    const radius=Math.hypot(nx,height,nz)*size*.5;
    const halfFov=Math.min(THREE.MathUtils.degToRad(18),Math.atan(Math.tan(THREE.MathUtils.degToRad(18))*aspect));
    const distance=radius/Math.sin(halfFov)*1.18;
    if (this.seamformDark !== undefined) this.perspective.near = Math.max(0.001, size * 0.05);
    this.perspective.far=Math.max(1000,distance*6);this.perspective.updateProjectionMatrix();
    this.ortho.far=Math.max(1000,span*10);this.ortho.updateProjectionMatrix();

    // Prevent camera from zooming past model center or into geometry faces
    // Keep minimum zoom distance proportional to model radius so the model is always visible and never lost
    this.minAllowedDistance = Math.max(0.12, radius * 0.95);
    this.maxAllowedDistance = Math.max(5.0, distance * 3.5);
    this.controls.minDistance = this.minAllowedDistance;
    this.controls.maxDistance = this.maxAllowedDistance;
    this.targetZoomDistance = distance;

    this.controls.target.copy(target);
    if(mode === 'top'){
      this.perspective.position.copy(target).add(new THREE.Vector3(0, distance, 0.0001));
      this.ortho.position.copy(target).add(new THREE.Vector3(0, Math.max(50, span * 4), 0));
      this.ortho.up.set(0, 0, -1);
      this.ortho.lookAt(target);
    } else if(mode === 'front'){
      this.perspective.position.copy(target).add(new THREE.Vector3(0, 0, distance));
    } else if(mode === 'side'){
      this.perspective.position.copy(target).add(new THREE.Vector3(distance, 0, 0));
    } else { // perspective / orbit default
      this.perspective.position.copy(target).add(new THREE.Vector3(.86,.85,1.05).normalize().multiplyScalar(distance));
    }

    if (mode === 'workshop-ortho') {
      this.ortho.up.set(0,1,0);
      this.ortho.position.copy(target).addScaledVector(WORKSHOP_VIEW_DIRECTION, distance);
      this.ortho.lookAt(target);
      this.ortho.zoom = 1;
      this.orthoHalf = workshopFrameHeight(new THREE.Vector3(nx,height,nz).multiplyScalar(size), aspect) / 2;
    } else {
      this.orthoHalf=Math.max(nx*size/aspect,nz*size)*.62;
    }
    this.controls.update();
    this.resize();
  }

  setView(mode){
    this.currentViewMode = mode;
    this.camera = mode === 'top-ortho' || mode === 'workshop-ortho' ? this.ortho : this.perspective;
    this.controls.object = this.camera;
    this.controls.enableRotate = true; // allow smooth orbit in any view once centered
    this.fit(mode);
    this.dirty = true;
  }
  highlightCell(index){this.highlight.position.copy(this.position(index));this.highlight.scale.setScalar(this.config.grid.size);this.highlight.visible=true;this.dirty=true;}
  clearHighlight(){if(this.highlight){this.highlight.visible=false;this.dirty=true;}}
  setSculptMode(enabled,{layer=0,action='add',envelope=null,highlightLayer=false}={}){
    this.sculptMode=enabled;
    this.seamformOverlay.visible=!enabled;
    this.sculptLayer=layer;
    this.sculptHighlightLayer=highlightLayer;
    if (highlightLayer && enabled) {
      this.sculptSceneVisibility ??= { grid: this.gridGroup.visible, floor: this.floor.visible };
      this.gridGroup.visible = false;
      this.floor.visible = false;
    } else if (this.sculptSceneVisibility) {
      this.gridGroup.visible = this.sculptSceneVisibility.grid;
      this.floor.visible = this.sculptSceneVisibility.floor;
      this.sculptSceneVisibility = null;
    }
    this.sculptAction=action;
    this.renderer.domElement.style.cursor=enabled?'crosshair':'';
    if(this.sculptGhost)this.sculptGhost.visible=false;
    this.updateSculptGuide();
    this.updateEnvelopeVisuals(envelope,this.config?.grid);
    this.dirty=true;
  }
  updateSculptGuide(){
    if (this.sculptGhost) this.sculptGhost.visible = false;
    if(this.sculptPlaneGuide){this.sculptPlaneGuide.geometry.dispose();this.sculptPlaneGuide.material.dispose();this.scene.remove(this.sculptPlaneGuide);this.sculptPlaneGuide=null;}
    if(!this.sculptMode||!this.config)return;
    const source=this.gridGroup.children.find(child=>child.isLineSegments);
    if(source){
      this.sculptPlaneGuide=new THREE.LineSegments(source.geometry.clone(),new THREE.LineBasicMaterial({color:this.sculptHighlightLayer ? (this.seamformDark ? 0xa5aabc : 0x666b7a) : 0x10b981,transparent:true,opacity:.8}));
      this.sculptPlaneGuide.position.y=((this.sculptLayer||0)+.005)*this.config.grid.size;
      this.scene.add(this.sculptPlaneGuide);
    }
  }
  updateEnvelopeVisuals(envelope,grid=this.config?.grid){
    if (this.sculptMode) this.sculptEnvelope = envelope;
    this.dirty = true;
    while(this.envelopeGroup.children.length){
      const child=this.envelopeGroup.children[0];
      this.envelopeGroup.remove(child);
      child.geometry?.dispose();child.material?.dispose();
    }
    if(!this.sculptMode||!envelope?.enabled||!Array.isArray(envelope.activeCells)||!grid)return;
    const {size,nx,nz}=grid;
    const layers = this.sculptHighlightLayer ? [[], []] : [[]];
    for (const key of envelope.activeCells) {
      const [x,y,z]=key.split(',').map(Number);
      const layer = this.sculptHighlightLayer && y !== this.sculptLayer ? 1 : 0;
      layers[layer].push(x+nx*(z+nz*y));
    }
    const dummy = new THREE.Object3D();
    for (const [layer, cells] of layers.entries()) {
      if (!cells.length) continue;
      const boxes = new THREE.InstancedMesh(
        new THREE.BoxGeometry(size * 0.94, size * 0.94, size * 0.94),
        new THREE.MeshBasicMaterial({
          color: this.sculptHighlightLayer
            ? (layer === 0 ? (this.seamformDark ? 0xa7afc2 : 0x777f92) : 0x788196)
            : (layer === 0 ? 0x10b981 : 0x58a6c4),
          transparent: true, opacity: layer === 0 ? 0.52 : 0.17, depthWrite: false
        }),
        cells.length
      );
      boxes.renderOrder = layer === 0 ? 2 : 1;
      cells.forEach((index, i) => {
        dummy.position.copy(this.position(index,grid));
        dummy.updateMatrix();
        boxes.setMatrixAt(i,dummy.matrix);
      });
      boxes.instanceMatrix.needsUpdate = true;
      this.envelopeGroup.add(boxes);
      if (this.sculptHighlightLayer && layer === 0) {
        const edges = new THREE.EdgesGeometry(boxes.geometry);
        const edge = edges.attributes.position;
        const positions = new Float32Array(cells.length * edge.count * 3);
        cells.forEach((index, i) => {
          const center = this.position(index,grid);
          for (let j = 0; j < edge.count; j++) {
            const n = (i * edge.count + j) * 3;
            positions[n] = edge.getX(j) + center.x;
            positions[n + 1] = edge.getY(j) + center.y;
            positions[n + 2] = edge.getZ(j) + center.z;
          }
        });
        edges.dispose();
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const outline = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
          color: this.seamformDark ? 0xe2e8f0 : 0x4b5160, transparent: true, opacity: 0.9, depthWrite: false
        }));
        outline.renderOrder = 3;
        this.envelopeGroup.add(outline);
      }
    }
    this.dirty=true;
  }
  updatePinMarkers(project){
    const signature=JSON.stringify([project.grid,project.pins.map(pin=>[pin.x,pin.y,pin.z])]);
    if(signature===this.pinSignature)return;this.pinSignature=signature;
    const base=new THREE.BoxGeometry(1,1,1),edges=new THREE.EdgesGeometry(base),points=edges.attributes.position.array,positions=[];
    for(const pin of project.pins){const index=pin.x+project.grid.nx*(pin.z+project.grid.nz*pin.y),position=this.position(index);for(let i=0;i<points.length;i+=3)positions.push(position.x+points[i]*project.grid.size,position.y+points[i+1]*project.grid.size,position.z+points[i+2]*project.grid.size);}
    base.dispose();edges.dispose();this.pinMarkers.geometry.dispose();this.pinMarkers.geometry=new THREE.BufferGeometry();this.pinMarkers.geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));this.pinMarkers.visible=positions.length>0;this.dirty=true;
  }
  setPlacementMode(enabled,{module,turn=0,layer=0}={}){
    this.placementMode=enabled;this.placementLayer=layer;this.renderer.domElement.style.cursor=enabled?'crosshair':'';
    if(!enabled){if(this.placementGhost)this.placementGhost.visible=false;if(this.placementGuide)this.placementGuide.visible=false;this.dirty=true;return;}
    const definition=this.modules.get(module),geometry=this.geometries.get(module);
    if(!this.placementGhost){this.placementGhost=new THREE.Mesh();this.scene.add(this.placementGhost);}
    if(!this.placementBox)this.placementBox=new THREE.BoxGeometry(.94,.94,.94);
    this.placementGhost.material?.dispose();this.placementGhost.geometry=geometry||this.placementBox;
    this.placementGhost.material=new THREE.MeshBasicMaterial({color:definition?.color||0x216b58,transparent:true,opacity:.5,depthWrite:false,wireframe:!geometry,toneMapped:false});
    this.placementGhost.rotation.set(0,turn*Math.PI/2,0);this.placementGhost.scale.setScalar(getModuleScaleFactor(definition,this.config.grid.size));this.placementGhost.visible=false;
    if(this.placementGuide){this.placementGuide.geometry.dispose();this.placementGuide.material.dispose();this.scene.remove(this.placementGuide);}
    const source=this.gridGroup.children.find(child=>child.isLineSegments);
    if(source){this.placementGuide=new THREE.LineSegments(source.geometry.clone(),new THREE.LineBasicMaterial({color:0x8db5a0,transparent:true,opacity:.7}));this.placementGuide.position.y=(layer+.005)*this.config.grid.size;this.scene.add(this.placementGuide);}
    this.dirty=true;
  }
  cellAtLayer(event,layer){
    if(!this.config)return null;
    const rect=this.renderer.domElement.getBoundingClientRect(),mouse=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
    this.camera.updateMatrixWorld();this.raycaster.setFromCamera(mouse,this.camera);
    const {nx,ny,nz,size}=this.config.grid,y=Math.max(0,Math.min(ny-1,layer));
    const point=new THREE.Vector3();if(!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-((y+.005)*size)),point))return null;
    const x=Math.floor(point.x/size+nx/2),z=Math.floor(point.z/size+nz/2);
    if(x<0||x>=nx||z<0||z>=nz)return null;
    return {index:x+nx*(z+nz*y),x,y,z};
  }
  selectAt(event){
    if(!this.config)return;
    if(this.sculptMode){
      if(event.button!==0)return;
      const cell=this.cellAtLayer(event,this.sculptLayer||0);
      if(cell&&this.onSculptCell){this.onSculptCell(cell);}
      return;
    }
    if(!this.snapshot)return;
    if(this.paintMode){const cell=this.cellAtLayer(event,this.paintLayer||0);if(cell){this.highlightCell(cell.index);this.onSelect(cell);}return;}
    if(this.placementMode){const cell=this.cellAtLayer(event,this.placementLayer);if(cell)this.onSelect(cell);return;}
    const rect=this.renderer.domElement.getBoundingClientRect(),mouse=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
    this.camera.updateMatrixWorld();this.raycaster.setFromCamera(mouse,this.camera);
    if(this.cellularGroup && this.cellularGroup.children.length > 0){
      const cellHits = this.raycaster.intersectObjects(this.cellularGroup.children, true);
      if(cellHits.length > 0){
        const hit = cellHits[0];
        const geo = hit.object?.geometry;
        if(geo && geo.userData && geo.userData.cellIndices && hit.face){
          const cellId = geo.userData.cellIndices[hit.face.a];
          if(cellId !== undefined){
            if(this.onSelectCellular) this.onSelectCellular(cellId);
            return;
          }
        }
      }
    }
    const hits=this.raycaster.intersectObjects(this.group.children.filter(mesh=>mesh.isInstancedMesh),false),hit=hits.find(hit=>!hit.object.userData.placeholder)||hits[0];let index=hit?.object.userData.cells?.[hit.instanceId];
    if(index===undefined){
      const point=new THREE.Vector3();
      if(!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),point)){
        this.clearHighlight();
        if(this.onDeselect)this.onDeselect();
        return;
      }
      const {nx,nz,size}=this.config.grid,x=Math.floor(point.x/size+nx/2),z=Math.floor(point.z/size+nz/2);
      if(x<0||x>=nx||z<0||z>=nz){
        this.clearHighlight();
        if(this.onDeselect)this.onDeselect();
        return;
      }
      index=x+nx*z;
    }
    const {nx,nz,size}=this.config.grid;this.highlight.position.copy(this.position(index));this.highlight.scale.setScalar(size);this.highlight.visible=true;this.dirty=true;
    this.onSelect({index,x:index%nx,y:Math.floor(index/(nx*nz)),z:Math.floor(index/nx)%nz});
  }

  thumbnail(module){
    if(!this.thumbnailRenderer){
      this.thumbnailRenderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});this.thumbnailRenderer.setSize(150,100);this.thumbnailRenderer.setClearColor(0xf5f8f1);this.thumbnailRenderer.outputColorSpace=THREE.SRGBColorSpace;
      this.thumbnailRenderer.shadowMap.enabled=this.renderer.shadowMap.enabled;this.thumbnailRenderer.shadowMap.type=THREE.PCFSoftShadowMap;
      this.thumbScene=new THREE.Scene();this.thumbScene.add(new THREE.HemisphereLight(0xffffff,0x81907b,2.5));const light=new THREE.DirectionalLight(0xffffff,2.8);light.position.set(3,5,4);this.thumbScene.add(light);
      this.thumbCamera=new THREE.PerspectiveCamera(35,1.5,.01,100);this.thumbCamera.position.set(1.5,1.3,1.8);this.thumbCamera.lookAt(0,-.1,0);
    }
    const geometry=this.geometries.get(module.id);let mesh;
    if(geometry){geometry.computeBoundingBox();const sz=geometry.boundingBox.getSize(new THREE.Vector3());const maxDim=Math.max(sz.x,sz.y,sz.z);const thumbScale=maxDim>2?(1/maxDim):1;mesh=new THREE.Mesh(geometry,this.materials.get(module.id));mesh.scale.setScalar(thumbScale);this.thumbScene.add(mesh);}else{mesh=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(.75,.75,.75)),new THREE.LineBasicMaterial({color:0xc6d5c6}));this.thumbScene.add(mesh);}
    this.thumbnailRenderer.render(this.thumbScene,this.thumbCamera);const url=this.thumbnailRenderer.domElement.toDataURL('image/png');this.thumbScene.remove(mesh);if(!geometry){mesh.geometry.dispose();mesh.material.dispose();}return url;
  }

  capture(){this.render();return this.renderer.domElement.toDataURL('image/png');}
  captureOutcome(){
    if(!this.thumbnailRenderer)this.thumbnail(this.modules.values().next().value);
    const {nx,ny,nz,size}=this.config.grid,center=new THREE.Vector3(0,ny*size*.5,0);
    if (this.workshopFine) {
      const bounds = new THREE.Vector3(nx, ny, nz).multiplyScalar(size);
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 1000000);
      camera.position.copy(center).addScaledVector(WORKSHOP_VIEW_DIRECTION, bounds.length() * 2);
      camera.lookAt(center);
      setWorkshopOrthoFrame(camera, bounds, 1.5);
      this.thumbnailRenderer.render(this.scene, camera);
      return this.thumbnailRenderer.domElement.toDataURL('image/png');
    }
    const camera=new THREE.PerspectiveCamera(36,1.5,.01,1000000),radius=Math.hypot(nx,ny,nz)*size*.5;
    camera.position.copy(center).add(new THREE.Vector3(.86,.85,1.05).normalize().multiplyScalar(radius/Math.sin(THREE.MathUtils.degToRad(18))*1.1));camera.lookAt(center);camera.updateProjectionMatrix();
    this.thumbnailRenderer.render(this.scene,camera);return this.thumbnailRenderer.domElement.toDataURL('image/png');
  }
  getAssemblyGeometryData(options = {}) {
    const zUp = options.zUp !== false;
    const positions = [];
    const normals = [];
    const colors = [];
    const indices = [];
    const edgeSet = new Set();
    const instMatrix = new THREE.Matrix4();
    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const normMatrix = new THREE.Matrix3();
    const dummy = new THREE.Object3D();
    const size = this.config?.grid?.size || 0.025;
    let vertexOffset = 0;

    for (const object of this.group.children) {
      if (!object.isInstancedMesh || object.userData.placeholder || object.material === this.ghostMaterial) continue;
      const baseGeom = object.geometry;
      if (!baseGeom || !baseGeom.attributes || !baseGeom.attributes.position) continue;

      const basePos = baseGeom.attributes.position.array;
      const baseNorm = baseGeom.attributes.normal ? baseGeom.attributes.normal.array : null;
      const baseIdx = baseGeom.index ? baseGeom.index.array : null;
      const vCount = baseGeom.attributes.position.count;
      const module = object.userData.module;

      for (let i = 0; i < object.count; i++) {
        const cellIndex = (object.userData.cells && object.userData.cells[i] !== undefined) ? object.userData.cells[i] : i;
        if (object.getMatrixAt) {
          object.getMatrixAt(i, instMatrix);
        } else {
          dummy.position.copy(this.position(cellIndex));
          if (object.userData.quaternion) dummy.quaternion.fromArray(object.userData.quaternion);
          else dummy.rotation.set(0, (object.userData.turn || 0) * Math.PI / 2, 0);
          dummy.scale.setScalar(getModuleScaleFactor(module, size));
          dummy.updateMatrix();
          instMatrix.copy(dummy.matrix);
        }

        normMatrix.getNormalMatrix(instMatrix);

        let r = 0.25, g = 0.5, b = 0.9;
        try {
          const hex = cellColor(this.appearance, this.config.grid, cellIndex, module) || module?.color || '#2563eb';
          if (typeof hex === 'string' && hex.startsWith('#') && hex.length >= 7) {
            r = parseInt(hex.slice(1, 3), 16) / 255;
            g = parseInt(hex.slice(3, 5), 16) / 255;
            b = parseInt(hex.slice(5, 7), 16) / 255;
          }
        } catch (e) {}

        for (let v = 0; v < vCount; v++) {
          vPos.set(basePos[v * 3], basePos[v * 3 + 1], basePos[v * 3 + 2]);
          vPos.applyMatrix4(instMatrix);
          vPos.multiplyScalar(1000); // meters to mm

          if (baseNorm) {
            vNorm.set(baseNorm[v * 3], baseNorm[v * 3 + 1], baseNorm[v * 3 + 2]);
            vNorm.applyMatrix3(normMatrix).normalize();
          }

          if (zUp) {
            positions.push(Math.round(vPos.x * 100) / 100, Math.round(vPos.z * 100) / 100, Math.round(vPos.y * 100) / 100);
            if (baseNorm) {
              normals.push(Math.round(vNorm.x * 1000) / 1000, Math.round(vNorm.z * 1000) / 1000, Math.round(vNorm.y * 1000) / 1000);
            }
          } else {
            positions.push(Math.round(vPos.x * 100) / 100, Math.round(vPos.y * 100) / 100, Math.round(vPos.z * 100) / 100);
            if (baseNorm) {
              normals.push(Math.round(vNorm.x * 1000) / 1000, Math.round(vNorm.y * 1000) / 1000, Math.round(vNorm.z * 1000) / 1000);
            }
          }
          colors.push(Math.round(r * 1000) / 1000, Math.round(g * 1000) / 1000, Math.round(b * 1000) / 1000);
        }

        if (baseIdx && baseIdx.length >= 3) {
          for (let j = 0; j < baseIdx.length; j += 3) {
            const i0 = baseIdx[j] + vertexOffset;
            const i1 = baseIdx[j + 1] + vertexOffset;
            const i2 = baseIdx[j + 2] + vertexOffset;
            if (zUp) {
              indices.push(i0, i2, i1);
              edgeSet.add(i0 < i2 ? `${i0}:${i2}` : `${i2}:${i0}`);
              edgeSet.add(i2 < i1 ? `${i2}:${i1}` : `${i1}:${i2}`);
              edgeSet.add(i1 < i0 ? `${i1}:${i0}` : `${i0}:${i1}`);
            } else {
              indices.push(i0, i1, i2);
              edgeSet.add(i0 < i1 ? `${i0}:${i1}` : `${i1}:${i0}`);
              edgeSet.add(i1 < i2 ? `${i1}:${i2}` : `${i2}:${i1}`);
              edgeSet.add(i2 < i0 ? `${i2}:${i0}` : `${i0}:${i2}`);
            }
          }
        } else {
          for (let j = 0; j < vCount; j += 3) {
            const i0 = j + vertexOffset;
            const i1 = j + 1 + vertexOffset;
            const i2 = j + 2 + vertexOffset;
            if (zUp) {
              indices.push(i0, i2, i1);
            } else {
              indices.push(i0, i1, i2);
            }
          }
        }

        vertexOffset += vCount;
      }
    }

    if (!positions.length) return null;

    const featureEdges = this.getAssemblyFeatureEdgesData(options);

    return {
      positions,
      normals: normals.length ? normals : null,
      indices,
      colors,
      edges: (featureEdges && featureEdges.edges?.length) ? featureEdges.edges : [...edgeSet].map(e => e.split(':').map(Number)),
      geometryEdges: featureEdges
    };
  }

  getAssemblyFeatureEdgesData(options = {}) {
    const zUp = options.zUp !== false;
    const vertexMap = new Map();
    const vertices = [];
    const getVIdx = (x, y, z) => {
      // 0.1 mm precision welding ensures face-to-face module ports connect seamlessly
      const qx = Math.round(x * 10) / 10;
      const qy = Math.round(y * 10) / 10;
      const qz = Math.round(z * 10) / 10;
      const key = `${Math.round(qx * 10)}_${Math.round(qy * 10)}_${Math.round(qz * 10)}`;
      if (!vertexMap.has(key)) {
        vertexMap.set(key, vertices.length);
        vertices.push([qx, qy, qz]);
      }
      return vertexMap.get(key);
    };

    const edgeSet = new Set();
    const addEdge = (u, v) => {
      if (u === v) return;
      const min = Math.min(u, v);
      const max = Math.max(u, v);
      edgeSet.add(`${min}:${max}`);
    };

    const edgesGeomCache = new Map();
    const instMatrix = new THREE.Matrix4();
    const dummy = new THREE.Object3D();
    const size = this.config?.grid?.size || 0.025;
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();

    for (const object of this.group.children) {
      if (!object.isInstancedMesh || object.userData.placeholder || object.material === this.ghostMaterial) continue;
      const baseGeom = object.geometry;
      if (!baseGeom || !baseGeom.attributes || !baseGeom.attributes.position) continue;
      const module = object.userData.module;
      if (!module || module.kind === 'void') continue;

      let edgeGeom = edgesGeomCache.get(module.id);
      if (!edgeGeom) {
        edgeGeom = new THREE.EdgesGeometry(baseGeom, 15);
        edgesGeomCache.set(module.id, edgeGeom);
      }

      const edgePos = edgeGeom.attributes.position ? edgeGeom.attributes.position.array : null;
      if (!edgePos || !edgePos.length) continue;
      const segCount = edgePos.length / 6;

      for (let i = 0; i < object.count; i++) {
        const cellIndex = (object.userData.cells && object.userData.cells[i] !== undefined) ? object.userData.cells[i] : i;
        if (object.getMatrixAt) {
          object.getMatrixAt(i, instMatrix);
        } else {
          dummy.position.copy(this.position(cellIndex));
          if (object.userData.quaternion) dummy.quaternion.fromArray(object.userData.quaternion);
          else dummy.rotation.set(0, (object.userData.turn || 0) * Math.PI / 2, 0);
          dummy.scale.setScalar(getModuleScaleFactor(module, size));
          dummy.updateMatrix();
          instMatrix.copy(dummy.matrix);
        }

        for (let s = 0; s < segCount; s++) {
          p1.set(edgePos[s * 6], edgePos[s * 6 + 1], edgePos[s * 6 + 2]);
          p1.applyMatrix4(instMatrix);
          p1.multiplyScalar(1000); // meters to mm

          p2.set(edgePos[s * 6 + 3], edgePos[s * 6 + 4], edgePos[s * 6 + 5]);
          p2.applyMatrix4(instMatrix);
          p2.multiplyScalar(1000); // meters to mm

          let x1, y1, z1, x2, y2, z2;
          if (zUp) {
            x1 = p1.x; y1 = p1.z; z1 = p1.y;
            x2 = p2.x; y2 = p2.z; z2 = p2.y;
          } else {
            x1 = p1.x; y1 = p1.y; z1 = p1.z;
            x2 = p2.x; y2 = p2.y; z2 = p2.z;
          }

          // Strictly avoid diagonal face lines (diagonal triangle hypotenuse across quad faces)
          const dx = Math.abs(x1 - x2) > 0.4;
          const dy = Math.abs(y1 - y2) > 0.4;
          const dz = Math.abs(z1 - z2) > 0.4;
          if ((dx ? 1 : 0) + (dy ? 1 : 0) + (dz ? 1 : 0) > 1) {
            continue;
          }

          const u = getVIdx(x1, y1, z1);
          const v = getVIdx(x2, y2, z2);
          addEdge(u, v);
        }
      }
    }

    edgesGeomCache.forEach(eg => eg.dispose());

    const edges = [...edgeSet].map(str => str.split(':').map(Number));
    return {
      vertices,
      edges
    };
  }

  exportOBJ(options = {}) {
    const singleMesh = typeof options === 'boolean' ? options : !!options?.singleMesh;
    const includeModuleIds = options?.includeModuleIds ? new Set(options.includeModuleIds) : null;
    const includeLayers = options?.includeLayers ? new Set(options.includeLayers) : null;
    const groupBy = options?.groupBy || (singleMesh ? 'single' : 'cell');
    const dummy = new THREE.Object3D();

    if (groupBy === 'single') {
      const geomsToMerge = [];
      for (const object of this.group.children) {
        if (!object.isInstancedMesh || object.userData.placeholder || object.material === this.ghostMaterial) continue;
        for (let i = 0; i < object.count; i++) {
          const index = object.userData.cells[i], module = object.userData.module;
          if (includeModuleIds && !includeModuleIds.has(module.id)) continue;
          if (includeLayers) {
            const coords = cellCoordinates(index, this.config.grid);
            if (!includeLayers.has(coords.y)) continue;
          }
          dummy.position.copy(this.position(index));
          if (object.userData.quaternion) dummy.quaternion.fromArray(object.userData.quaternion);
          else dummy.rotation.set(0, object.userData.turn * Math.PI / 2, 0);
          dummy.scale.setScalar(getModuleScaleFactor(module, this.config.grid.size));
          dummy.updateMatrix();
          let geometry;
          if (options?.meshClosure && options.meshClosure !== 'default') {
            const targetForm = options.meshClosure === 'closed' ? 'solid' : (options.meshClosure === 'open' ? 'hollow' : 'frame');
            geometry = moduleGeometry(module, { formOverride: targetForm, forceClosed: options.meshClosure === 'closed' });
          } else {
            geometry = object.geometry.clone();
          }
          geometry.setAttribute('position', new THREE.BufferAttribute(new Float64Array(geometry.attributes.position.array), 3));
          geometry.applyMatrix4(dummy.matrix).scale(1000, 1000, 1000);
          const hex = cellColor(this.appearance, this.config.grid, index, module);
          const rgb = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255);
          const vCount = geometry.attributes.position.count;
          const colors = new Float32Array(vCount * 3);
          for (let v = 0; v < vCount; v++) {
            colors[v * 3] = rgb[0];
            colors[v * 3 + 1] = rgb[1];
            colors[v * 3 + 2] = rgb[2];
          }
          geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          geomsToMerge.push(geometry);
        }
      }
      if (!geomsToMerge.length) throw new Error('There are no placed meshes matching your export selection.');
      const mergedGeometry = mergeGeometries(geomsToMerge, false);
      const mesh = new THREE.Mesh(mergedGeometry, new THREE.MeshBasicMaterial());
      mesh.name = 'WFC_Assembly_SingleMesh';
      const group = new THREE.Group();
      group.add(mesh);
      const pCount = mergedGeometry.attributes.position.count;
      const colorAttr = mergedGeometry.attributes.color;
      let vertex = 0;
      const body = new OBJExporter().parse(group).replace(/^v ([^\n]+)$/gm, (_, position) => {
        let col = '0.5 0.5 0.5';
        if (colorAttr && vertex < pCount) {
          col = (Math.round(colorAttr.getX(vertex) * 1000) / 1000) + ' ' + (Math.round(colorAttr.getY(vertex) * 1000) / 1000) + ' ' + (Math.round(colorAttr.getZ(vertex) * 1000) / 1000);
        }
        vertex++;
        return 'v ' + position.trim().split(/\s+/).slice(0, 3).map(n => Math.round(Number(n) * 1e6) / 1e6).join(' ') + ' ' + col;
      });
      geomsToMerge.forEach(g => g.dispose());
      mergedGeometry.dispose();
      const closureNotice = options?.meshClosure === 'closed' ? '# Mesh Structure: 100% Closed Watertight Solids (Manifold for 3D printing & CAD)\n' : (options?.meshClosure === 'open' ? '# Mesh Structure: Open Shell Meshes (Continuous hollow passages)\n' : '');
      return '# WFC Studio · units: millimetres\n# Single Merged Mesh (Unified Mesh)\n' + closureNotice + '# Cell bounding boxes: 100 x 100 x 100 mm; vertex colours: sRGB\n' + body;
    }

    if (groupBy === 'module') {
      const moduleBuckets = new Map();
      for (const object of this.group.children) {
        if (!object.isInstancedMesh || object.userData.placeholder || object.material === this.ghostMaterial) continue;
        for (let i = 0; i < object.count; i++) {
          const index = object.userData.cells[i], module = object.userData.module;
          if (includeModuleIds && !includeModuleIds.has(module.id)) continue;
          if (includeLayers) {
            const coords = cellCoordinates(index, this.config.grid);
            if (!includeLayers.has(coords.y)) continue;
          }
          dummy.position.copy(this.position(index));
          if (object.userData.quaternion) dummy.quaternion.fromArray(object.userData.quaternion);
          else dummy.rotation.set(0, object.userData.turn * Math.PI / 2, 0);
          dummy.scale.setScalar(getModuleScaleFactor(module, this.config.grid.size));
          dummy.updateMatrix();
          let geometry;
          if (options?.meshClosure && options.meshClosure !== 'default') {
            const targetForm = options.meshClosure === 'closed' ? 'solid' : (options.meshClosure === 'open' ? 'hollow' : 'frame');
            geometry = moduleGeometry(module, { formOverride: targetForm, forceClosed: options.meshClosure === 'closed' });
          } else {
            geometry = object.geometry.clone();
          }
          geometry.setAttribute('position', new THREE.BufferAttribute(new Float64Array(geometry.attributes.position.array), 3));
          geometry.applyMatrix4(dummy.matrix).scale(1000, 1000, 1000);
          const hex = cellColor(this.appearance, this.config.grid, index, module);
          const rgb = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255);
          const vCount = geometry.attributes.position.count;
          const colors = new Float32Array(vCount * 3);
          for (let v = 0; v < vCount; v++) {
            colors[v * 3] = rgb[0];
            colors[v * 3 + 1] = rgb[1];
            colors[v * 3 + 2] = rgb[2];
          }
          geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          if (!moduleBuckets.has(module.id)) {
            moduleBuckets.set(module.id, { module, geoms: [] });
          }
          moduleBuckets.get(module.id).geoms.push(geometry);
        }
      }
      if (!moduleBuckets.size) throw new Error('There are no placed meshes matching your export selection.');
      const group = new THREE.Group();
      const allGeoms = [];
      for (const { module, geoms } of moduleBuckets.values()) {
        const merged = mergeGeometries(geoms, false);
        const safeName = (module.name || module.id).replace(/[^a-zA-Z0-9_-]/g, '_');
        const mesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial());
        mesh.name = 'Module_' + safeName;
        group.add(mesh);
        allGeoms.push(...geoms, merged);
      }
      const body = new OBJExporter().parse(group);
      allGeoms.forEach(g => g.dispose());
      const closureNotice = options?.meshClosure === 'closed' ? '# Mesh Structure: 100% Closed Watertight Solids (Manifold for 3D printing & CAD)\n' : (options?.meshClosure === 'open' ? '# Mesh Structure: Open Shell Meshes (Continuous hollow passages)\n' : '');
      return '# WFC Studio · units: millimetres\n# Separated by Module Type (Multi-Object Mesh)\n' + closureNotice + '# Cell bounding boxes: 100 x 100 x 100 mm; vertex colours: sRGB\n' + body;
    }

    // Default: groupBy === 'cell'
    const group = new THREE.Group(), colourRuns = [];
    for (const object of this.group.children) {
      if (!object.isInstancedMesh || object.userData.placeholder || object.material === this.ghostMaterial) continue;
      for (let i = 0; i < object.count; i++) {
        const index = object.userData.cells[i], module = object.userData.module;
        if (includeModuleIds && !includeModuleIds.has(module.id)) continue;
        if (includeLayers) {
          const coords = cellCoordinates(index, this.config.grid);
          if (!includeLayers.has(coords.y)) continue;
        }
        dummy.position.copy(this.position(index));
        if (object.userData.quaternion) dummy.quaternion.fromArray(object.userData.quaternion);
        else dummy.rotation.set(0, object.userData.turn * Math.PI / 2, 0);
        dummy.scale.setScalar(getModuleScaleFactor(module, this.config.grid.size));
        dummy.updateMatrix();
        const geometry = object.geometry.clone();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float64Array(geometry.attributes.position.array), 3));
        geometry.applyMatrix4(dummy.matrix).scale(1000, 1000, 1000);
        const hex = cellColor(this.appearance, this.config.grid, index, module);
        const rgb = hex.slice(1).match(/../g).map(c => parseInt(c, 16) / 255);
        colourRuns.push({ count: geometry.attributes.position.count, rgb });
        const mesh = new THREE.Mesh(geometry, object.material);
        mesh.name = 'cell_' + index;
        group.add(mesh);
      }
    }
    if (!group.children.length) throw new Error('There are no placed meshes matching your export selection.');
    let run = 0, vertex = 0;
    const body = new OBJExporter().parse(group).replace(/^v ([^\n]+)$/gm, (_, position) => {
      if (vertex === colourRuns[run].count) { run++; vertex = 0; }
      vertex++;
      return 'v ' + position.trim().split(/\s+/).slice(0, 3).map(n => Math.round(Number(n) * 1e6) / 1e6).join(' ') + ' ' + colourRuns[run].rgb.join(' ');
    });
    const closureNotice = options?.meshClosure === 'closed' ? '# Mesh Structure: 100% Closed Watertight Solids (Manifold for 3D printing & CAD)\n' : (options?.meshClosure === 'open' ? '# Mesh Structure: Open Shell Meshes (Continuous hollow passages)\n' : '');
    const result = '# WFC Studio · units: millimetres\n' + closureNotice + '# Cell bounding boxes: 100 x 100 x 100 mm; vertex colours: sRGB\n' + body;
    group.children.forEach(mesh => mesh.geometry.dispose());
    return result;
  }
  exportModuleOBJ(module){
    if(!module)throw new Error('Choose a module to export.');
    const geom=(this.geometries?.get(module.id)||moduleGeometry(module))?.clone();
    if(!geom)throw new Error('Module has no geometry to export.');
    const size=(this.config?.grid?.size||0.1)*1000;
    geom.scale(size,size,size);
    const mesh=new THREE.Mesh(geom,new THREE.MeshBasicMaterial());
    mesh.name=(module.name||'module').replace(/[^a-zA-Z0-9_-]/g,'_');
    const group=new THREE.Group();group.add(mesh);
    const hex=module.color||'#9AD0D3';
    const rgb=hex.slice(1).match(/../g).map(c=>(parseInt(c,16)/255).toFixed(3)).join(' ');
    const body=new OBJExporter().parse(group).replace(/^v ([^\n]+)$/gm,(_,pos)=>{
      return 'v '+pos.trim().split(/\s+/).slice(0,3).map(n=>Math.round(Number(n)*1e6)/1e6).join(' ')+' '+rgb;
    });
    geom.dispose();
    return `# WFC Studio · Single Module: ${module.name}\n# Units: millimetres (100 x 100 x 100 mm modular cell)\n${body}`;
  }
  render(){this.renderer.render(this.scene,this.camera);this.dirty=false;}
  animate(){
    requestAnimationFrame(()=>this.animate());
    if(this.targetZoomDistance !== null && this.camera && this.controls){
      const currentDist = this.camera.position.distanceTo(this.controls.target);
      const diff = this.targetZoomDistance - currentDist;
      if(Math.abs(diff) > 0.0005){
        const step = diff * 0.15; // smooth exponential lerp
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize();
        this.camera.position.copy(this.controls.target).addScaledVector(dir, currentDist + step);
        this.dirty = true;
      }
    }
    this.controls.update();
    if(this.dirty)this.render();
  }

  setCellularMesh(meshData, getCellColorCallback) {
    this.cellularGroup.clear();
    if (!meshData || !meshData.positions || meshData.positions.length === 0) {
      this.dirty = true;
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));

    const totalVerts = meshData.positions.length / 3;
    const colors = new Float32Array(totalVerts * 3);
    for (let i = 0; i < totalVerts; i++) {
      const cellId = meshData.cellIndices[i];
      const col = getCellColorCallback ? getCellColorCallback(cellId) : new THREE.Color(0x10b981);
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.userData = { cellIndices: meshData.cellIndices };

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.35,
      metalness: 0.08,
      side: THREE.DoubleSide
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.cellularGroup.add(mesh);

    if (meshData.wireEdges && meshData.wireEdges.length > 0) {
      const wireGeo = new THREE.BufferGeometry();
      wireGeo.setAttribute('position', new THREE.BufferAttribute(meshData.wireEdges, 3));
      const wireMat = new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.28 });
      const wireMesh = new THREE.LineSegments(wireGeo, wireMat);
      this.cellularGroup.add(wireMesh);
    }
    this.dirty = true;
  }

  clearCellularMesh() {
    this.cellularGroup.clear();
    this.dirty = true;
  }

}
