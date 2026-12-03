import {assemblyMesh,objText,mtlText} from './geometry.mjs';
import {zipStore} from './zip.mjs';
export class Output{
 constructor(notify,canvas){this.notify=notify;this.canvas=canvas;this.folder=null;this.recorder=null;this.stream=null;this.chunks=[];this.lastRecording=null;this.lastExport=null;}
 async selectFolder(){if(!window.showDirectoryPicker){this.notify('Folder access is unavailable here. Browser downloads are enabled.');return;}try{const folder=await window.showDirectoryPicker({mode:'readwrite',id:'schwarz-output'});this.folder=folder;this.notify('Save folder: '+folder.name+' · exports / recordings');return folder.name;}catch(e){if(e.name!=='AbortError')this.notify('Folder access was not granted. Browser downloads remain available.');}}
 async writeToFolder(blob,name,kind){const sub=await this.folder.getDirectoryHandle(kind,{create:true}),file=await sub.getFileHandle(name,{create:true}),writer=await file.createWritable();try{await writer.write(blob);await writer.close();}catch(e){try{await writer.abort();}catch{}throw e;}return 'Saved to '+this.folder.name+'/'+kind+'/'+name;}
 async save(blob,name,kind){if(this.folder){try{return await this.writeToFolder(blob,name,kind);}catch(e){this.notify('Folder write failed. Downloading the file instead.');}}return this.download(blob,name);}
 download(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return 'Downloaded '+name;
 }
 async export(catalogue,snapshot){if(snapshot.status!=='solved')throw Error('Finish generation before exporting a validated assembly.');if(catalogue.family==='ConnectedCubes'||snapshot.kind==='connected-cubes'||snapshot.wireframe){this.notify('Use Export Stage OBJ or JSON for Connected Cubes structural network.');return;}const mesh=assemblyMesh(catalogue,snapshot.chosen,snapshot.dims,snapshot.mask),base='schwarz-'+snapshot.dims.join('x')+'-'+Date.now(),obj=objText(mesh,base+'.mtl'),mtl=mtlText();this.lastExport={mesh,obj,mtl,base};if(this.folder){try{await this.writeToFolder(new Blob([mtl],{type:'text/plain'}),base+'.mtl','exports');await this.writeToFolder(new Blob([obj],{type:'text/plain'}),base+'.obj','exports');this.notify('Saved OBJ + MTL to '+this.folder.name+'/exports');return this.lastExport;}catch(e){this.notify('Folder write failed. Downloading OBJ + MTL together.');}}
  const archive=new Blob([zipStore([[base+'.obj',obj],[base+'.mtl',mtl]])],{type:'application/zip'});this.lastExport.archive=archive;this.notify(await this.download(archive,base+'.zip'));return this.lastExport;}
 start(){if(typeof MediaRecorder==='undefined'||!this.canvas.captureStream)throw Error('Canvas recording is unavailable in this browser. Use current Edge or Chrome.');if(this.recorder)return;
  const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm','video/mp4'].find(t=>MediaRecorder.isTypeSupported(t));if(!mime)throw Error('No supported recording format was found.');
  this.stream=this.canvas.captureStream(30);this.chunks=[];this.finishing=false;let recorder;
  try{recorder=new MediaRecorder(this.stream,{mimeType:mime,videoBitsPerSecond:7000000});}catch(e){this.stream.getTracks().forEach(t=>t.stop());this.stream=null;throw e;}
  this.recorder=recorder;this.recordingDone=new Promise(resolve=>{this.recordingResolve=resolve;});recorder.ondataavailable=e=>{if(e.data.size)this.chunks.push(e.data);};recorder.onerror=e=>{this.notify('Recording failed: '+(e.error?.message||'encoder error'));this.stop();};
  recorder.onstop=async()=>{const blob=new Blob(this.chunks,{type:recorder.mimeType}),extension=recorder.mimeType.includes('mp4')?'mp4':'webm';this.stream?.getTracks().forEach(t=>t.stop());this.stream=null;this.chunks=[];this.lastRecording=blob;try{this.notify(await this.save(blob,'schwarz-'+Date.now()+'.'+extension,'recordings'));}finally{this.recorder=null;this.recordingResolve(blob);this.onStopped?.();}};
  recorder.start(250);this.notify('Recording viewport · press Stop Recording to save · no camera or microphone');
 }
 stop(){if(this.recorder&&this.recorder.state!=='inactive'){this.finishing=true;this.recorder.stop();}return this.recordingDone;}
 dispose(){if(this.recorder?.state!=='inactive')this.recorder?.stop();this.stream?.getTracks().forEach(t=>t.stop());}
}

