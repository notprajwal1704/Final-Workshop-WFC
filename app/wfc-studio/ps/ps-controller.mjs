import * as THREE from 'three';
import {assemblyMesh} from './geometry.mjs';
import {extractGraph,supportPreset,unsupportedComponents,chainExample,convertWFCProjectToPSPayload,collapseToMacroChains,buildDirectAnchorGraph} from './graph.mjs';
import {systemPlan,DEFAULTS} from './physics.mjs';
import {makeCompressionPreview,testFlippedForm,positionFingerprint} from './form-tests.mjs';
import {NetworkView} from './ps-view.mjs';
const $=id=>document.getElementById(id),delay=ms=>new Promise(r=>setTimeout(r,ms));

// Helper to join edge segments into continuous polylines (Curves)
function joinSegmentsToPolylines(members) {
  if (!members || !members.length) return [];
  const adj = new Map();
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    const u = m.a !== undefined ? m.a : m[0];
    const v = m.b !== undefined ? m.b : m[1];
    if (u === v || u === undefined || v === undefined) continue;
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u).push({ to: v, edgeIdx: i });
    adj.get(v).push({ to: u, edgeIdx: i });
  }

  const visitedEdges = new Set();
  const polylines = [];

  function traceFrom(startNode) {
    const neighbors = adj.get(startNode) || [];
    for (const { to, edgeIdx } of neighbors) {
      if (visitedEdges.has(edgeIdx)) continue;
      visitedEdges.add(edgeIdx);

      const path = [startNode, to];
      let curr = to;

      while (true) {
        const available = (adj.get(curr) || []).filter(e => !visitedEdges.has(e.edgeIdx));
        const totalDegree = adj.get(curr).length;
        if (totalDegree === 2 && available.length === 1) {
          const next = available[0];
          visitedEdges.add(next.edgeIdx);
          path.push(next.to);
          curr = next.to;
          if (curr === startNode) break; // closed loop
        } else {
          break; // reached junction (degree >= 3) or endpoint
        }
      }
      polylines.push(path);
    }
  }

  // 1. Trace from endpoints (degree 1) and junctions (degree >= 3)
  for (const [node, list] of adj.entries()) {
    if (list.length !== 2) traceFrom(node);
  }
  // 2. Trace any remaining closed loops (all vertices have degree 2)
  for (const [node] of adj.entries()) {
    traceFrom(node);
  }
  return polylines;
}

export class PSController{
 constructor(host){this.host=host;this.view=new NetworkView(host.scene,host.camera,host.renderer);this.graph=null;this.pins=new Set();this.manualOverrides={};this.lastTolerance=DEFAULTS.forceTolerance;this.mode='assembly';this.running=false;this.busy=false;this.fast=false;this.state=null;this.topology=null;this.requests=new Map();this.requestId=0;this.testHistory=[];this.budget=0;this.interacting=false;this.savedHanging=null;this.flipped=null;this.speedMultiplier=25;
  host.controls.addEventListener('start',()=>{this.interacting=true;this.userUntil=performance.now()+2000;});host.controls.addEventListener('end',()=>{this.interacting=false;this.userUntil=performance.now()+2000;});
  $('convert-graph').onclick=()=>this.convert();$('interior-only').onchange=()=>{if(this.graph)this.convert();};$('support-mode').onchange=()=>this.resetSupports();$('reset-supports').onclick=()=>this.resetSupports();$('toggle-ids').onclick=()=>this.toggleIDs();$('chain-example').onclick=()=>this.example();$('build-system').onclick=()=>this.build();$('ps-run').onclick=()=>this.run(false);$('ps-step').onclick=()=>this.step();$('ps-reset').onclick=()=>this.reset();$('ps-solve').onclick=()=>this.run(true);$('test-current').onclick=()=>this.testCurrent();$('flip-form').onclick=()=>this.flip();$('test-flipped').onclick=()=>this.testFlip();$('export-json').onclick=()=>this.exportJSON();$('export-result-obj').onclick=()=>this.exportOBJ();$('fit-view').onclick=()=>this.fit(true);$('result-view').onchange=()=>this.setMode($('result-view').value);
  $('ps-instant-solve')?.addEventListener('click',()=>this.instantSolve());
  $('top-btn-instant')?.addEventListener('click',()=>this.instantSolve());

  const setSpeed=(val)=>{
    this.speedMultiplier=Number(val);
    if($('ps-speed-slider'))$('ps-speed-slider').value=this.speedMultiplier;
    if($('ps-speed-display'))$('ps-speed-display').textContent=this.speedMultiplier>=100?'100× Hyper':this.speedMultiplier>=25?`${this.speedMultiplier}× Turbo`:`${this.speedMultiplier}× Speed`;
    document.querySelectorAll('.ps-speed-btn').forEach(btn=>{
      const isActive=Number(btn.dataset.speed)===this.speedMultiplier;
      btn.classList.toggle('active',isActive);
      btn.style.background=isActive?(this.speedMultiplier>=100?'#7c3aed':'#2563eb'):'';
      btn.style.color=isActive?'#fff':'';
      btn.style.fontWeight=isActive?'700':'';
    });
  };
  $('ps-speed-slider')?.addEventListener('input',e=>setSpeed(e.target.value));
  document.querySelectorAll('.ps-speed-btn').forEach(btn=>{
    btn.addEventListener('click',()=>setSpeed(btn.dataset.speed));
  });
  $('top-btn-hyper')?.addEventListener('click',()=>{
    setSpeed(this.speedMultiplier>=100?25:100);
    this.host.notify(`Simulation speed set to ${this.speedMultiplier}×`);
    if(!this.running&&this.state)this.run(false);
  });
  $('btn-auto-pin')?.addEventListener('click',()=>{
    this.resetSupports();
    this.host.notify('Auto-pinned base supports on all components ('+this.pins.size+' pins)');
  });
  $('btn-unpin-intermediate')?.addEventListener('click',()=>{
    if(!this.graph?.nodes?.length)return;
    const adj=Array.from({length:this.graph.nodes.length},()=>0);
    this.graph.edges.forEach(e=>{adj[e.a]++;adj[e.b]++;});
    let unpinnedCount=0;
    this.graph.nodes.forEach((n,idx)=>{
      if(adj[idx]===2&&this.pins.has(n.id)){
        this.pins.delete(n.id);
        delete this.manualOverrides[n.id];
        unpinnedCount++;
      }
    });
    this.view.setGraph(this.graph,this.pins);
    this.render();
    this.preview();
    this.host.notify(`Unpinned ${unpinnedCount} intermediate node(s) — now hanging continuously between end anchors!`);
    if(this.state){
      this.cancelSystem(false);
      this.build(true);
      this.run(false);
    }
  });
  $('macro-chains')?.addEventListener('change',()=>{
    this.cancelSystem(false);
    this.preview();
    if(this.graph){
      this.build(true);
      this.host.notify($('macro-chains').checked?'〰 Single Curve Between Anchors enabled (Direct Spans)':'Orthogonal grid chain mode enabled');
      this.run(false);
    }
  });
  $('btn-rhino-lines')?.addEventListener('click',()=>this.exportRhinoLines());
  $('btn-rhino-points')?.addEventListener('click',()=>this.exportRhinoPoints('obj'));
  $('btn-rhino-xyz')?.addEventListener('click',()=>this.exportRhinoXYZ());
  $('btn-rhino-full')?.addEventListener('click',()=>this.exportRhinoFull());
  $('top-btn-rhino-lines')?.addEventListener('click',()=>this.exportRhinoLines());
  $('top-btn-rhino-points')?.addEventListener('click',()=>this.exportRhinoPoints('obj'));
  for(const id of ['gravity','stiffness','damping','slack','resolution','segments','subdivision-mode','zero-rest'])$(id).onchange=()=>{this.cancelSystem();this.mode=this.graph?'original':'assembly';this.render();this.preview();host.settingsChanged?.();};$('force-tolerance').onchange=()=>this.changeTolerance();
  for(const [id,name]of [['show-graph','graph'],['show-particles','particles'],['show-inserted','inserted'],['show-springs','springs'],['show-supports','supports']])$(id).onchange=()=>{this.view.visibility[name]=$(id).checked;this.view.applyVisibility();};$('show-mesh').onchange=()=>this.render();if($('mesh-opacity'))$('mesh-opacity').oninput=()=>this.render();$('show-residuals').onchange=()=>this.render();$('show-plane').onchange=()=>this.render();$('flip-plane').onchange=()=>{if(this.flipped)this.flip();};$('flip-load-factor').onchange=()=>{if(this.flipped){this.flipped.verified=false;this.flipped.test=null;this.flipped.label='Compression-form preview — unverified';$('flip-state').textContent=this.flipped.label;$('flip-metrics').textContent='Loads changed. Test Flipped Form again.';this.render();}};
  for(const id of ['particle-size','spring-width'])$(id).oninput=()=>this.view.style(Number($('particle-size').value),Number($('spring-width').value));
  this.plane=new THREE.Group();host.scene.add(this.plane);this.plane.visible=false;
  this.boxSelectActive=false;
  this.setBoxSelectMode=(active)=>{
    this.boxSelectActive=!!active;
    if($('btn-box-select'))$('btn-box-select').classList.toggle('active',this.boxSelectActive);
    if($('drag-select-mode'))$('drag-select-mode').checked=this.boxSelectActive;
    host.renderer.domElement.style.cursor=this.boxSelectActive?'crosshair':'default';
  };
  $('btn-box-select')?.addEventListener('click',()=>{
    this.setBoxSelectMode(!this.boxSelectActive);
    if(this.boxSelectActive){
      this.host.notify('Drag Select active: Drag box over vertices to pin (Hold Alt to unpin)');
    }
  });
  $('drag-select-mode')?.addEventListener('change',e=>{
    this.setBoxSelectMode(e.target.checked);
  });

  let down=null;
  let isBoxDragging=false;
  let startCoords=[0,0];
  const getMarquee=()=>{
    let m=$('selection-marquee');
    if(!m){
      m=document.createElement('div');
      m.id='selection-marquee';
      m.className='selection-marquee';
      $('viewport')?.appendChild(m);
    }
    return m;
  };

  host.renderer.domElement.addEventListener('pointerdown',e=>{
    if(e.button!==0||!this.graph||!$('pick-supports')?.checked)return;
    down=[e.clientX,e.clientY];
    const isBox=e.shiftKey||this.boxSelectActive;
    if(isBox){
      isBoxDragging=true;
      const rect=host.renderer.domElement.getBoundingClientRect();
      startCoords=[e.clientX-rect.left,e.clientY-rect.top];
      host.controls.enabled=false;
      const m=getMarquee();
      m.style.left=startCoords[0]+'px';
      m.style.top=startCoords[1]+'px';
      m.style.width='0px';
      m.style.height='0px';
      m.style.display='block';
    }
  });

  window.addEventListener('pointermove',e=>{
    if(!isBoxDragging)return;
    const rect=host.renderer.domElement.getBoundingClientRect();
    const curX=Math.max(0,Math.min(rect.width,e.clientX-rect.left));
    const curY=Math.max(0,Math.min(rect.height,e.clientY-rect.top));
    const left=Math.min(startCoords[0],curX);
    const top=Math.min(startCoords[1],curY);
    const width=Math.abs(curX-startCoords[0]);
    const height=Math.abs(curY-startCoords[1]);
    const m=getMarquee();
    m.style.left=left+'px';
    m.style.top=top+'px';
    m.style.width=width+'px';
    m.style.height=height+'px';
  });

  window.addEventListener('pointerup',e=>{
    if(isBoxDragging){
      isBoxDragging=false;
      host.controls.enabled=true;
      const m=getMarquee();
      m.style.display='none';
      const rect=host.renderer.domElement.getBoundingClientRect();
      const curX=Math.max(0,Math.min(rect.width,e.clientX-rect.left));
      const curY=Math.max(0,Math.min(rect.height,e.clientY-rect.top));
      const x1=Math.min(startCoords[0],curX);
      const x2=Math.max(startCoords[0],curX);
      const y1=Math.min(startCoords[1],curY);
      const y2=Math.max(startCoords[1],curY);
      if(x2-x1>5||y2-y1>5){
        this.boxPick(x1,y1,x2,y2,e.altKey?'unpin':'pin');
        down=null;
        return;
      }
    }
    if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4||e.button!==0||!this.graph||!$('pick-supports')?.checked)return;
    down=null;
    this.pick(e);
  });
  this.initAnchorControls();
  this.initSaveEditor();
  this.preview();
 }
 params(){return {gravity:Number($('gravity').value),stiffness:Number($('stiffness').value),damping:Number($('damping').value),slack:Number($('slack').value),targetMm:Number($('resolution').value),subdivision:$('subdivision-mode').value,segments:Number($('segments').value),forceTolerance:Number($('force-tolerance').value),density:DEFAULTS.density,zeroRest:$('zero-rest').checked};}
 activeGraph(){
  if(!this.graph)return null;
  if($('macro-chains')?.checked){
    return buildDirectAnchorGraph(this.graph,this.pins,this.customCurves||[]);
  }
  return this.graph;
 }
 serialGraph(){const g=this.activeGraph();if(!g)return null;const {mesh,...graph}=g;return graph;}
 clearResults(){this.savedHanging=null;this.flipped=null;this.testHistory=[];this.lastTest=null;this.plane.visible=false;$('test-state').textContent='Current shape not tested';$('test-metrics').textContent='Test evaluates existing positions without movement. Relax produces a separate result.';$('flip-state').textContent='Compression preview not created';$('flip-metrics').textContent='Reflection alone does not verify a compression structure.';}
 cancelSystem(clear=true){this.running=false;this.fast=false;this.busy=false;this.pendingStep=false;this.worker?.terminate();this.worker=null;this.state=null;this.topology=null;this.error='';this.budget=0;for(const request of this.requests.values())request.reject(Error('Simulation invalidated'));this.requests.clear();if(clear)this.clearResults();$('ps-run').textContent='▶ Run';if(this.graph)this.view.setGraph(this.graph,this.pins);this.preview();}
 invalidate(){this.cancelSystem();this.wfcRenderCount=null;this.graph=null;this.pins.clear();this.manualOverrides={};this.pendingOverrides=null;this.frozen=null;this.mode='assembly';this.view.clear();this.host.setMesh(false,true);$('reference-label').textContent='';$('graph-info').textContent='Complete WFC, then convert its frozen mesh.';$('support-info').textContent='No graph yet.';$('selected-node').textContent='Select an original vertex to see its valency and pin state.';$('degree-histogram').textContent='';$('convert-graph').disabled=true;$('ps-stage').textContent='WFC';this.preview();this.render();}
 onWFC(snapshot){$('convert-graph').disabled=!snapshot||snapshot.status!=='solved';if(snapshot?.kind==='connected-cubes'||snapshot?.tileFamily==='ConnectedCubes'||snapshot?.wireframe){this.wfcRenderCount=(snapshot.wireframe?.vertices||snapshot.vertices||[]).length;}else{this.wfcRenderCount=snapshot?.status==='solved'?assemblyMesh(this.host.getAssembly().catalogue,snapshot.chosen,snapshot.dims,snapshot.mask).vertices.length:null;}this.refreshCounts();}
 convert(){try{const {catalogue,snapshot}=this.host.getAssembly();if(snapshot?.status!=='solved')throw Error('Complete WFC before converting.');this.host.pauseWFC();this.cancelSystem();this.graph=null;this.pins.clear();this.view.clear();this.frozen=structuredClone(snapshot);this.graph=extractGraph(catalogue,this.frozen,{interiorOnly:$('interior-only').checked});this.pins=supportPreset(this.graph,$('support-mode').value);this.manualOverrides={};if(this.pendingOverrides)this.applyOverrides(this.pendingOverrides);this.pendingOverrides=null;this.view.setGraph(this.graph,this.pins);$('support-ids').value='';$('support-panel').open=true;$('graph-panel').open=true;$('spring-panel').open=true;this.updateGraphInfo();
  if(this.host.getAssemblyGeometryMesh){
    const meshObj=this.host.getAssemblyGeometryMesh();
    if(meshObj&&meshObj.geometry){
      const origPos=meshObj.geometry.userData.originalPositions||meshObj.geometry.attributes.position.array;
      const vCount=origPos.length/3;
      const vToNode=new Int32Array(vCount);
      const nodes=this.graph.nodes;
      const nodeHash=new Map();
      for(let n=0;n<nodes.length;n++){
        const np=nodes[n].position;
        nodeHash.set(`${Math.round(np[0]*10)}_${Math.round(np[1]*10)}_${Math.round(np[2]*10)}`,n);
      }
      for(let v=0;v<vCount;v++){
        const vx=origPos[v*3],vy=origPos[v*3+1],vz=origPos[v*3+2];
        const k=`${Math.round(vx*10)}_${Math.round(vy*10)}_${Math.round(vz*10)}`;
        if(nodeHash.has(k))vToNode[v]=nodeHash.get(k);
        else{
          let best=0,bestDist=Infinity;
          for(let n=0;n<nodes.length;n++){
            const d=(vx-nodes[n].position[0])**2+(vy-nodes[n].position[1])**2+(vz-nodes[n].position[2])**2;
            if(d<bestDist){bestDist=d;best=n;}
          }
          vToNode[v]=best;
        }
      }
      meshObj.geometry.userData.vertexToNodeMap=vToNode;
    }
  }
  this.setMode('original');this.preview();this.fit(true);this.host.settingsChanged?.();}catch(e){this.host.notify(e.message);}}
 example(){this.host.pauseWFC();this.cancelSystem();this.graph=chainExample();this.pins=supportPreset(this.graph);this.manualOverrides={};$('support-mode').value='endpoints';this.view.setGraph(this.graph,this.pins);$('spring-panel').open=true;$('support-panel').open=true;this.updateGraphInfo();this.setMode('original');this.preview();this.fit(true);this.host.settingsChanged?.();this.host.notify('Two supported endpoints, 1,000 mm span. Build, Test Current Shape, then Relax.');}
 updateGraphInfo(){if(!this.graph)return;const g=this.graph,cat=this.host.getAssembly().catalogue,t=cat?.templates?.D;$('graph-info').textContent=`${(g.stats.renderVertices||g.nodes.length).toLocaleString()} render vertices\n${g.nodes.length} original structural nodes · ${g.edges.length} links\n${g.components.length} component(s) · ${g.seams?.length||0} verified interfaces · ${g.seams?.filter(s=>s.direction===4).length||0} across Z\n${g.kind==='example'?'Two-support chain':cat?.family==='ConnectedCubes'?`Connected Cubes WFC (${g.pitchMm||25} mm cells)`:`Family ${cat?.family}: junction ${t?.nodes?.length||8} nodes / ${t?.edges?.length||12} links`}`;$('degree-histogram').textContent='Assembled valency : count  '+Object.entries(g.histogram).map(([d,n])=>`${d} : ${n}`).join(' · ');this.refreshCounts();}
 refreshCounts(){$('render-vertex-count').textContent=(this.graph?.stats.renderVertices??this.wfcRenderCount)?.toLocaleString()??'—';$('structural-node-count').textContent=(this.graph?.nodes.length||0).toLocaleString();$('simulation-particle-count').textContent=(this.state?.count||0).toLocaleString();}
 resetSupports(){if(!this.graph)return;this.cancelSystem(false);this.pins=supportPreset(this.graph,$('support-mode').value);this.manualOverrides={};this.view.setGraph(this.graph,this.pins);this.render();this.preview();this.host.settingsChanged?.();}
 applyOverrides(overrides={}){if(!this.graph)return;this.cancelSystem(false);const valid=new Set(this.graph.nodes.map(n=>n.id));this.manualOverrides={};for(const [id,fixed]of Object.entries(overrides)){if(!valid.has(id))throw Error('Unknown original support ID: '+id);fixed?this.pins.add(id):this.pins.delete(id);this.manualOverrides[id]=!!fixed;}this.view.setGraph(this.graph,this.pins);this.render();this.preview();this.host.settingsChanged?.();}
 toggleNode(id){if(!this.graph?.nodes.some(n=>n.id===id))return;this.cancelSystem(false);this.pins.has(id)?this.pins.delete(id):this.pins.add(id);this.manualOverrides[id]=this.pins.has(id);this.view.setGraph(this.graph,this.pins);if(this.mode!=='original'){this.mode='original';$('result-view').value='original';$('show-graph').checked=true;this.view.visibility.graph=true;}this.showSelected(id);this.render();this.preview();this.host.settingsChanged?.();}
 toggleIDs(){if(!this.graph)return;const ids=[...new Set($('support-ids').value.trim().split(/[\s,]+/).filter(Boolean))];if(ids.some(id=>!this.graph.nodes.some(n=>n.id===id))){this.host.notify('Unknown original vertex ID');return;}for(const id of ids)this.toggleNode(id);}
 showSelected(id){
  const n=this.graph.nodes.find(n=>n.id===id);
  if(n)$('selected-node').textContent=`${id} · assembled valency ${n.degree}\n${this.pins.has(id)?'Fixed support (Yellow Ring)':'Free original vertex'} · ${Object.hasOwn(this.manualOverrides,id)?'manual override':'automatic rule'}`;
  this.updateAnchorCard(id);
 }
 initAnchorControls(){
  const onCoordInput=()=>{
    if(!this.selectedNodeId)return;
    const x=Number($('anchor-pos-x').value);
    const y=Number($('anchor-pos-y').value);
    const z=Number($('anchor-pos-z').value);
    if(Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z)){
      this.moveSelectedAnchor(x,y,z,true);
    }
  };
  $('anchor-pos-x')?.addEventListener('change',onCoordInput);
  $('anchor-pos-y')?.addEventListener('change',onCoordInput);
  $('anchor-pos-z')?.addEventListener('change',onCoordInput);

  $('anchor-btn-z-up')?.addEventListener('click',()=>this.moveSelectedAnchor(0,0,10,false));
  $('anchor-btn-z-dn')?.addEventListener('click',()=>this.moveSelectedAnchor(0,0,-10,false));
  $('anchor-btn-z-up50')?.addEventListener('click',()=>this.moveSelectedAnchor(0,0,50,false));

  $('anchor-btn-toggle-pin')?.addEventListener('click',()=>{
    if(!this.selectedNodeId)return;
    this.toggleNode(this.selectedNodeId);
    this.updateAnchorCard(this.selectedNodeId);
  });

  $('anchor-btn-relax')?.addEventListener('click',()=>{
    this.run(true);
  });
 }
 updateAnchorCard(id){
  if(!this.graph||!id){
    if($('selected-anchor-card'))$('selected-anchor-card').style.display='none';
    return;
  }
  const n=this.graph.nodes.find(node=>node.id===id);
  if(!n){
    if($('selected-anchor-card'))$('selected-anchor-card').style.display='none';
    return;
  }
  this.selectedNodeId=id;
  if($('selected-anchor-card'))$('selected-anchor-card').style.display='block';
  if($('anchor-node-name'))$('anchor-node-name').textContent=`Point #${id}`;

  const isPinned=this.pins.has(id);
  if($('anchor-pin-badge')){
    $('anchor-pin-badge').textContent=isPinned?'Fixed Anchor (Yellow Ring)':'Free Vertex';
    $('anchor-pin-badge').style.background=isPinned?'#dcfce7':'#fee2e2';
    $('anchor-pin-badge').style.color=isPinned?'#15803d':'#b91c1c';
  }
  if($('anchor-badge-dot')){
    $('anchor-badge-dot').style.background=isPinned?'#d49a32':'#c9535e';
  }
  if($('anchor-pos-x'))$('anchor-pos-x').value=n.position[0].toFixed(1);
  if($('anchor-pos-y'))$('anchor-pos-y').value=n.position[1].toFixed(1);
  if($('anchor-pos-z'))$('anchor-pos-z').value=n.position[2].toFixed(1);
 }
 moveSelectedAnchor(dx,dy,dz,isAbsolute=false){
  if(!this.graph||!this.selectedNodeId)return;
  const n=this.graph.nodes.find(node=>node.id===this.selectedNodeId);
  if(!n)return;
  if(isAbsolute){
    n.position[0]=dx;
    n.position[1]=dy;
    n.position[2]=dz;
  }else{
    n.position[0]+=dx;
    n.position[1]+=dy;
    n.position[2]+=dz;
  }
  if($('anchor-pos-x'))$('anchor-pos-x').value=n.position[0].toFixed(1);
  if($('anchor-pos-y'))$('anchor-pos-y').value=n.position[1].toFixed(1);
  if($('anchor-pos-z'))$('anchor-pos-z').value=n.position[2].toFixed(1);

  this.pins.add(n.id);
  this.manualOverrides[n.id]=true;
  this.updateAnchorCard(n.id);

  if(this.worker){
    const g=this.activeGraph();
    const idx=g.nodes.findIndex(m=>m.id===n.id);
    if(idx>=0){
      this.worker.postMessage({
        type:'moveAnchor',
        nodeIndex:idx,
        position:n.position,
        autoStep:80
      });
    }
  }
  this.view.setGraph(this.graph,this.pins);
  this.render();
  if($('hud-z-val'))$('hud-z-val').textContent=`${n.position[2].toFixed(1)} mm`;
  if($('hud-slider-z'))$('hud-slider-z').value=n.position[2];
  this.host.notify(`Moved anchor ${n.id} to Z=${n.position[2].toFixed(1)}mm (X=${n.position[0].toFixed(1)}, Y=${n.position[1].toFixed(1)})`);
 }
 pick(event){const rect=this.host.renderer.domElement.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top,positions=this.displayPositions(),v=new THREE.Vector3();let best=-1,min=121;for(let i=0;i<this.graph.nodes.length;i++){if(!this.view.nodeLayerVisible(i))continue;v.set(...positions.slice(3*i,3*i+3)).project(this.host.camera);if(v.z< -1||v.z>1)continue;const d=((v.x+1)*rect.width/2-x)**2+((1-v.y)*rect.height/2-y)**2;if(d<min){min=d;best=i;}}if(best>=0){
  const id=this.graph.nodes[best].id;
  $('support-ids').value=id;
  this.selectedNodeId=id;
  this.showSelected(id);
  this.updateAnchorHUD(id);
  // If in original mode and node is free, toggle pin
  if(this.mode==='original'&&!this.pins.has(id)){
    this.toggleNode(id);
  }
 }}
 boxPick(x1,y1,x2,y2,mode='pin'){
  if(!this.graph?.nodes?.length)return;
  const rect=this.host.renderer.domElement.getBoundingClientRect();
  const positions=this.displayPositions();
  const v=new THREE.Vector3();
  const enclosed=[];
  for(let i=0;i<this.graph.nodes.length;i++){
    if(!this.view.nodeLayerVisible(i))continue;
    v.set(...positions.slice(3*i,3*i+3)).project(this.host.camera);
    if(v.z< -1||v.z>1)continue;
    const sx=(v.x+1)*rect.width/2;
    const sy=(1-v.y)*rect.height/2;
    if(sx>=x1&&sx<=x2&&sy>=y1&&sy<=y2){
      enclosed.push(this.graph.nodes[i].id);
    }
  }
  if(enclosed.length===0)return;
  this.cancelSystem(false);
  for(const id of enclosed){
    if(mode==='unpin'){
      this.pins.delete(id);
      this.manualOverrides[id]=false;
    }else{
      this.pins.add(id);
      this.manualOverrides[id]=true;
    }
  }
  this.view.setGraph(this.graph,this.pins);
  if(this.mode!=='original'){
    this.mode='original';
    $('result-view').value='original';
    $('show-graph').checked=true;
    this.view.visibility.graph=true;
  }
  this.render();
  this.preview();
  this.host.settingsChanged?.();
  const actionText=mode==='unpin'?'Unpinned':'Pinned';
  this.host.notify(`${actionText} ${enclosed.length} support vertices (${this.pins.size} total pinned)`);
 }
 preview(){this.refreshCounts();const has=!!this.graph;$('resolution').disabled=$('subdivision-mode').value!=='length';$('segments').disabled=$('subdivision-mode').value!=='segments';$('build-system').disabled=!has;$('reset-supports').disabled=!has;$('export-json').disabled=!has;$('export-result-obj').disabled=!has;$('test-current').disabled=!has;$('ps-solve').disabled=!has;if($('ps-instant-solve'))$('ps-instant-solve').disabled=!has;if($('top-btn-instant'))$('top-btn-instant').disabled=!has;if($('top-btn-hyper'))$('top-btn-hyper').disabled=!has;
  for(const id of ['btn-rhino-lines','btn-rhino-points','btn-rhino-xyz','btn-rhino-full','top-btn-rhino-lines','top-btn-rhino-points']){
    if($(id))$(id).disabled=!has;
  }
  for(const id of ['ps-run','ps-step','ps-reset'])$(id).disabled=!this.state;$('flip-form').disabled=!(this.state?.steps>0||this.savedHanging);$('test-flipped').disabled=!this.flipped;
  if(has){const g=this.activeGraph(),missing=unsupportedComponents(g,this.pins),allFixed=this.pins.size===g.nodes.length;$('support-info').textContent=`${this.pins.size} fixed · ${g.nodes.length-this.pins.size} original free\n${missing.length?'WARNING: unsupported component. Manually pin original vertices.':allFixed?'WARNING: all original vertices are fixed. Inserted particles remain free.':'Every component has support.'}`;try{const p=systemPlan(g,this.pins,this.params());$('system-size').textContent=`${p.particles.toLocaleString()} particles · ${p.springs.toLocaleString()} tension segments`;$('build-system').disabled=!p.withinLimit;}catch(e){$('system-size').textContent=e.message;}}
  else $('system-size').textContent='No spring system yet.';if(!this.state){$('ps-state').textContent=has?'Supports preview':'Waiting for graph';$('ps-metrics').textContent='Build a system, test its existing positions, then Relax.';if(has){$('state').textContent='Structural graph · supports preview';$('counts').textContent=this.graph.nodes.length+' original nodes';$('event').textContent=this.graph.edges.length+' actual structural links';$('stats').textContent='Valency was calculated after all interfaces were welded.';}}$('experimental-note').hidden=!$('zero-rest').checked;
 }
 autoPinUnsupported(){
  const g=this.activeGraph()||this.graph;
  if(!g?.nodes?.length)return 0;
  let missing=unsupportedComponents(g,this.pins);
  if(!missing.length&&this.pins.size>0)return 0;
  let added=0;
  const tol=Math.max(1.5,(g.pitchMm||25)*0.08);
  if(this.pins.size===0){
    const preset=supportPreset(g,'ground');
    for(const id of preset){
      this.pins.add(id);
      this.manualOverrides[id]=true;
      added++;
    }
  }
  missing=unsupportedComponents(g,this.pins);
  for(const item of missing){
    const comp=g.components[item.component];
    if(!comp||!comp.length)continue;
    let compMinZ=Infinity;
    for(const i of comp)if(g.nodes[i].position[2]<compMinZ)compMinZ=g.nodes[i].position[2];
    let compAdded=0;
    for(const i of comp){
      if(Math.abs(g.nodes[i].position[2]-compMinZ)<tol){
        this.pins.add(g.nodes[i].id);
        this.manualOverrides[g.nodes[i].id]=true;
        added++;
        compAdded++;
      }
    }
    if(compAdded===0&&comp.length>0){
      this.pins.add(g.nodes[comp[0]].id);
      this.manualOverrides[g.nodes[comp[0]].id]=true;
      added++;
    }
  }
  if(added>0){
    this.view.setGraph(this.graph,this.pins);
    this.render();
    this.preview();
  }
  return added;
 }
 build(openHanging=true){try{if(!this.graph)throw Error('Convert the completed WFC first.');
  const unsupp=unsupportedComponents(this.graph,this.pins);
  if(unsupp.length>0||!this.pins.size){this.autoPinUnsupported();}
  this.cancelSystem(false);const activeG=this.activeGraph(),plan=systemPlan(activeG,this.pins,this.params());if(!plan.withinLimit)throw Error('Spring build exceeds 60,000 particles / 120,000 segments.');this.savedHanging=null;this.flipped=null;this.plane.visible=false;const worker=new Worker(new URL('./ps-worker.mjs',import.meta.url),{type:'module'});this.worker=worker;this.busy=true;this.error='';worker.onmessage=({data:m})=>{if(this.worker!==worker)return;if(m.type==='error'){this.busy=false;this.running=false;this.error=m.message;this.requests.get(m.id)?.reject(Error(m.message));this.requests.delete(m.id);$('ps-state').textContent='Unstable';this.host.notify(m.message);return;}if(m.type==='test'||m.type==='export'){this.requests.get(m.id)?.resolve(m.data);this.requests.delete(m.id);return;}this.busy=false;if(m.topology){this.topology=m.topology;this.view.createSprings(m.topology.springs,m.state.count,m.topology.chains);}this.update(m.state);if(this.pendingStep){this.pendingStep=false;this.advance(1);}};worker.onerror=e=>{this.busy=false;this.running=false;this.error=e.message;this.host.notify(e.message);$('ps-state').textContent='Unstable';};worker.postMessage({type:'init',graph:this.serialGraph(),supports:[...this.pins],params:this.params()});if(openHanging)this.setMode('hanging');this.preview();}catch(e){this.error=e.message;this.host.notify(e.message);}}
 async ready(){const end=performance.now()+20000;while((!this.state||this.busy)&&!this.error){if(performance.now()>end)throw Error('Worker did not become ready');await delay(20);}if(this.error)throw Error(this.error);}
 async pause(){this.running=false;$('ps-run').textContent='▶ Run';await this.ready();}
 request(type,extra={}){if(!this.worker)return Promise.reject(Error('Build a spring system first'));const id=++this.requestId;return new Promise((resolve,reject)=>{this.requests.set(id,{resolve,reject});this.worker.postMessage({type,id,...extra});});}
 async changeTolerance(){const value=Number($('force-tolerance').value);if(!(value>0&&value<=100)){$('force-tolerance').value=this.lastTolerance;this.host.notify('Tolerance must be positive and at most 100 N');return;}try{this.lastTolerance=value;if(this.worker){await this.pause();this.worker.postMessage({type:'tolerance',value});}if(this.flipped){this.flipped.verified=false;this.flipped.label='Compression-form preview — unverified';$('flip-state').textContent=this.flipped.label;}$('test-state').textContent='Tolerance changed — test current positions again';this.host.settingsChanged?.();}catch(e){this.host.notify(e.message);}}
 update(state){this.state=state;this.preview();const m=state.metrics,status=this.running?state.status:state.status==='Ready'?'Ready':['Equilibrium reached','Unsupported','Unstable','Not converged'].includes(state.status)?state.status:'Paused';$('ps-state').textContent=status;$('ps-metrics').textContent=`Undamped residual ${m.residualMax.toExponential(3)} N\nAbsolute tolerance ${m.forceTolerance.toExponential(3)} N\nLoad / reaction imbalance ${m.forceImbalanceN.toExponential(2)} N (${m.forceImbalancePercent.toFixed(4)}%)\nMoment imbalance ${m.momentImbalanceNm.toExponential(2)} N·m\nSpeed ${m.speedMax.toExponential(2)} m/s · limit 1e−4\nAnchor drift ${(m.fixedDriftM*1000).toExponential(1)} mm\n${state.consecutive}/60 passing steps · ${state.steps.toLocaleString()} DR cycles`;$('state').textContent='Dynamic Relaxation · '+status;$('counts').textContent=state.count.toLocaleString()+' simulation particles';$('event').textContent=`r_max ${m.residualMax.toExponential(3)} N / tolerance ${m.forceTolerance.toExponential(3)} N · ${state.consecutive}/60 passing`;$('stats').textContent=`${state.steps.toLocaleString()} DR cycles · ${this.pins.size} supports · ${state.count-state.originalCount} inserted particles, all free`;$('progress').style.width=(state.status==='Equilibrium reached'?100:state.consecutive/60*100)+'%';if(['Equilibrium reached','Unsupported','Unstable','Not converged'].includes(state.status)){this.running=false;$('ps-run').textContent='▶ Run';}this.render();this.fit(false);}
 async run(fast=false){try{
  this.busy=false;
  if(this.running&&!fast){await this.pause();$('ps-state').textContent='Paused';return;}
  const activeG=this.activeGraph()||this.graph;
  const missing=unsupportedComponents(activeG,this.pins);
  if(missing.length>0||!this.pins.size){
    const added=this.autoPinUnsupported();
    this.host.notify(`Auto-anchored ${added} base support(s) · Simulating live!`);
    this.cancelSystem(false);
  }
  if(!this.state){this.build();await this.ready();}
  if(this.state.status==='Unsupported'||(this.state.unsupported&&this.state.unsupported.length>0)){
    this.autoPinUnsupported();
    this.build();
    await this.ready();
  }
  if(['Equilibrium reached','Not converged','Unstable'].includes(this.state.status)){this.reset();await this.ready();}
  this.setMode('hanging');this.running=true;this.fast=fast;this.budget=0;$('ps-run').textContent='Ⅱ Pause';$('ps-state').textContent='Running';
 }catch(e){this.host.notify(e.message);}}
 step(){if(!this.worker)return;this.running=false;$('ps-run').textContent='▶ Run';this.busy=false;this.advance(1);}
 advance(count,duration=25){
  if(!this.worker)return;
  if(this.busy&&performance.now()-(this.busySince||0)>300)this.busy=false;
  if(this.busy)return;
  this.busy=true;
  this.busySince=performance.now();
  this.worker.postMessage({type:'advance',count,duration});
 }
 reset(){if(!this.worker)return;this.running=false;this.fast=false;this.pendingStep=false;this.budget=0;this.busy=true;this.savedHanging=null;this.flipped=null;this.plane.visible=false;$('flip-state').textContent='Compression preview not created';$('ps-run').textContent='▶ Run';this.worker.postMessage({type:'reset'});this.setMode('hanging');}
 tick(dt){
  if(this.running&&!this.busy){
    const speed=this.speedMultiplier||25;
    if(this.fast||speed>=100){
      this.advance(4096,50);
    } else {
      const rate=Math.max(240,240*speed);
      this.budget+=dt*rate;
      if(this.budget>=1){
        const n=Math.min(Math.floor(this.budget),speed*32);
        this.budget-=n;
        this.advance(n,Math.min(40,10+speed));
      }
    }
  }
  if(this.view.lines)this.view.lines.material.uniforms.resolution.value.copy(this.host.renderer.getSize(new THREE.Vector2()));
 }
 async instantSolve(){
  try{
    if(!this.graph){
      this.host.notify('Build or convert structural graph first');
      return;
    }
    const missing=unsupportedComponents(this.graph,this.pins);
    if(missing.length>0||!this.pins.size){
      const added=this.autoPinUnsupported();
      this.host.notify(`Auto-pinned ${added} base support(s)`);
      this.cancelSystem(false);
    }
    if(!this.state){
      this.build(true);
      await this.ready();
    }
    if(this.state.status==='Unsupported'){
      this.autoPinUnsupported();
      this.build(true);
      await this.ready();
    }
    if(['Equilibrium reached','Not converged','Unstable'].includes(this.state.status)){
      this.reset();
      await this.ready();
    }
    this.setMode('hanging');
    this.running=false;
    this.busy=true;
    $('ps-run').textContent='▶ Run';
    $('ps-state').textContent='Solving (Hyper)...';
    this.host.notify('🚀 Solving to equilibrium at hyper speed...');

    const startTime=performance.now();
    const solverWorker=this.worker;
    await new Promise((resolve)=>{
      let maxBatches=30;
      const cleanup=()=>{
        solverWorker?.removeEventListener('message',handler);
        this.busy=false;
        resolve();
      };
      const handler=({data:m})=>{
        if(this.worker!==solverWorker){
          cleanup();
          return;
        }
        if(m.type==='state'){
          this.busy=false;
          this.update(m.state);
          maxBatches--;
          if(m.done||maxBatches<=0||['Equilibrium reached','Unsupported','Unstable','Not converged'].includes(m.state.status)){
            cleanup();
            const elapsedMs=(performance.now()-startTime).toFixed(0);
            this.host.notify(`⚡ Equilibrium reached in ${this.state.steps.toLocaleString()} cycles (${elapsedMs} ms)! Residual: ${this.state.metrics.residualMax.toExponential(2)} N`);
          } else {
            this.busy=true;
            solverWorker.postMessage({type:'solve',maxSteps:10000,duration:100});
          }
        } else if(m.type==='error'){
          cleanup();
        }
      };
      solverWorker.addEventListener('message',handler);
      solverWorker.postMessage({type:'solve',maxSteps:10000,duration:100});
    });
  }catch(e){
    this.busy=false;
    this.host.notify('Solve error: '+e.message);
  }
 }
 async testCurrent(){try{const mode=this.mode;if(!this.state){this.build(false);await this.ready();this.mode=mode;}$('test-state').textContent='Testing existing positions…';await this.pause();const positions=this.displayPositions(),kind=this.mode==='original'||this.mode==='assembly'?'original':this.mode==='flipped'?'flipped':'hanging';if(kind==='flipped'){this.testFlip();return;}const beforeSteps=this.state.steps,result=await this.request('test',{positions,kind});if(this.state.steps!==beforeSteps)throw Error('Integration advanced during the static test');this.lastTest=result;this.testHistory.push(result);$('test-state').textContent=`${kind==='original'?'Original':'Current hanging'} shape test: ${result.pass?'PASS':'FAIL'} — no movement`;$('test-metrics').textContent=`r_max ${result.residualMaxN.toExponential(3)} N · tolerance ${result.toleranceN.toExponential(3)} N\nResidual ${result.residualPass?'PASS':'FAIL'} · overall balance ${result.balancePass?'PASS':'FAIL'}\n${result.message}\nPositions ${result.positionFingerprint} · ${beforeSteps} cycles (unchanged)`;$('test-state').parentElement.classList.toggle('pass',result.pass);$('test-state').parentElement.classList.toggle('fail',!result.pass);this.render();}catch(e){this.host.notify(e.message);$('test-state').textContent='Test could not run: '+e.message;}}
 async systemData(){if(this.worker)return this.request('export');if(this.savedHanging)return this.savedHanging;throw Error('Build and relax a system first');}
 async flip(){try{if(this.state)await this.pause();const source=await this.systemData();if(!(source.steps>0))throw Error('Run Relax before flipping.');this.savedHanging=source;this.flipped=makeCompressionPreview(source,Number($('flip-plane').value));this.createPlane();$('flip-state').textContent=this.flipped.label;$('flip-metrics').textContent=this.flipped.memberLaw;this.setMode('flipped');this.preview();this.fit(true);}catch(e){this.host.notify(e.message);}}
 testFlip(){try{if(!this.flipped)throw Error('Create a flipped preview first');const factor=Number($('flip-load-factor').value);if(!(factor>=0&&factor<=3))throw Error('Downward load factor must be 0–3');const result=testFlippedForm(this.flipped,{gravity:this.flipped.sourceParameters.gravity*factor,forceTolerance:this.params().forceTolerance});this.flipped.test=result;this.flipped.verified=result.pass;this.flipped.label=result.label;$('flip-state').textContent=result.label;$('flip-metrics').textContent=`Compression-only axial law · downward load × ${factor}\nr_max ${result.residualMaxN.toExponential(3)} N · tolerance ${result.toleranceN.toExponential(3)} N\nLoad / reaction imbalance ${result.metrics.forceImbalanceN.toExponential(3)} N\n${result.message}\n${result.limitations}`;$('flip-state').parentElement.classList.toggle('pass',result.pass);$('flip-state').parentElement.classList.toggle('fail',!result.pass);this.render();return result;}catch(e){this.host.notify(e.message);$('flip-state').textContent='Compression test failed: '+e.message;}}
 createPlane(){for(const m of [...this.plane.children]){this.plane.remove(m);m.geometry.dispose();m.material.dispose();}const positions=this.flipped.positions,x=[],y=[];for(let i=0;i<positions.length;i+=3){x.push(positions[i]);y.push(positions[i+1]);}const width=Math.max(150,Math.max(...x)-Math.min(...x))*1.25,depth=Math.max(150,Math.max(...y)-Math.min(...y))*1.25,g=new THREE.PlaneGeometry(width,depth),m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:'#CDA5AE',transparent:true,opacity:.055,side:THREE.DoubleSide,depthWrite:false})),e=new THREE.LineSegments(new THREE.EdgesGeometry(g),new THREE.LineBasicMaterial({color:'#b6a0a6',transparent:true,opacity:.5}));this.plane.add(m,e);this.plane.position.set((Math.min(...x)+Math.max(...x))/2,(Math.min(...y)+Math.max(...y))/2,this.flipped.planeZmm);}
 setMode(mode,fitView=false){if(mode==='flipped'&&!this.flipped){this.host.notify('Use Flip Form after relaxing.');$('result-view').value=this.mode;return;}this.mode=mode;$('result-view').value=mode;if(mode==='original'){$('show-graph').checked=true;this.view.visibility.graph=true;}if(mode==='flipped')$('export-stage').value='flipped';else if(mode==='hanging')$('export-stage').value='hanging';else $('export-stage').value='original';this.render();if(fitView)this.fit(true);}
 displayPositions(){if(this.mode==='flipped'&&this.flipped)return this.flipped.positions;if(this.mode==='original'||this.mode==='assembly')return this.topology?.initial||this.graph?.nodes.flatMap(n=>n.position)||[];return this.state?.positions||this.savedHanging?.particles.flatMap(p=>p.position)||this.graph?.nodes.flatMap(n=>n.position)||[];}
 render(){const active=!!this.graph,flip=this.mode==='flipped';this.view.group.visible=active&&this.mode!=='assembly';this.host.setMesh(active&&this.mode!=='assembly',!flip&&($('show-mesh').checked||this.mode==='assembly'));this.plane.visible=flip&&!!this.flipped&&$('show-plane').checked;const positions=this.displayPositions();if(this.topology&&positions.length===this.state?.count*3)this.view.update(positions);
  if(this.host.getAssemblyGeometryMesh){
    const meshObj=this.host.getAssemblyGeometryMesh();
    if(meshObj&&meshObj.geometry){
      const posAttr=meshObj.geometry.attributes.position;
      const origPos=meshObj.geometry.userData.originalPositions;
      if(origPos&&posAttr){
        if(this.mode==='original'||this.mode==='assembly'||!positions.length){
          posAttr.array.set(origPos);
          posAttr.needsUpdate=true;
          meshObj.geometry.computeVertexNormals();
        }else if(meshObj.geometry.userData.vertexToNodeMap){
          const vToNode=meshObj.geometry.userData.vertexToNodeMap;
          for(let v=0;v<vToNode.length;v++){
            const n=vToNode[v];
            if(n>=0&&n*3+2<positions.length){
              posAttr.setXYZ(v,positions[n*3],positions[n*3+1],positions[n*3+2]);
            }
          }
          posAttr.needsUpdate=true;
          meshObj.geometry.computeVertexNormals();
        }
      }
    }
  }
  const residuals=flip?this.flipped?.test?.residuals:this.mode==='original'?this.topology?.initialResiduals:this.state?.residuals;this.view.setResiduals(residuals,this.params().forceTolerance,$('show-residuals').checked);const label=flip?`${this.flipped.label}\nReflection plane Z = ${this.flipped.planeZmm} mm · hanging result retained`:this.mode==='hanging'?'Hanging network · actual particle positions · original mesh is a presentation reference':this.mode==='original'?'Original structural graph / initial chains · undeformed positions':'Source tile assembly · structural graph is separate';$('view-provenance').textContent=label;$('reference-label').textContent=active?label:'';$('ps-stage').textContent=flip?'COMPRESSION PREVIEW':this.mode==='hanging'?'DYNAMIC RELAXATION':this.mode==='original'?'ORIGINAL GRAPH':'WFC';}
 fit(force=false){if(!this.graph||(!force&&(this.interacting||performance.now()<(this.userUntil||0))))return;const positions=this.displayPositions(),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<positions.length;i++){const k=i%3;lo[k]=Math.min(lo[k],positions[i]);hi[k]=Math.max(hi[k],positions[i]);}if(this.mode==='flipped'){lo[2]=Math.min(lo[2],this.flipped.planeZmm);hi[2]=Math.max(hi[2],this.flipped.planeZmm);}if(!positions.length)return;this.host.floorAt(lo[2]-15);if(!force&&this.lastBounds&&lo.every((v,k)=>v>=this.lastBounds.lo[k]-40)&&hi.every((v,k)=>v<=this.lastBounds.hi[k]+40))return;this.lastBounds={lo,hi};const center=new THREE.Vector3(...lo.map((v,k)=>(v+hi[k])/2)),size=new THREE.Vector3(...lo.map((v,k)=>hi[k]-v)),radius=Math.max(size.length(),150),camera=this.host.camera,dir=camera.position.clone().sub(this.host.controls.target).normalize(),distance=radius/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2)))*Math.max(1,1/camera.aspect)*1.3;camera.position.copy(center).addScaledVector(dir,distance);camera.near=.05;camera.far=Math.max(10000,distance+radius*20);camera.updateProjectionMatrix();this.host.controls.target.copy(center);this.host.controls.update();}
 async data(stage=$('export-stage').value){if(!this.graph)throw Error('No structural graph to export');const common={version:3,stage,units:'mm',tileFamily:this.graph.tileFamily||'chain-example',configuration:this.host.getConfiguration?.(),graph:this.serialGraph(),supports:[...this.pins],tests:this.testHistory};if(stage==='original')return {...common,positions:this.topology?.initial||this.graph.nodes.flatMap(n=>n.position),members:this.topology?.springs.map(([a,b])=>({a,b}))||this.graph.edges,parameters:this.params(),status:'Original geometry — not a relaxed result'};if(stage==='flipped'){if(!this.flipped)throw Error('Create a flipped form first');return {...common,...this.flipped,stage,limitations:'Axial compression preview only; shell behaviour, buckling and strength are not verified.'};}const source=await this.systemData();return {...common,...source,stage:'hanging',positions:source.particles.flatMap(p=>p.position),members:source.springs};}
 async exportJSON(){try{const data=await this.data();this.lastJSON=data;this.host.notify(await this.host.output.save(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),`ps4-${data.tileFamily}-${data.stage}-${Date.now()}.json`,'exports'));}catch(e){this.host.notify(e.message);}}

 async exportOBJ(){
  try{
    const data=await this.data();
    const polylines=joinSegmentsToPolylines(data.members);
    let obj=`# PS system 4 | ${data.stage} | millimetres | joined continuous cable polylines\n# ${data.label||data.status}\n`;
    for(let i=0;i<data.positions.length;i+=3){
      obj+='v '+data.positions.slice(i,i+3).map(n=>Number(n.toFixed(8))).join(' ')+'\n';
    }
    for(const poly of polylines){
      obj+=`l ${poly.map(idx => idx + 1).join(' ')}\n`;
    }
    this.host.notify(await this.host.output.save(new Blob([obj],{type:'text/plain'}),`ps4-${data.tileFamily}-${data.stage}-${Date.now()}.obj`,'exports'));
  }catch(e){this.host.notify(e.message);}
 }

 async exportRhinoLines(){
  try{
    if(!this.graph)throw Error('Convert the assembly to structural graph before exporting for Rhino.');
    const stage=$('export-stage')?.value||this.mode||'hanging';
    const data=await this.data(stage);
    const tileFamily=this.graph?.tileFamily||'ConnectedCubes';
    const pos=(stage===this.mode)?this.displayPositions():data.positions;
    if(!pos||!pos.length)throw Error('No line positions found to export.');

    // Join segments into continuous polylines (not fragmented segments!)
    const polylines=joinSegmentsToPolylines(data.members);
    if(!polylines.length)throw Error('No line elements found.');

    let obj=`# Rhino 3D Compatible Structural Polylines (Curves)\n`;
    obj+=`# Units: millimeters (Z-Up)\n`;
    obj+=`# Stage: ${stage.toUpperCase()}\n`;
    obj+=`# Structure: Joined Continuous Polylines (Total: ${polylines.length} curves, NO DISCONNECTED SEGMENTS)\n`;
    obj+=`# Generator: Connected Cubes PS System 4 Dynamic Relaxation\n\n`;

    const groupName=`RHINO_JOINED_CURVES_${stage.toUpperCase()}`;
    obj+=`g ${groupName}\n`;
    obj+=`o ${groupName}\n\n`;

    for(let i=0;i<pos.length;i+=3){
      obj+=`v ${Number(pos[i].toFixed(4))} ${Number(pos[i+1].toFixed(4))} ${Number(pos[i+2].toFixed(4))}\n`;
    }

    obj+=`\n# Joined Polyline Curves (${polylines.length} curves)\n`;
    for(const poly of polylines){
      obj+=`l ${poly.map(idx => idx + 1).join(' ')}\n`;
    }

    const filename=`rhino-lines-${tileFamily.toLowerCase()}-${stage}-${Date.now()}.obj`;
    this.host.notify(await this.host.output.save(new Blob([obj],{type:'text/plain'}),filename,'exports'));
    this.host.notify(`Exported ${polylines.length} joined polyline curve(s) to Rhino OBJ.`);
  }catch(e){this.host.notify('Rhino lines export error: '+e.message);}
 }

 async exportRhinoPoints(format='obj'){
  try{
    if(!this.graph)throw Error('Convert the assembly to structural graph before exporting for Rhino.');
    const stage=$('export-stage')?.value||this.mode||'hanging';
    const data=await this.data(stage);
    const tileFamily=this.graph?.tileFamily||'ConnectedCubes';
    const pos=(stage===this.mode)?this.displayPositions():data.positions;
    const origCount=this.graph?.nodes?.length||0;
    const totalPoints=pos.length/3;
    const pinIds=new Set(this.pins||[]);

    // Only export points that are visible in the app
    const showSupports=$('show-supports')?$('show-supports').checked:true;
    const showVertices=$('show-particles')?$('show-particles').checked:true;
    const showInserted=$('show-inserted')?$('show-inserted').checked:false;

    const supportIndices=[];
    const vertexIndices=[];
    const insertedIndices=[];

    for(let i=0;i<totalPoints;i++){
      if(i<origCount){
        const node=this.graph.nodes[i];
        const isSupport=node&&pinIds.has(node.id);
        if(isSupport){
          if(showSupports) supportIndices.push(i);
        } else {
          if(showVertices) vertexIndices.push(i);
        }
      } else {
        if(showInserted) insertedIndices.push(i);
      }
    }

    const allVisible=[...supportIndices,...vertexIndices,...insertedIndices];
    if(!allVisible.length){
      throw Error('No points are currently visible in the app viewport. Enable Fixed Supports or Original Vertices in the View panel.');
    }

    let obj=`# Rhino 3D Compatible Structural Points\n`;
    obj+=`# Units: millimeters (Z-Up)\n`;
    obj+=`# Stage: ${stage.toUpperCase()}\n`;
    obj+=`# Direct Rhino Point Entities (p) · ONLY Visible Points (Total: ${allVisible.length})\n`;
    obj+=`# Generator: Connected Cubes PS System 4 Dynamic Relaxation\n\n`;

    // Map particle index -> 1-based vertex index in the OBJ (no duplicate vertices!)
    const vMap=new Map();
    let vIdx=1;
    for(const i of allVisible){
      const x=Number(pos[i*3].toFixed(4));
      const y=Number(pos[i*3+1].toFixed(4));
      const z=Number(pos[i*3+2].toFixed(4));
      obj+=`v ${x} ${y} ${z}\n`;
      vMap.set(i, vIdx++);
    }

    if(supportIndices.length>0){
      obj+=`\ng RHINO_FIXED_SUPPORTS\no RHINO_FIXED_SUPPORTS\n`;
      for(const i of supportIndices){
        obj+=`p ${vMap.get(i)}\n`;
      }
    }

    if(vertexIndices.length>0){
      obj+=`\ng RHINO_STRUCTURAL_VERTICES\no RHINO_STRUCTURAL_VERTICES\n`;
      for(const i of vertexIndices){
        obj+=`p ${vMap.get(i)}\n`;
      }
    }

    if(insertedIndices.length>0){
      obj+=`\ng RHINO_CHAIN_PARTICLES\no RHINO_CHAIN_PARTICLES\n`;
      for(const i of insertedIndices){
        obj+=`p ${vMap.get(i)}\n`;
      }
    }

    const filename=`rhino-points-${tileFamily.toLowerCase()}-${stage}-${Date.now()}.obj`;
    this.host.notify(await this.host.output.save(new Blob([obj],{type:'text/plain'}),filename,'exports'));
    this.host.notify(`Exported ${allVisible.length} visible points (${supportIndices.length} supports, ${vertexIndices.length} vertices${insertedIndices.length?', '+insertedIndices.length+' chain particles':''}) to Rhino.`);
  }catch(e){this.host.notify('Rhino points export error: '+e.message);}
 }

 async exportRhinoXYZ(){
  try{
    if(!this.graph)throw Error('Convert the assembly to structural graph before exporting for Rhino.');
    const stage=$('export-stage')?.value||this.mode||'hanging';
    const data=await this.data(stage);
    const tileFamily=this.graph?.tileFamily||'ConnectedCubes';
    const pos=(stage===this.mode)?this.displayPositions():data.positions;
    const origCount=this.graph?.nodes?.length||0;
    const totalPoints=pos.length/3;
    const pinIds=new Set(this.pins||[]);

    const showSupports=$('show-supports')?$('show-supports').checked:true;
    const showVertices=$('show-particles')?$('show-particles').checked:true;
    const showInserted=$('show-inserted')?$('show-inserted').checked:false;

    let txt=`# Rhino Point Coordinates Table (mm, Z-Up)\n# Stage: ${stage.toUpperCase()}\n# Format: X, Y, Z, Layer, ID, Type\n`;
    let count=0;

    for(let i=0;i<totalPoints;i++){
      const x=Number(pos[i*3].toFixed(4));
      const y=Number(pos[i*3+1].toFixed(4));
      const z=Number(pos[i*3+2].toFixed(4));

      if(i<origCount){
        const node=this.graph.nodes[i];
        const isSupport=node&&pinIds.has(node.id);
        if(isSupport&&showSupports){
          txt+=`${x},${y},${z},RHINO_FIXED_SUPPORTS,${node.id},Support\n`;
          count++;
        }else if(!isSupport&&showVertices){
          txt+=`${x},${y},${z},RHINO_STRUCTURAL_VERTICES,${node?node.id:i},Vertex\n`;
          count++;
        }
      }else if(showInserted){
        txt+=`${x},${y},${z},RHINO_CHAIN_PARTICLES,p${i},ChainParticle\n`;
        count++;
      }
    }

    if(count===0) throw Error('No points are currently visible in the app viewport to export.');

    const filename=`rhino-points-${tileFamily.toLowerCase()}-${stage}-${Date.now()}.xyz`;
    this.host.notify(await this.host.output.save(new Blob([txt],{type:'text/plain'}),filename,'exports'));
    this.host.notify(`Exported ${count} visible points coordinates to XYZ.`);
  }catch(e){this.host.notify('Rhino XYZ export error: '+e.message);}
 }

 async exportRhinoFull(){
  try{
    if(!this.graph)throw Error('Convert the assembly to structural graph before exporting for Rhino.');
    const stage=$('export-stage')?.value||this.mode||'hanging';
    const data=await this.data(stage);
    const tileFamily=this.graph?.tileFamily||'ConnectedCubes';
    const pos=(stage===this.mode)?this.displayPositions():data.positions;
    const origCount=this.graph?.nodes?.length||0;
    const totalPoints=pos.length/3;
    const pinIds=new Set(this.pins||[]);

    const showSupports=$('show-supports')?$('show-supports').checked:true;
    const showVertices=$('show-particles')?$('show-particles').checked:true;
    const showInserted=$('show-inserted')?$('show-inserted').checked:false;

    let obj=`# Complete Rhino 3D Multi-Layer Model (Joined Curves + Visible Points + Mesh)\n`;
    obj+=`# Units: millimeters (Z-Up)\n`;
    obj+=`# Stage: ${stage.toUpperCase()}\n`;
    obj+=`# Generator: Connected Cubes PS System 4 Dynamic Relaxation\n\n`;

    let vOffset=0;

    // 1. Export Joined Lines (Polylines)
    if(pos.length>0&&data.members?.length){
      const polylines=joinSegmentsToPolylines(data.members);
      const linesGroup=`RHINO_JOINED_CURVES_${stage.toUpperCase()}`;
      obj+=`g ${linesGroup}\n`;
      obj+=`o ${linesGroup}\n`;
      const baseLineV=vOffset;
      for(let i=0;i<pos.length;i+=3){
        obj+=`v ${Number(pos[i].toFixed(4))} ${Number(pos[i+1].toFixed(4))} ${Number(pos[i+2].toFixed(4))}\n`;
      }
      for(const poly of polylines){
        obj+=`l ${poly.map(idx => idx + baseLineV + 1).join(' ')}\n`;
      }
      vOffset+=pos.length/3;
      obj+=`\n`;
    }

    // 2. Export ONLY Visible Points (No duplicates!)
    const supportIndices=[];
    const vertexIndices=[];
    const insertedIndices=[];
    for(let i=0;i<totalPoints;i++){
      if(i<origCount){
        const node=this.graph.nodes[i];
        const isSupport=node&&pinIds.has(node.id);
        if(isSupport&&showSupports) supportIndices.push(i);
        else if(!isSupport&&showVertices) vertexIndices.push(i);
      } else if(showInserted){
        insertedIndices.push(i);
      }
    }

    if(supportIndices.length>0){
      obj+=`g RHINO_FIXED_SUPPORTS\no RHINO_FIXED_SUPPORTS\n`;
      for(const i of supportIndices){
        obj+=`p ${i+1}\n`; // references vertex in baseLineV
      }
      obj+=`\n`;
    }
    if(vertexIndices.length>0){
      obj+=`g RHINO_STRUCTURAL_VERTICES\no RHINO_STRUCTURAL_VERTICES\n`;
      for(const i of vertexIndices){
        obj+=`p ${i+1}\n`;
      }
      obj+=`\n`;
    }
    if(insertedIndices.length>0){
      obj+=`g RHINO_CHAIN_PARTICLES\no RHINO_CHAIN_PARTICLES\n`;
      for(const i of insertedIndices){
        obj+=`p ${i+1}\n`;
      }
      obj+=`\n`;
    }

    // 3. Export 3D Mesh
    if(this.host.getAssemblyGeometryMesh){
      const meshObj=this.host.getAssemblyGeometryMesh();
      if(meshObj&&meshObj.geometry){
        const geom=meshObj.geometry;
        const posAttr=geom.attributes.position;
        if(posAttr&&posAttr.count>0){
          obj+=`g RHINO_3D_SURFACE_MESH\n`;
          obj+=`o RHINO_3D_SURFACE_MESH\n`;
          const baseMeshV=vOffset;
          for(let i=0;i<posAttr.count;i++){
            obj+=`v ${Number(posAttr.getX(i).toFixed(4))} ${Number(posAttr.getY(i).toFixed(4))} ${Number(posAttr.getZ(i).toFixed(4))}\n`;
          }
          if(geom.index){
            const idx=geom.index.array;
            for(let i=0;i<idx.length;i+=3){
              obj+=`f ${idx[i]+baseMeshV+1} ${idx[i+1]+baseMeshV+1} ${idx[i+2]+baseMeshV+1}\n`;
            }
          }else{
            for(let i=0;i<posAttr.count;i+=3){
              obj+=`f ${i+baseMeshV+1} ${i+1+baseMeshV+1} ${i+2+baseMeshV+1}\n`;
            }
          }
          vOffset+=posAttr.count;
          obj+=`\n`;
        }
      }
    }

    const filename=`rhino-model-${tileFamily.toLowerCase()}-${stage}-${Date.now()}.obj`;
    this.host.notify(await this.host.output.save(new Blob([obj],{type:'text/plain'}),filename,'exports'));
    this.host.notify('Exported complete multi-layer Rhino model (joined curves + visible points + mesh).');
  }catch(e){this.host.notify('Rhino full model export error: '+e.message);}
 }

 initSaveEditor(){
  const dialog = $('ps-save-editor-dialog');
  if(!dialog) return;

  let activeTab = 'params';
  const tabBtns = dialog.querySelectorAll('.ps-se-tab-btn');
  const panes = dialog.querySelectorAll('.ps-se-pane');

  const setTab = (tabName) => {
    activeTab = tabName;
    tabBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.psTab === tabName));
    panes.forEach(pane => pane.classList.toggle('active', pane.id === `ps-se-pane-${tabName}`));
    if(tabName === 'json'){
      this.refreshSaveEditorJSON();
    }else if(tabName === 'slots'){
      this.renderSnapshotSlots();
    }else if(tabName === 'supports'){
      this.renderSupportChips();
    }
  };
  tabBtns.forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.psTab)));

  // Open buttons
  $('ps-save-editor-btn-header')?.addEventListener('click', () => this.openSaveEditor('params'));
  $('ps-save-editor-btn-banner')?.addEventListener('click', () => this.openSaveEditor('params'));

  // Close buttons
  $('ps-se-close')?.addEventListener('click', () => dialog.close());
  $('ps-se-cancel')?.addEventListener('click', () => dialog.close());

  // Populate & Update Badge
  this.populateSaveEditorForm = () => {
    if($('ps-se-gravity')) $('ps-se-gravity').value = $('gravity').value;
    if($('ps-se-stiffness')) $('ps-se-stiffness').value = $('stiffness').value;
    if($('ps-se-damping')) $('ps-se-damping').value = $('damping').value;
    if($('ps-se-slack')) $('ps-se-slack').value = $('slack').value;
    if($('ps-se-tolerance')) $('ps-se-tolerance').value = $('force-tolerance').value;
    if($('ps-se-zero-rest')) $('ps-se-zero-rest').checked = $('zero-rest').checked;
    if($('ps-se-subdiv-mode')) $('ps-se-subdiv-mode').value = $('subdivision-mode').value;
    if($('ps-se-resolution')) $('ps-se-resolution').value = $('resolution').value;
    if($('ps-se-segments')) $('ps-se-segments').value = $('segments').value;
    if($('ps-se-flip-plane')) $('ps-se-flip-plane').value = $('flip-plane').value;
    if($('ps-se-load-factor')) $('ps-se-load-factor').value = $('flip-load-factor').value;

    const stage = (this.mode || 'hanging').toUpperCase();
    const count = this.state?.count || this.graph?.nodes.length || 0;
    const rMax = this.state?.metrics?.residualMax !== undefined ? `${this.state.metrics.residualMax.toExponential(2)} N` : '—';
    if($('ps-se-badge')) {
      $('ps-se-badge').textContent = `${stage} · ${count} particles · ${this.pins.size} supports · r_max: ${rMax}`;
    }
    this.renderSupportChips();
  };

  // Render Support Chips
  this.renderSupportChips = () => {
    const container = $('ps-se-pins-chips');
    if(!container) return;
    container.innerHTML = '';
    const pinList = [...this.pins].sort((a,b) => (typeof a === 'number' && typeof b === 'number') ? a - b : String(a).localeCompare(String(b)));
    if($('ps-se-pins-count')) $('ps-se-pins-count').textContent = `${pinList.length} fixed pins`;

    if(pinList.length === 0){
      container.innerHTML = '<span style="color:#94a3b8;font-size:11px;font-style:italic;">No support pins set yet. Add IDs below or click Auto-Pin Base.</span>';
      return;
    }

    pinList.forEach(id => {
      const chip = document.createElement('span');
      chip.className = 'ps-pin-chip';
      chip.innerHTML = `<span>Node #${id}</span><button type="button" class="ps-pin-chip-del" title="Remove pin #${id}">×</button>`;
      chip.querySelector('.ps-pin-chip-del').addEventListener('click', () => {
        this.pins.delete(id);
        delete this.manualOverrides[id];
        this.view.setGraph(this.graph, this.pins);
        this.render();
        this.preview();
        this.renderSupportChips();
      });
      container.appendChild(chip);
    });
  };

  // Add Pin Input
  $('ps-se-pin-add')?.addEventListener('click', () => {
    const raw = $('ps-se-pin-input')?.value || '';
    const parts = raw.split(/[,;\s]+/).filter(Boolean);
    let added = 0;
    parts.forEach(p => {
      const num = Number(p);
      const id = isNaN(num) ? p : num;
      if(this.graph && this.graph.nodes.some(n => n.id === id)){
        this.pins.add(id);
        this.manualOverrides[id] = true;
        added++;
      }
    });
    if(added > 0){
      this.view.setGraph(this.graph, this.pins);
      this.render();
      this.preview();
      this.renderSupportChips();
      this.setSaveEditorMsg(`✓ Added ${added} support pin(s)`);
    } else {
      this.setSaveEditorMsg('Node ID not found in current graph');
    }
    if($('ps-se-pin-input')) $('ps-se-pin-input').value = '';
  });

  // Pin Presets
  $('ps-se-preset-autobase')?.addEventListener('click', () => {
    this.autoPinUnsupported();
    this.renderSupportChips();
    this.setSaveEditorMsg(`✓ Auto-pinned base supports on all components (${this.pins.size} total)`);
  });
  $('ps-se-preset-ground')?.addEventListener('click', () => {
    if(this.graph) {
      this.pins = new Set(supportPreset(this.graph, 'ground'));
      this.manualOverrides = {};
      this.view.setGraph(this.graph, this.pins);
      this.render();
      this.preview();
      this.renderSupportChips();
      this.setSaveEditorMsg(`✓ Set Ground supports (${this.pins.size} pins)`);
    }
  });
  $('ps-se-preset-perimeter')?.addEventListener('click', () => {
    if(this.graph) {
      this.pins = new Set(supportPreset(this.graph, 'perimeter'));
      this.manualOverrides = {};
      this.view.setGraph(this.graph, this.pins);
      this.render();
      this.preview();
      this.renderSupportChips();
      this.setSaveEditorMsg(`✓ Set Perimeter supports (${this.pins.size} pins)`);
    }
  });
  $('ps-se-preset-corners')?.addEventListener('click', () => {
    if(this.graph) {
      this.pins = new Set(supportPreset(this.graph, 'corners'));
      this.manualOverrides = {};
      this.view.setGraph(this.graph, this.pins);
      this.render();
      this.preview();
      this.renderSupportChips();
      this.setSaveEditorMsg(`✓ Set Corner supports (${this.pins.size} pins)`);
    }
  });
  $('ps-se-preset-clear')?.addEventListener('click', () => {
    this.pins.clear();
    this.manualOverrides = {};
    if(this.graph) this.view.setGraph(this.graph, this.pins);
    this.render();
    this.preview();
    this.renderSupportChips();
    this.setSaveEditorMsg('Cleared all support pins');
  });

  // JSON Pane (Tab 3)
  const jsonArea = $('ps-se-json-text');
  const jsonStatus = $('ps-se-json-status');

  this.refreshSaveEditorJSON = async () => {
    try {
      if(!this.graph){
        if(jsonArea) jsonArea.value = JSON.stringify({ message: 'No graph converted yet. Click Convert Graph first.' }, null, 2);
        return;
      }
      const data = await this.data(this.mode === 'original' ? 'original' : this.mode === 'flipped' ? 'flipped' : 'hanging');
      if(jsonArea) jsonArea.value = JSON.stringify(data, null, 2);
      validateJSON();
    } catch(e) {
      if(jsonArea) jsonArea.value = JSON.stringify({ error: e.message }, null, 2);
    }
  };

  const validateJSON = () => {
    if(!jsonArea) return null;
    try {
      const parsed = JSON.parse(jsonArea.value);
      const sz = (new Blob([jsonArea.value]).size / 1024).toFixed(1);
      if(jsonStatus){
        jsonStatus.textContent = `✓ Valid State JSON (${sz} KB)`;
        jsonStatus.style.color = '#059669';
      }
      return parsed;
    } catch(e) {
      if(jsonStatus){
        jsonStatus.textContent = `✗ Parse Error: ${e.message.slice(0, 30)}`;
        jsonStatus.style.color = '#dc2626';
      }
      return null;
    }
  };
  jsonArea?.addEventListener('input', validateJSON);

  $('ps-se-json-refresh')?.addEventListener('click', async () => {
    await this.refreshSaveEditorJSON();
    this.setSaveEditorMsg('Refreshed state JSON from viewport');
  });

  $('ps-se-json-format')?.addEventListener('click', () => {
    const parsed = validateJSON();
    if(parsed && jsonArea){
      jsonArea.value = JSON.stringify(parsed, null, 2);
      this.setSaveEditorMsg('Formatted JSON');
    }
  });

  $('ps-se-json-copy')?.addEventListener('click', async () => {
    if(!jsonArea) return;
    try {
      await navigator.clipboard.writeText(jsonArea.value);
      this.setSaveEditorMsg('✓ Copied JSON to clipboard');
    } catch {
      jsonArea.select();
      document.execCommand('copy');
      this.setSaveEditorMsg('✓ Copied JSON to clipboard');
    }
  });

  $('ps-se-json-download')?.addEventListener('click', async () => {
    if(!jsonArea) return;
    try {
      const text = jsonArea.value;
      const parsed = JSON.parse(text);
      const filename = `ps4-${parsed.tileFamily || 'simulation'}-${parsed.stage || 'state'}-${Date.now()}.json`;
      this.host.notify(await this.host.output.save(new Blob([text], { type: 'application/json' }), filename, 'exports'));
      this.setSaveEditorMsg('Downloaded state JSON file');
    } catch(e) {
      this.host.notify('Export error: ' + e.message);
    }
  });

  $('ps-se-json-upload-btn')?.addEventListener('click', () => $('ps-se-json-file')?.click());
  $('ps-se-json-file')?.addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if(!file) return;
    try {
      const text = await file.text();
      if(jsonArea) jsonArea.value = text;
      validateJSON();
      this.setSaveEditorMsg(`Loaded ${file.name}`);
    } catch(e) {
      this.host.notify('Failed to read file: ' + e.message);
    }
    ev.target.value = '';
  });

  // Snapshots Pane (Tab 4)
  this.renderSnapshotSlots = () => {
    const list = $('ps-se-slots-list');
    if(!list) return;
    list.innerHTML = '';

    for(let i = 1; i <= 5; i++){
      const key = `ps4_save_slot_${i}`;
      const raw = localStorage.getItem(key);
      let data = null;
      if(raw) {
        try { data = JSON.parse(raw); } catch {}
      }

      const card = document.createElement('div');
      card.className = `ps-slot-card ${data ? '' : 'empty'}`;

      if(data) {
        card.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="ps-slot-badge">Slot ${i}</span>
              <strong style="font-size:13px;color:#0f172a;">${data.name || `Snapshot ${i}`}</strong>
            </div>
            <div style="font-size:11px;color:#64748b;display:flex;gap:12px;flex-wrap:wrap;">
              <span>📅 ${data.dateStr || 'Saved'}</span>
              <span>⚡ Stage: <b>${(data.stage || 'hanging').toUpperCase()}</b></span>
              <span>● ${data.count || '?'} particles</span>
              <span>⚓ ${data.pins ? data.pins.length : 0} supports</span>
              <span>⚙ r_max: ${data.metrics?.residualMax ? Number(data.metrics.residualMax).toExponential(2)+'N' : '—'}</span>
            </div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="small primary" data-ps-slot-load="${i}" style="background:#d97706;border-color:#d97706;color:#fff;font-weight:700;">📂 Restore</button>
            <button type="button" class="small" data-ps-slot-save="${i}" title="Overwrite this slot with current simulation state">💾 Overwrite</button>
            <button type="button" class="small" data-ps-slot-clear="${i}" style="color:#dc2626;" title="Clear this slot">🗑</button>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="ps-slot-badge empty-badge">Slot ${i}</span>
              <span style="color:#94a3b8;font-weight:500;">Empty Snapshot Slot</span>
            </div>
            <div style="font-size:11px;color:#94a3b8;">Ready to save relaxation checkpoint</div>
          </div>
          <div>
            <button type="button" class="small primary" data-ps-slot-save="${i}" style="background:#2563eb;border-color:#2563eb;color:#fff;font-weight:700;">💾 Save Snapshot ${i}</button>
          </div>
        `;
      }

      card.querySelector(`[data-ps-slot-save="${i}"]`)?.addEventListener('click', () => this.saveSnapshotSlot(i));
      card.querySelector(`[data-ps-slot-load="${i}"]`)?.addEventListener('click', () => this.loadSnapshotSlot(i));
      card.querySelector(`[data-ps-slot-clear="${i}"]`)?.addEventListener('click', () => this.clearSnapshotSlot(i));

      list.appendChild(card);
    }
  };

  // Import WFC (Tab 5)
  $('ps-se-wfc-pull-active')?.addEventListener('click', () => {
    const lastOutcome = localStorage.getItem('wfc_cube_connected_last_outcome');
    const draft = localStorage.getItem('CONNECTED_DRAFT_KEY');
    const source = lastOutcome || draft;
    if(source){
      $('ps-se-wfc-text').value = source;
      try {
        const d = JSON.parse(source);
        $('ps-se-wfc-summary').textContent = `✓ Found WFC draft: Seed ${d.seed || d.result?.seed || '?'} · ${d.config?.grid ? d.config.grid.nx+'×'+d.config.grid.ny+'×'+d.config.grid.nz : ''}`;
      } catch {
        $('ps-se-wfc-summary').textContent = 'Loaded active WFC data';
      }
    } else {
      this.setSaveEditorMsg('No active WFC draft found in browser storage');
    }
  });

  $('ps-se-wfc-upload-btn')?.addEventListener('click', () => $('ps-se-wfc-file')?.click());
  $('ps-se-wfc-file')?.addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if(!file) return;
    try {
      const text = await file.text();
      $('ps-se-wfc-text').value = text;
      const d = JSON.parse(text);
      $('ps-se-wfc-summary').textContent = `✓ File ${file.name}: ${d.project?.name || d.name || 'WFC'} (Seed ${d.project?.seed || d.seed || '?'})`;
    } catch(e) {
      this.host.notify('WFC file parse error: ' + e.message);
    }
    ev.target.value = '';
  });

  $('ps-se-wfc-convert-btn')?.addEventListener('click', async () => {
    const text = $('ps-se-wfc-text')?.value;
    if(!text){
      this.host.notify('Paste or upload WFC JSON first');
      return;
    }
    await this.importWFCSaveJSON(text);
  });

  // Apply Changes
  $('ps-se-apply')?.addEventListener('click', async () => {
    if(activeTab === 'json'){
      await this.applySaveEditorJSON();
    } else {
      await this.applySaveEditorParams();
    }
  });
 }

 openSaveEditor(tab = 'params'){
  const dialog = $('ps-save-editor-dialog');
  if(!dialog) return;
  this.populateSaveEditorForm();
  this.renderSupportChips();
  this.renderSnapshotSlots();
  if(tab === 'json') this.refreshSaveEditorJSON();
  dialog.showModal();
 }

 setSaveEditorMsg(msg){
  const el = $('ps-se-msg');
  if(el){
   el.textContent = msg;
   setTimeout(() => { if(el.textContent === msg) el.textContent = ''; }, 4500);
  }
 }

 async applySaveEditorParams(){
  try {
   if($('gravity')) $('gravity').value = $('ps-se-gravity').value;
   if($('stiffness')) $('stiffness').value = $('ps-se-stiffness').value;
   if($('damping')) $('damping').value = $('ps-se-damping').value;
   if($('slack')) $('slack').value = $('ps-se-slack').value;
   if($('force-tolerance')) $('force-tolerance').value = $('ps-se-tolerance').value;
   if($('zero-rest')) $('zero-rest').checked = $('ps-se-zero-rest').checked;
   if($('subdivision-mode')) $('subdivision-mode').value = $('ps-se-subdiv-mode').value;
   if($('resolution')) $('resolution').value = $('ps-se-resolution').value;
   if($('segments')) $('segments').value = $('ps-se-segments').value;
   if($('flip-plane')) $('flip-plane').value = $('ps-se-flip-plane').value;
   if($('flip-load-factor')) $('flip-load-factor').value = $('ps-se-load-factor').value;

   this.cancelSystem(false);
   this.changeTolerance();
   $('ps-save-editor-dialog')?.close();

   if(this.graph){
     this.autoPinUnsupported();
     this.build(true);
     await this.ready();
     await this.run(false);
     this.host.notify('⚡ Applied physics parameters · Dynamic Relaxation simulating live!');
   } else {
     this.host.notify('Physics parameters applied');
   }
  } catch(e) {
   this.host.notify('Error applying parameters: ' + e.message);
  }
 }

 async applySaveEditorJSON(){
  try {
   const text = $('ps-se-json-text')?.value;
   if(!text) return;
   const data = JSON.parse(text);

   // Check if it's a WFC Studio project save file or WFC outcome
   const isWFC = data.app === 'WFC Studio' || data.project || (data.grid && !data.parameters) ||
                 (data.geometryEdges && !data.parameters && !data.originalGraph) ||
                 (data.chosen && !data.parameters);
   if(isWFC){
     await this.importWFCSaveJSON(text);
     return;
   }

   // Otherwise it's a PS System 4 save/state JSON or snapshot slot
   // 1. Update parameters if present
   if(data.parameters){
     if(data.parameters.gravity !== undefined && $('gravity')) $('gravity').value = data.parameters.gravity;
     if(data.parameters.stiffness !== undefined && $('stiffness')) $('stiffness').value = data.parameters.stiffness;
     if(data.parameters.damping !== undefined && $('damping')) $('damping').value = data.parameters.damping;
     if(data.parameters.slack !== undefined && $('slack')) $('slack').value = data.parameters.slack;
     if(data.parameters.forceTolerance !== undefined && $('force-tolerance')) $('force-tolerance').value = data.parameters.forceTolerance;
     if(data.parameters.zeroRest !== undefined && $('zero-rest')) $('zero-rest').checked = !!data.parameters.zeroRest;
     if(data.parameters.subdivision && $('subdivision-mode')) $('subdivision-mode').value = data.parameters.subdivision;
     if(data.parameters.resolution && $('resolution')) $('resolution').value = data.parameters.resolution;
     if(data.parameters.segments && $('segments')) $('segments').value = data.parameters.segments;
     this.changeTolerance();
   }

   // 2. Update supports if present
   if(Array.isArray(data.supports) || Array.isArray(data.pins)){
     this.pins = new Set(data.supports || data.pins);
   }

   // 3. Update graph if present
   if(data.graph && Array.isArray(data.graph.nodes) && data.graph.nodes.length){
     this.graph = data.graph;
     this.view.setGraph(this.graph, this.pins);
     this.updateGraphInfo();
   } else if(Array.isArray(data.originalGraph) && data.originalGraph.length){
     const nodes = data.originalGraph.map((n, i) => ({
       id: n.id || `v${i}`,
       position: n.position || (n.canonicalPosition ? n.canonicalPosition : [0,0,0]),
       degree: n.degree || 0,
       structural: true,
       sources: n.sources || []
     }));
     this.graph = {
       version: 3,
       mode: 'structural-landmarks',
       kind: data.tileFamily || 'connected-cubes',
       pitchMm: data.parameters?.pitchMm || 25,
       nodes,
       edges: data.edges || data.members || [],
       components: [[...Array(nodes.length).keys()]],
       histogram: {},
       stats: { renderVertices: nodes.length, structuralNodes: nodes.length }
     };
     this.view.setGraph(this.graph, this.pins);
     this.updateGraphInfo();
   }

   // 4. Update positions if present
   if(data.stage === 'hanging' && data.particles){
     this.savedHanging = data;
   } else if(data.stage === 'flipped' && data.positions){
     this.flipped = data;
     this.setMode('flipped');
     this.render();
     $('ps-save-editor-dialog')?.close();
     this.host.notify('✓ Restored Flipped Compression State');
     return;
   }

   // 5. Auto-pin any unsupported components
   this.autoPinUnsupported();

   // 6. Close the dialog
   $('ps-save-editor-dialog')?.close();

   // 7. Rebuild and start dynamic simulation immediately!
   if(this.graph){
     this.cancelSystem(false);
     this.build(true);
     await this.ready();
     await this.run(false);
     this.host.notify(`⚡ State JSON loaded · Dynamic Relaxation simulating live! (${this.pins.size} supports)`);
   } else {
     this.render();
     this.preview();
     this.host.notify('State JSON loaded successfully');
   }
  } catch(e) {
   this.host.notify('JSON Apply Error: ' + e.message);
  }
 }

 async saveSnapshotSlot(slotNum){
  try {
   const now = new Date();
   const dateStr = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
   const count = this.state?.count || this.graph?.nodes.length || 0;
   const stage = this.mode || 'hanging';
   const slotData = {
     slot: slotNum,
     name: `Form Snapshot #${slotNum} (${stage.toUpperCase()} - ${count} particles)`,
     dateStr,
     timestamp: Date.now(),
     stage,
     count,
     steps: this.state?.steps || 0,
     metrics: this.state?.metrics || null,
     pins: [...this.pins],
     parameters: this.params(),
     positions: this.displayPositions(),
     graph: this.serialGraph()
   };
   localStorage.setItem(`ps4_save_slot_${slotNum}`, JSON.stringify(slotData));
   this.renderSnapshotSlots();
   this.setSaveEditorMsg(`✓ Saved snapshot to Slot ${slotNum}`);
   this.host.notify(`Saved Dynamic Relaxation snapshot to Slot ${slotNum}`);
  } catch(e) {
   this.host.notify('Save slot error: ' + e.message);
  }
 }

 async loadSnapshotSlot(slotNum){
  try {
   const raw = localStorage.getItem(`ps4_save_slot_${slotNum}`);
   if(!raw) return;
   const slot = JSON.parse(raw);

   // Restore pins
   if(Array.isArray(slot.pins)){
     this.pins = new Set(slot.pins);
   }

   // Restore parameters
   if(slot.parameters){
     if(slot.parameters.gravity !== undefined && $('gravity')) $('gravity').value = slot.parameters.gravity;
     if(slot.parameters.stiffness !== undefined && $('stiffness')) $('stiffness').value = slot.parameters.stiffness;
     if(slot.parameters.damping !== undefined && $('damping')) $('damping').value = slot.parameters.damping;
     if(slot.parameters.slack !== undefined && $('slack')) $('slack').value = slot.parameters.slack;
     if(slot.parameters.forceTolerance !== undefined && $('force-tolerance')) $('force-tolerance').value = slot.parameters.forceTolerance;
     if(slot.parameters.zeroRest !== undefined && $('zero-rest')) $('zero-rest').checked = !!slot.parameters.zeroRest;
     if(slot.parameters.subdivision && $('subdivision-mode')) $('subdivision-mode').value = slot.parameters.subdivision;
     if(slot.parameters.resolution && $('resolution')) $('resolution').value = slot.parameters.resolution;
     if(slot.parameters.segments && $('segments')) $('segments').value = slot.parameters.segments;
     this.changeTolerance();
   }

   // Restore graph if serialized in slot
   if(slot.graph && Array.isArray(slot.graph.nodes) && slot.graph.nodes.length){
     this.graph = slot.graph;
     this.view.setGraph(this.graph, this.pins);
     this.updateGraphInfo();
   }

   // If slot was flipped compression shape
   if(slot.stage === 'flipped' && slot.positions){
     this.setMode('flipped', false);
     this.render();
     $('ps-save-editor-dialog')?.close();
     this.host.notify(`Restored Flipped Compression Snapshot #${slotNum}`);
     return;
   }

   $('ps-save-editor-dialog')?.close();

   if(this.graph){
     this.autoPinUnsupported();
     this.cancelSystem(false);
     this.build(true);
     await this.ready();
     await this.run(false);
     this.host.notify(`✓ Restored Slot #${slotNum} · Dynamic Relaxation simulating live!`);
   } else {
     this.render();
     this.preview();
     this.host.notify(`Restored Snapshot Slot #${slotNum}`);
   }
  } catch(e) {
   this.host.notify('Failed to load slot: ' + e.message);
  }
 }

 clearSnapshotSlot(slotNum){
  localStorage.removeItem(`ps4_save_slot_${slotNum}`);
  this.renderSnapshotSlots();
  this.setSaveEditorMsg(`Cleared Snapshot Slot ${slotNum}`);
 }

 async importWFCSaveJSON(text){
  try {
   const data = JSON.parse(text);
   let payload = null;

   if (data.geometryEdges || data.surfaceEdges || data.wireframe || data.centerline) {
     payload = data;
   } else if (data.result && (data.result.geometryEdges || data.result.wireframe)) {
     payload = data.result;
   } else if (data.app === 'WFC Studio' || data.project || data.grid || data.chosen) {
     payload = convertWFCProjectToPSPayload(data);
   } else {
     throw Error('JSON does not contain recognized WFC grid, project or assembly data');
   }

   // Persist to both storage keys for 100% interoperability
   const payloadStr = JSON.stringify(payload);
   localStorage.setItem('ps4_imported_wfc', payloadStr);
   localStorage.setItem('wfc_cube_connected_last_outcome', payloadStr);

   $('ps-save-editor-dialog')?.close();

   if(typeof this.host.loadConnectedCubes === 'function'){
     this.host.loadConnectedCubes(true);
   } else {
     this.convert();
   }

   this.autoPinUnsupported();
   this.cancelSystem(false);
   this.build(true);
   await this.ready();
   await this.run(false);
   this.host.notify('✓ Imported WFC assembly · Dynamic Relaxation simulating live!');
  } catch(e) {
   this.host.notify('WFC Import Error: ' + e.message);
  }
 }
 beginRecording(){if(this.mode==='flipped')return true;if(this.state?.status==='Unsupported'){this.host.notify('Recording the unsupported viewport; pin supports to relax.');return true;}if(!this.running)this.run(false);return true;}
 dispose(){this.worker?.terminate();this.view.clear();}
}

