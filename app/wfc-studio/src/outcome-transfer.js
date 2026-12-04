export function outcomeSnapshot(result,config){
 const cells=[],{nx,ny,nz,size}=config.grid;
 if(result?.status!=='placement'&&result?.chosen&&result.variants)result.chosen.forEach((choice,index)=>{const variant=result.variants[choice];if(!variant||variant.module==='void')return;cells.push({module:variant.module,key:variant.module.startsWith('seamform_')?variant.module.slice(9):variant.module,turn:variant.turn||0,quaternion:variant.quaternion?.slice(),x:index%nx,y:Math.floor(index/(nx*nz)),z:Math.floor(index/nx)%nz});});
 return {seed:result?.seed,nx,ny,nz,size,cells,modules:config.modules.filter(m=>m.kind!=='void').map(m=>({id:m.id,name:m.name,valency:m.valency,geometry:m.geometry,faceProfiles:m.faceProfiles,sockets:m.sockets})),usage:result?.stats?.counts||{},status:result?.status,message:result?.message,diagnostics:result?.diagnostics};
}
