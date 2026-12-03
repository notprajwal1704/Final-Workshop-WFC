import {migrateProject} from './cells.js';
const open=()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('wfc-studio',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('projects');
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
});
export async function loadDraft(){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('projects','readonly'),request=tx.objectStore('projects').get('draft');request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);tx.oncomplete=()=>db.close();});}
export async function saveDraft(project){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('projects','readwrite');tx.objectStore('projects').put(project,'draft');tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});}
export function projectJSON(project){return JSON.stringify({app:'WFC Studio',version:1,project},(_,value)=>ArrayBuffer.isView(value)?Array.from(value):value,2);}
export function readProject(text){const data=JSON.parse(text);if(data.app!=='WFC Studio'||data.version!==1||!data.project)throw new Error('Choose a WFC Studio project JSON file.');return migrateProject(data.project);}
