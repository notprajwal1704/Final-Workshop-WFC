import {cellCoordinates,cellBounds,cellColor,CELL_SIZE_MM} from './cells.js';
import {ruleColour,RULE_COLOURS,normaliseColourRules} from './colour-rules.js';
export function finalLayout(result,project,appearance=project){
  if(result?.status!=='solved'||result.chosen.some(choice=>choice<0))throw new Error('Finish the collapse before exporting the final layout.');
  const modules=new Map(project.modules.map(m=>[m.id,m]));
  const mm=Math.round((project.grid?.size||CELL_SIZE_MM/1000)*1000);
  return {app:'WFC Studio',version:1,units:'mm',cellSize:[mm,mm,mm],grid:{x:project.grid.nx,y:project.grid.ny,z:project.grid.nz},seed:result.seed,status:result.status,
    growthOrigin:project.growthOrigin||null,
    rules:project.colourRules?.enabled?{mode:'colour',colours:RULE_COLOURS.map(c=>c.id),horizontal:normaliseColourRules(project.colourRules).horizontal,vertical:normaliseColourRules(project.colourRules).vertical}:{mode:'sockets'},
    cells:Array.from(result.chosen,(choice,index)=>{const variant=result.variants[choice],module=modules.get(variant.module),coordinates=cellCoordinates(index,project.grid);return {...coordinates,center:cellBounds(coordinates,project.grid).center.map(v=>Math.round(v*1e6)/1000),module:module.id,name:module.name,tile:ruleColour(module),void:module.kind==='void',rotation:variant.turn<4?variant.turn*90:null,quaternion:variant.quaternion,colour:cellColor(appearance,project.grid,index,module)};})};
}
