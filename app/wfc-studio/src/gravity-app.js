import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import { buildDesignedAssembly, workshopValencyColour, WORKSHOP_ORTHOGONAL_FINE } from './workshop-tiles.js';
import { WORKSHOP_VIEW_DIRECTION, setWorkshopOrthoFrame } from './workshop-camera.js';
const $=id=>document.getElementById(id),host=$('viewport'),renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.domElement.setAttribute('aria-label','Animated beam structure under gravity');host.append(renderer.domElement);
const scene=new THREE.Scene();scene.background=new THREE.Color('#f3f6fa');const camera=new THREE.OrthographicCamera(-1,1,1,-1,.001,1000),controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;camera.position.set(4,3,5);const grid = new THREE.GridHelper(10, 20, 0x777680, 0x555661);
scene.add(grid);
function refreshViewportTheme() {
  const theme = document.documentElement.dataset.theme;
  scene.background.set(theme === 'light' ? '#fff' : '#18191e');
  grid.material.opacity = theme === 'light' ? 0.42 : 0.36;
  grid.material.transparent = true;
}
new MutationObserver(refreshViewportTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
refreshViewportTheme();
let snapshot,worker,model,latest,simulationTime=0,autoStart=false;const rankingPanel=document.createElement('section');rankingPanel.id='gravity-ranking';rankingPanel.hidden=true;document.querySelector('aside').prepend(rankingPanel);const original=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xaeb8c4,transparent:true,opacity:.6})),deformed=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({vertexColors:true})),supports=new THREE.Group();scene.add(original,deformed,supports);
const subdOverlay = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
  color: 0x8b9eb4, opacity: 0.09, transparent: true, depthWrite: false,
}));
scene.add(subdOverlay);
$('show-subd').onchange = () => { subdOverlay.visible = $('show-subd').checked; };
function updateSubdOverlay() {
  const { verts, indices } = buildDesignedAssembly(snapshot, WORKSHOP_ORTHOGONAL_FINE);
  subdOverlay.geometry.dispose();
  subdOverlay.geometry = new THREE.BufferGeometry();
  subdOverlay.geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts.flat(), 3));
  subdOverlay.geometry.setIndex(indices);
}
function segments(nodes){return model.members.flatMap(edge=>edge.flatMap(i=>nodes[i]));}
function fmtMm(mm){return mm>=10?mm.toFixed(1):mm>=1?mm.toFixed(2):mm.toFixed(3);}
function setAutoRange(mm){if(!Number.isFinite(mm)||mm<=0)return;const val=Math.max(0.001,Number(mm.toPrecision(3)));$('colour-range').value=String(val);}
function currentMaxMm(){if(!model||!latest)return 0;return Math.max(...model.nodes.map((p,i)=>Math.hypot(...p.map((v,d)=>(latest?.[i]?.[d]??v)-v))))*1000;}
function draw(){if(!model)return;const scale=Number($('scale').value)||1,points=model.nodes.map((p,i)=>p.map((v,d)=>v+scale*((latest?.[i]?.[d]??v)-v))),mode=$('colour-view').value,range=Math.max(.000001,Number($('colour-range').value))/1000,values=model.nodes.map((p,i)=>Math.hypot(...p.map((v,d)=>(latest?.[i]?.[d]??v)-v))),colours=[];
 for(let m=0;m<model.members.length;m++)for(const node of model.members[m]){let colour;if(mode==='valency')colour=new THREE.Color(workshopValencyColour(model.memberValencies?.[m]));else if(mode==='height'){const layer=model.memberLayers?.[m]??0,band=layer<Math.ceil(snapshot.ny/3)?0:layer>=Math.ceil(2*snapshot.ny/3)?2:1;colour=new THREE.Color(['#f59e0b','#8b5cf6','#06b6d4'][band]);}else{const t=Math.min(1,values[node]/range);colour=t<.5?new THREE.Color('#16a085').lerp(new THREE.Color('#f59e0b'),t*2):new THREE.Color('#f59e0b').lerp(new THREE.Color('#ef4444'),(t-.5)*2);}colours.push(colour.r,colour.g,colour.b);}
 deformed.geometry.dispose();deformed.geometry=new THREE.BufferGeometry();deformed.geometry.setAttribute('position',new THREE.Float32BufferAttribute(segments(points),3));deformed.geometry.setAttribute('color',new THREE.Float32BufferAttribute(colours,3));
 $('colour-legend').innerHTML=mode==='valency'?'<span style="color:#06b6d4">● V2 continuations</span> · <span style="color:#8b5cf6">● V3 junctions</span> · <span style="color:#f59e0b">● V4 junctions / base</span>':mode==='height'?'<span style="color:#f59e0b">● Base band</span> · <span style="color:#8b5cf6">● Middle band</span> · <span style="color:#06b6d4">● Top band</span> (actual valency depends on your hierarchy rule)':'<span style="color:#16a085">● 0 mm</span> → <span style="color:#f59e0b">● '+fmtMm(range*500)+' mm</span> → <span style="color:#ef4444">● '+fmtMm(range*1000)+'+ mm</span>. Lower movement is not a safety pass.';
}
function frameGravity(){
  if (!model) return;
  const bounds = new THREE.Box3().setFromArray(model.nodes.flat());
  setWorkshopOrthoFrame(camera, bounds.getSize(new THREE.Vector3()), Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight));
}
function fit() {
  if (!model) return;
  const box = new THREE.Box3().setFromArray(model.nodes.flat());
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(WORKSHOP_VIEW_DIRECTION, size * 2);
  camera.near = Math.max(.001, size/10000);
  camera.far = Math.max(100, size*30);
  camera.zoom = 1;
  frameGravity();
  controls.update();
}
function enable(on){for(const id of ['start','pause','push','reset'])$(id).disabled=!on;}
function parameters(){return {E:Number($('E').value)*1e9,density:Number($('density').value),radius:Number($('radius').value)/1000,support:$('support').value,damping:Number($('damping').value),push:Number($('force').value)};}
function build(){const animateAfterBuild=autoStart;autoStart=false;if(!['E','density','radius','damping','force'].every(id=>$(id).checkValidity()&&Number.isFinite(Number($(id).value)))){$('status').textContent='Enter valid material, section and load values.';return;}if(!snapshot?.cells?.length){$('status').textContent='Generate and select a solved WFC outcome first.';return;}enable(false);worker?.terminate();worker=new Worker(new URL('./gravity-worker.js',import.meta.url),{type:'module'});$('status').textContent='Assembling beams and checking gravity response…';worker.onmessage=({data})=>{if(data.type==='ready'){model=data;latest=data.gravityPositions||data.nodes;if($('auto-range')?.checked&&rankingPanel.hidden&&data.gravityDeflection>0)setAutoRange(data.gravityDeflection*1000);original.geometry.dispose();original.geometry=new THREE.BufferGeometry();original.geometry.setAttribute('position',new THREE.Float32BufferAttribute(segments(data.nodes),3));for(const child of [...supports.children]){supports.remove(child);child.geometry.dispose();child.material.dispose();}for(const p of data.nodes.filter(p=>Math.abs(p[1])<1e-6)){const dot=new THREE.Mesh(new THREE.SphereGeometry(snapshot.size*.025,8,6),new THREE.MeshBasicMaterial({color:0x1b9563}));dot.position.set(...p);supports.add(dot);}$('metrics').textContent=data.nodes.length+' nodes · '+data.members.length+' beams · '+data.supports+' supports. Mass '+data.mass.toFixed(2)+' kg. Self-weight deflection '+fmtMm(data.gravityDeflection*1000)+' mm. Static push deflection '+fmtMm(data.pushDeflection*1000)+' mm at '+parameters().push+' N. Relative solve residual '+data.residual.toExponential(1)+'.';$('status').textContent=data.gravityDeflection>.05*Math.max(...data.nodes.map(p=>p[1]))?'Self-weight displacement exceeds 5% of height ('+fmtMm(data.gravityDeflection*1000)+' mm): outside the linear range. Increase member size or revise the structure.':'Static self-weight preview · max deflection '+fmtMm(data.gravityDeflection*1000)+' mm (display ×'+$('scale').value+'). Click Start gravity to animate wobble.';enable(true);draw();fit();if(animateAfterBuild){worker.postMessage({type:'start'});const activeWorker=worker;setTimeout(()=>{if(worker===activeWorker)worker.postMessage({type:'push',force:Number($('force').value)});},1000);}}if(data.type==='frame'){latest=data.positions;simulationTime=data.time;if($('auto-range')?.checked&&rankingPanel.hidden&&data.max*1000>Number($('colour-range').value))setAutoRange(data.max*1000);draw();$('status').textContent='Time '+data.time.toFixed(2)+' s · maximum real displacement '+fmtMm(data.max*1000)+' mm · display ×'+$('scale').value;}if(data.type==='error'||data.type==='limit'){$('status').textContent=data.message;if(data.type==='error')enable(false);else{$('start').disabled=true;$('push').disabled=true;$('pause').disabled=true;}}};worker.onerror=e=>{$('status').textContent='Simulation could not run: '+e.message;enable(false);};worker.postMessage({type:'build',snapshot,parameters:parameters()});}
$('build').onclick=build;$('reset').onclick=build;$('start').onclick=()=>{worker?.postMessage({type:'start'});};$('pause').onclick=()=>{worker?.postMessage({type:'pause'});$('status').textContent='Paused at '+simulationTime.toFixed(2)+' s.';};$('push').onclick=()=>worker?.postMessage({type:'push',force:Number($('force').value)});$('fit').onclick=fit;$('save-to-compare').onclick=()=>{if(!snapshot?.cells?.length){$('status').textContent='Generate and select a solved WFC outcome first.';return;}parent.postMessage({type:'seamform:bookmark-to-compare',output:{...snapshot,tileDesign:WORKSHOP_ORTHOGONAL_FINE}},location.origin);$('status').textContent='Saved seed '+(snapshot.seed??'')+' to tab 07 · Seed compare.';};$('scale').oninput=draw;$('colour-view').onchange=draw;$('colour-range').oninput=()=>{if($('auto-range'))$('auto-range').checked=false;draw();};$('auto-range').onchange=()=>{if($('auto-range').checked){const m=currentMaxMm();if(m>0)setAutoRange(m);}draw();};
$('material').onchange=()=>{const values={aluminium:[69,2700],steel:[200,7850],polymer:[2,1200]}[$('material').value];if(values){$('E').value=values[0];$('density').value=values[1];}invalidate();};
function invalidate(){parent.postMessage({type:'seamform:gravity-parameters',parameters:parameters()},location.origin);worker?.postMessage({type:'pause'});enable(false);$('status').textContent='Model inputs changed. Analyse again to apply them.';}
for(const id of ['E','density','radius','support','damping'])$(id).onchange=invalidate;
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme || 'dark';
}
window.addEventListener('message',event=>{if(event.origin!==location.origin||event.source!==parent)return;if(event.data?.type==='workshop:theme'){applyTheme(event.data.theme);return;}if(event.data?.type==='seamform:gravity-pause'){worker?.postMessage({type:'pause'});return;}if(event.data?.type!=='seamform:gravity-input')return;const next=event.data.output;if(!next)return;snapshot=next;
applyTheme(event.data.theme);
updateSubdOverlay();const p=event.data.parameters;if(p){$('E').value=p.E/1e9;$('density').value=p.density;$('radius').value=p.radius*1000;$('support').value=p.support;$('damping').value=p.damping;$('force').value=p.push;}
const ranking=event.data.ranking;rankingPanel.hidden=!ranking;if(ranking){$('colour-range').value=Math.max(1,...ranking.rows.filter(r=>r.valid).map(r=>r.worst*1000)).toFixed(2);rankingPanel.replaceChildren();const heading=document.createElement('h2');heading.textContent='WFC gravity comparison';rankingPanel.append(heading);const note=document.createElement('p');note.textContent='Selected seed '+ranking.best.seed+' has the lowest worst movement relative to height among '+ranking.rows.length+' tested outcomes. Compared self-weight and X/Z 0.25-second pushes over 3 simulated seconds each, plus static loads. Lower is stiffer under these assumptions; this is not a safety pass.';rankingPanel.append(note);for(const row of ranking.rows){const item=document.createElement('p');item.textContent='Outcome '+(row.index+1)+' · seed '+row.seed+' · '+(row.valid?'worst '+(row.worst*1000).toFixed(2)+' mm · '+(row.score*100).toFixed(3)+'% height · '+row.mass.toFixed(2)+' kg':row.reason);item.style.cssText='padding:8px;border-left:5px solid '+(!row.valid?'#ef4444':row.seed===ranking.best.seed?'#16a085':'#f59e0b')+';background:'+(!row.valid?'#fef2f2':row.seed===ranking.best.seed?'#ecfdf5':'#fffbeb')+';border-radius:4px';if(row.seed===ranking.best.seed){item.style.fontWeight='700';item.textContent='Lowest simulated movement · '+item.textContent;}rankingPanel.append(item);}}
invalidate();autoStart=event.data.autoRun===true;build();});
let lastW=0,lastH=0;function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h||(w===lastW&&h===lastH))return;lastW=w;lastH=h;renderer.setSize(w,h,false);frameGravity();}new ResizeObserver(resize).observe(host);resize();
document.addEventListener('visibilitychange',()=>{if(document.hidden)worker?.postMessage({type:'pause'});});function loop(){requestAnimationFrame(loop);controls.update();renderer.render(scene,camera);}loop();parent.postMessage({type:'seamform:request-gravity-input'},location.origin);
