export const RULE_COLOURS=[
  {id:'orange',name:'Orange',hex:'#F8B878'},
  {id:'purple',name:'Purple',hex:'#D4BBFF'},
  {id:'green',name:'Green',hex:'#A8D5BA'},
  {id:'cyan',name:'Cyan',hex:'#9AD0D3'},
  {id:'void',name:'Void',hex:'#D5DDD8'}
];
export function ruleColour(module){
  if(module?.kind==='void')return 'void';
  if(RULE_COLOURS.slice(0,4).some(c=>c.id===module?.ruleColour))return module.ruleColour;
  const rgb=hex=>hex.slice(1).match(/../g).map(h=>parseInt(h,16));
  const source=rgb(/^#[0-9a-f]{6}$/i.test(module?.color)?module.color:'#F8B878');
  return RULE_COLOURS.slice(0,4).map(c=>({id:c.id,d:rgb(c.hex).reduce((sum,v,i)=>sum+(v-source[i])**2,0)})).sort((a,b)=>a.d-b.d)[0].id;
}
export const ruleHex=colour=>RULE_COLOURS.find(c=>c.id===colour)?.hex||'#D5DDD8';
export function defaultColourRules(enabled=true){
  const ids=RULE_COLOURS.map(c=>c.id);
  return {version:2,enabled,
    horizontal:ids.map(a=>ids.map(b=>!((a==='orange'&&b==='purple')||(a==='purple'&&b==='orange')))),
    vertical:ids.map(a=>ids.map(b=>a==='void'||b==='void'||((a==='orange'&&b==='purple')||(a==='purple'&&b==='orange'))||((a==='green'&&b==='cyan')||(a==='cyan'&&b==='green'))))};
}
export function normaliseColourRules(rules){return rules?.version===2?rules:defaultColourRules(rules?.enabled!==false);}
export function setColourPair(rules,direction,a,b,allowed){
  if(!['horizontal','vertical'].includes(direction))throw new Error('Choose sideways or up/down rules.');
  const i=RULE_COLOURS.findIndex(c=>c.id===a),j=RULE_COLOURS.findIndex(c=>c.id===b);if(i<0||j<0)throw new Error('Choose valid tile colours.');
  const next=normaliseColourRules(rules),matrix=next[direction].map(row=>[...row]);matrix[i][j]=matrix[j][i]=!!allowed;return {...next,[direction]:matrix};
}
export function colourCompatible(a,b,direction,rules){
  const i=RULE_COLOURS.findIndex(c=>c.id===a),j=RULE_COLOURS.findIndex(c=>c.id===b);
  if(i<0||j<0)return false;
  return normaliseColourRules(rules)[direction===2||direction===3?'vertical':'horizontal'][i][j];
}
export function activateColourRules(project){
  return {...project,colourRuleVersion:1,colourRules:{...normaliseColourRules(project.colourRules),enabled:true},colourPins:project.colourPins||[],
    modules:project.modules.map(module=>{const colour=ruleColour(module);return {...module,ruleColour:colour,color:ruleHex(colour)};}),
    view:{...project.view,voids:project.view?.voids==='hidden'?'outline':project.view?.voids||'outline'}};
}
export const simulationDelay=speed=>1000/Math.max(1,Math.min(60,Number(speed)||8));
