import {jointAllowed,jointAngles,jointPairs} from './wfc-studio/src/line-tile-joints.js';
import {makeVariants} from './wfc-studio/src/solver.js';
import {DIRECTIONS} from './wfc-studio/src/model.js';

export function matchingRuleVariants(variants, source, direction, angleRule=null) {
  return variants.filter(next=>jointAllowed(source,next,direction,angleRule));
}

export function createRulesViewport(container,getCatalog,getSettings) {
  container.className='wfc-rules-viewport';
  container.innerHTML='<div class="wfc-rules-heading"><strong>Connection rules · 3D viewport</strong><small>Drag to orbit · scroll to zoom</small></div><div class="wfc-rules-tools"><label>Tile<select aria-label="Rules tile"></select></label><label>Orientation<select aria-label="Rules orientation"></select></label><label>Face<select aria-label="Rules face"></select></label><label>Neighbour<select aria-label="Rules neighbour"></select></label></div><canvas aria-label="3D connection rule preview: selected tile and a compatible neighbour"></canvas><p class="hint" role="status"></p>';
  const [tileSelect,turnSelect,faceSelect,neighborSelect]=container.querySelectorAll('select'),canvas=container.querySelector('canvas'),context=canvas.getContext('2d'),status=container.querySelector('[role="status"]');
  let modules=[],variants=[],source,neighbor,matches=[],yaw=.65,pitch=.45,zoom=1,drag;
  DIRECTIONS.forEach((_,i)=>faceSelect.add(new Option(['+X','−X','+Y','−Y','+Z','−Z'][i],i)));
  function refresh(){const old=tileSelect.value;modules=getCatalog().filter(m=>m.id!=='void'&&m.enabled);variants=makeVariants(modules.map(m=>({...m,kind:'custom',rotations:true})),false,true);tileSelect.replaceChildren();modules.forEach(m=>tileSelect.add(new Option(m.name,m.id)));if(modules.some(m=>m.id===old))tileSelect.value=old;sourceChanged();}
  function sourceChanged(){turnSelect.replaceChildren();variants.filter(v=>v.module===tileSelect.value).forEach(v=>turnSelect.add(new Option('Rotation '+(v.turn+1),v.turn)));orientationChanged(true);}
  function orientationChanged(autoFace=false){source=variants.find(v=>v.module===tileSelect.value&&v.turn===Number(turnSelect.value));if(autoFace&&source)faceSelect.value=source.sockets.findIndex(s=>s!=='0');faceChanged();}
  function faceChanged(){const direction=Number(faceSelect.value);matches=source?matchingRuleVariants(variants,source,direction,getSettings().angleRule?{min:getSettings().angleMin,max:getSettings().angleMax}:null):[];neighborSelect.replaceChildren();matches.forEach((v,i)=>neighborSelect.add(new Option(v.name+' · rotation '+(v.turn+1),i)));neighbor=matches[0];draw();}
  tileSelect.onchange=sourceChanged;turnSelect.onchange=()=>orientationChanged();faceSelect.onchange=faceChanged;neighborSelect.onchange=()=>{neighbor=matches[Number(neighborSelect.value)];draw();};
  function rotate(p,q){if(!q)return p;const [x,y,z,w]=q,u=[y*p[2]-z*p[1],z*p[0]-x*p[2],x*p[1]-y*p[0]],v=[y*u[2]-z*u[1],z*u[0]-x*u[2],x*u[1]-y*u[0]];return p.map((n,i)=>n+2*(w*u[i]+v[i]));}
  function draw(){const rect=canvas.getBoundingClientRect();if(!rect.width)return;const dpr=devicePixelRatio||1;canvas.width=rect.width*dpr;canvas.height=rect.height*dpr;context.setTransform(dpr,0,0,dpr,0,0);const w=rect.width,h=rect.height;context.clearRect(0,0,w,h);const direction=Number(faceSelect.value),dir=DIRECTIONS[direction]||DIRECTIONS[0],offset=[dir.dx,dir.dy,dir.dz],scale=Math.min(w/4.1,h/2.7)*zoom;
    const project=p=>{const v=p.map((n,i)=>n-offset[i]/2),x=v[0]*Math.cos(yaw)-v[2]*Math.sin(yaw),z=v[0]*Math.sin(yaw)+v[2]*Math.cos(yaw);return [w/2+x*scale,h/2-(v[1]*Math.cos(pitch)-z*Math.sin(pitch))*scale];};
    const line=(a,b,color,width)=>{const A=project(a),B=project(b);context.beginPath();context.moveTo(...A);context.lineTo(...B);context.strokeStyle=color;context.lineWidth=width;context.stroke();};
    const dot=(p,color,r)=>{context.beginPath();context.arc(...project(p),r,0,Math.PI*2);context.fillStyle=color;context.fill();};
    function cube(center,color){const corners=Array.from({length:8},(_,i)=>[i&1?.5:-.5,i&2?.5:-.5,i&4?.5:-.5].map((n,j)=>n+center[j]));corners.forEach((p,i)=>{for(const bit of [1,2,4])if(!(i&bit))line(p,corners[i|bit],color,1);});}
    cube([0,0,0],'#94a3b8');cube(offset,'#aa89c9');
    for(const [v,center,color]of [[source,[0,0,0],'#007ca7'],[neighbor,offset,'#8c3abd']]){if(!v)continue;const m=modules.find(m=>m.id===v.module);for(const l of m.geometry.lines){const a=rotate(l.a,v.quaternion).map((n,i)=>n+center[i]),b=rotate(l.b,v.quaternion).map((n,i)=>n+center[i]);line(a,b,color,2.8);}dot(center,color,4);}
    let points=[];if(source){const m=modules.find(m=>m.id===source.module),axis=direction>>1,sign=direction%2?-1:1;points=m.geometry.lines.flatMap(l=>[l.a,l.b]).map(p=>rotate(p,source.quaternion)).filter(p=>Math.abs(p[axis]-sign*.5)<1e-6);points.forEach(p=>dot(p,'#e09616',4.5));}
    if(source&&neighbor){const pair=jointPairs(source,neighbor,direction)[0];if(pair){
      const joint=pair.point.slice(),axis=direction>>1;joint[axis]=direction%2?-.5:.5;const theta=Math.acos(pair.dot),u=pair.leftRay;
      let v=pair.rightRay.map((n,i)=>n-u[i]*pair.dot),length=Math.hypot(...v);
      if(length<1e-6){const k=Math.abs(u[0])<.8?[1,0,0]:[0,1,0],dot=k.reduce((sum,n,i)=>sum+n*u[i],0);v=k.map((n,i)=>n-dot*u[i]);length=Math.hypot(...v);}v=v.map(n=>n/length);
      const arc=t=>joint.map((n,i)=>n+.2*(u[i]*Math.cos(t)+v[i]*Math.sin(t)));
      for(let i=1;i<=24;i++)line(arc(theta*(i-1)/24),arc(theta*i/24),'#df930d',1.8);
      const label=project(joint.map((n,i)=>n+.33*(u[i]*Math.cos(theta/2)+v[i]*Math.sin(theta/2))));context.font='600 12px system-ui';context.fillStyle='#a46700';context.fillText((theta*180/Math.PI).toFixed(1)+'°',label[0]+4,label[1]-4);
    }}
    const settings=getSettings(),measured=source&&neighbor?jointAngles(source,neighbor,direction):[],angles=measured.length?' Join angle: '+[...new Set(measured.map(a=>a.toFixed(1)))].join('°, ')+'°.':'',range=settings.angleRule?' Allowed: '+settings.angleMin+'°–'+settings.angleMax+'° on all 6 faces.':'',band=settings.hierarchy&&settings.hierarchyScope==='base'?' Base band V'+settings.base+'; free V2/V3/V4 above.':settings.hierarchy?(settings.hierarchyScope==='boundary'?' Boundary bands (interior free): V':' Full-volume bands: V')+settings.base+' → V'+settings.middle+' → V'+settings.top+'.':'';
    status.textContent=!source?'Select at least one shortlisted tile.':matches.length+' compatible orientations across '+new Set(matches.map(v=>v.module)).size+' layouts · '+(points.length?(neighbor?'gold dots = matching endpoints':'gold dots = unmatched endpoints'):'closed face: neither tile crosses this face')+'.'+angles+range+band+' Blue = selected tile; purple = neighbour. Height bands and exterior boundary rules are applied separately by the solver.';
  }
  canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(!drag)return;yaw+=(e.clientX-drag[0])*.01;pitch=Math.max(-1.4,Math.min(1.4,pitch+(e.clientY-drag[1])*.01));drag=[e.clientX,e.clientY];draw();};canvas.onpointerup=canvas.onlostpointercapture=()=>drag=null;canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.5,Math.min(2,zoom*Math.exp(-e.deltaY*.001)));draw();},{passive:false});
  new ResizeObserver(draw).observe(canvas);refresh();return {refresh,draw};
}
