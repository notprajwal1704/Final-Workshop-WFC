// Rays point from the shared endpoint back into their own tile.
export function lineFaceConnections(lines) {
  const faces=Array.from({length:6},()=>[]);
  for(const line of lines||[])for(const [point,other]of [[line.a,line.b],[line.b,line.a]]){
    const vector=other.map((value,i)=>value-point[i]),length=Math.hypot(...vector);if(length<1e-10)continue;
    for(let axis=0;axis<3;axis++)if(Math.abs(Math.abs(point[axis])-.5)<1e-7){
      const face=axis*2+(point[axis]<0?1:0),position=point.map((v,i)=>i===axis?0:v),ray=vector.map(v=>v/length);
      if(!faces[face].some(c=>c.point.every((v,i)=>Math.abs(v-position[i])<1e-8)&&c.ray.every((v,i)=>Math.abs(v-ray[i])<1e-8)))faces[face].push({point:position,ray});
    }
  }
  return faces;
}
export function rotateFaceConnections(connections,faces) {
  if(!connections)return null;
  const rotate=point=>[0,2,4].map(axis=>{const from=faces[axis];return (from%2?-1:1)*point[from>>1];});
  return faces.map(from=>(connections[from]||[]).map(c=>({point:rotate(c.point),ray:rotate(c.ray)})));
}
export function normalizeJointAngles(rule) {
  if(!rule||!Number.isFinite(rule.min)||!Number.isFinite(rule.max)||rule.min<0||rule.max>180||rule.min>rule.max)return null;
  return {min:rule.min,max:rule.max};
}
export function jointPairs(a,b,direction) {
  const left=a.faceConnections?.[direction]||[],right=b.faceConnections?.[direction^1]||[];
  return left.flatMap(l=>right.filter(r=>l.point.every((v,i)=>Math.abs(v-r.point[i])<1e-7)).map(r=>({point:l.point,leftRay:l.ray,rightRay:r.ray,dot:Math.max(-1,Math.min(1,l.ray.reduce((sum,v,i)=>sum+v*r.ray[i],0)))})));
}
export function jointAllowed(a,b,direction,rule) {
  if(a.sockets[direction]!==b.sockets[direction^1])return false;
  if(!rule||a.sockets[direction]==='0')return true;
  const pairs=jointPairs(a,b,direction);
  if(!pairs.length)return false;
  const high=Math.cos(rule.min*Math.PI/180),low=Math.cos(rule.max*Math.PI/180);
  return pairs.every(p=>p.dot<=high+1e-9&&p.dot>=low-1e-9);
}
export function jointAngles(a,b,direction) {
  return jointPairs(a,b,direction).map(p=>Math.acos(p.dot)*180/Math.PI);
}
