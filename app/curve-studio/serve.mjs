import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),studio=path.resolve(root,'../wfc-studio'),stateFile=path.join(root,'.wfc-shared-config.json'),savedSeedsFile=path.join(root,'saved-seeds.json'),savedSetupsFile=path.join(root,'saved-setups.json');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.gif':'image/gif','.svg':'image/svg+xml','.wasm':'application/wasm'};
const allowed=['size','hierarchy','base','middle','top','boundaries','animationSpeed','angleRule','angleMin','angleMax','groupRotations','capBoundary','boundaryMode','outcomeCount','avoidSymmetry','shapeScaleVersion','shapePreset','lastGrid','requireGroundSupport','hierarchyScope','requireBaseContact','showRules','showPalette','linkStems','seedLocked','generationSeed','wfcValencyPool','spatialLinks','archRules'];
function cleanSettings(input){const s=Object.fromEntries(allowed.filter(k=>input[k]!==undefined).map(k=>[k,input[k]]));if(!Number.isFinite(s.size)||s.size<1||s.size>10000)throw new Error('Invalid voxel size');const g=s.lastGrid;if(!g||!['nx','ny','nz'].every(k=>Number.isInteger(g[k])&&g[k]>=1&&g[k]<=64)||g.nx*g.ny*g.nz>8192)throw new Error('Invalid grid');if(!['box','pyramid','dome','branching'].includes(s.shapePreset))throw new Error('Invalid shape');return s;}
function isLocalOrigin(origin){return !origin||/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);}
async function readBody(req,maxBytes){let body='',size=0;for await(const chunk of req){size+=chunk.length;if(size>maxBytes){const err=new Error('Payload too large');err.status=413;throw err;}body+=chunk.toString('utf8');}return body;}
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api/workspace-config'){
  if(req.method==='GET'){json(res,200,fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):{revision:0,settings:null});return;}
  if(req.method==='PUT'){
   if(!isLocalOrigin(req.headers.origin)){json(res,403,{error:'Local app requests only'});return;}
   const body=await readBody(req,32768);
   const settings=cleanSettings(JSON.parse(body)),data={revision:Date.now(),settings};fs.writeFileSync(stateFile,JSON.stringify(data,null,2));json(res,200,data);return;
  }json(res,405,{error:'Method not allowed'});return;
 }
 if(url.pathname==='/api/saved-seeds'){
  if(req.method==='GET'){json(res,200,fs.existsSync(savedSeedsFile)?JSON.parse(fs.readFileSync(savedSeedsFile,'utf8')):{format:'seamform-seed-comparison',version:1,exportedAt:null,beamParameters:null,seeds:[]});return;}
  if(req.method==='PUT'){
   if(!isLocalOrigin(req.headers.origin)){json(res,403,{error:'Local app requests only'});return;}
   const payload=JSON.parse(await readBody(req,50*1024*1024));
   if(payload?.format!=='seamform-seed-comparison'||!Array.isArray(payload.seeds)){json(res,400,{error:'Invalid saved-seeds payload'});return;}
   const data={format:'seamform-seed-comparison',version:1,exportedAt:payload.exportedAt||new Date().toISOString(),beamParameters:payload.beamParameters||null,seeds:payload.seeds};
   fs.writeFileSync(savedSeedsFile,JSON.stringify(data,null,2));
   json(res,200,{ok:true,count:data.seeds.length,file:'app/curve-studio/saved-seeds.json'});return;
  }json(res,405,{error:'Method not allowed'});return;
 }
 if(url.pathname==='/api/saved-setups'){
  if(req.method==='GET'){json(res,200,fs.existsSync(savedSetupsFile)?JSON.parse(fs.readFileSync(savedSetupsFile,'utf8')):{format:'seamform-wfc-setups-bundle',version:1,exportedAt:null,setups:[]});return;}
  if(req.method==='PUT'){
   if(!isLocalOrigin(req.headers.origin)){json(res,403,{error:'Local app requests only'});return;}
   const payload=JSON.parse(await readBody(req,50*1024*1024));
   if(payload?.format!=='seamform-wfc-setups-bundle'||!Array.isArray(payload.setups)){json(res,400,{error:'Invalid saved-setups payload'});return;}
   const data={format:'seamform-wfc-setups-bundle',version:1,exportedAt:payload.exportedAt||new Date().toISOString(),setups:payload.setups};
   fs.writeFileSync(savedSetupsFile,JSON.stringify(data,null,2));
   json(res,200,{ok:true,count:data.setups.length,file:'app/curve-studio/saved-setups.json'});return;
  }json(res,405,{error:'Method not allowed'});return;
 }
 const isStudio=url.pathname.startsWith('/wfc-studio/'),base=isStudio?studio:root,relative=decodeURIComponent(isStudio?url.pathname.slice(12):url.pathname.slice(1)),file=path.resolve(base,relative||'index.html');
 if(relative.startsWith('.')||!file.startsWith(base+path.sep)){res.writeHead(403);res.end();return;}
 const data=fs.readFileSync(file);res.writeHead(200,{'Content-Type':(mime[path.extname(file)]||'application/octet-stream')+'; charset=utf-8','Cache-Control':'no-store'});res.end(data);
 }catch(error){if(req.url.startsWith('/api/'))json(res,error.status||400,{error:error.message});else{res.writeHead(404);res.end('Not found');}}}).listen(5174,'127.0.0.1',()=>{const url='http://127.0.0.1:5174/';console.log('Final Workshop WFC '+url);if(process.argv.includes('--open')){if(process.platform==='win32')execFile('cmd.exe',['/c','start','',url],()=>{});else if(process.platform==='darwin')execFile('open',[url],()=>{});else execFile('xdg-open',[url],()=>{});}});
