(()=>{
 const $=id=>document.getElementById(id);let adapter,worker,phase='idle',fingerprint='',batch=[];
 const report=text=>$('wfc-gravity-status').textContent=text;
 const parameters=()=>({...{E:69e9,density:2700,radius:.02,poisson:.33,support:'fixed',damping:.04,push:10},...window.seamformGravityParameters});
 const stamp=()=>JSON.stringify({state:adapter.getState(),parameters:parameters()});
 function finish(){worker?.terminate();worker=null;phase='idle';$('wfc-gravity-run').disabled=false;$('wfc-gravity-cancel').disabled=true;}
 function table(rows){const list=$('wfc-gravity-results');list.replaceChildren();for(const row of rows){const item=document.createElement('p');item.textContent='Outcome '+(row.index+1)+' · seed '+row.seed+' · '+(row.valid?'worst movement '+(row.worst*1000).toFixed(2)+' mm ('+(row.score*100).toFixed(3)+'% height)':'not ranked: '+row.reason);list.append(item);}}
 function install(){adapter=window.seamformWfcControls;if(!adapter||$('wfc-gravity-run'))return false;
  const section=document.createElement('section');section.innerHTML='<h2>Generate & compare movement</h2><button id="wfc-gravity-run">Generate + gravity rank</button> <button id="wfc-gravity-cancel" disabled>Cancel comparison</button><p id="wfc-gravity-assumptions" class="hint"></p><p class="hint">Runs each outcome with gravity and separate X/Z push tests. Selects the lowest worst displacement relative to height. Uses the beam settings from tab 06; all candidates share the same settings. This comparison does not establish safety or unanchored standing stability.</p><p id="wfc-gravity-status" class="hint" role="status">Ready for one-click generation and comparison.</p><div id="wfc-gravity-results" class="hint"></div>';
  document.querySelector('.wfc-selection').prepend(section);
  function assumptions(){const p=parameters();$('wfc-gravity-assumptions').textContent='E '+(p.E/1e9).toFixed(2)+' GPa · density '+p.density+' kg/m³ · radius '+(p.radius*1000).toFixed(1)+' mm · '+p.support+' feet · '+p.push+' N, 0.25 s pushes · damping '+p.damping+'.';}
  assumptions();window.addEventListener('seamform:gravity-parameters',assumptions);
  $('wfc-gravity-run').onclick=()=>{phase='starting';$('wfc-gravity-run').disabled=true;$('wfc-gravity-cancel').disabled=false;$('wfc-gravity-results').replaceChildren();fingerprint=stamp();report('1/3 · Generating WFC outcomes…');$('wfc-run').click();phase='generating';};
  $('wfc-gravity-cancel').onclick=()=>{if(phase==='generating')adapter.frame.contentWindow.postMessage({type:'seamform:cancel-generation'},location.origin);finish();report('Comparison cancelled.');};return true;
 }
 window.addEventListener('seamform:wfc-controls-ready',install);if(!install())window.addEventListener('load',install,{once:true});
 window.addEventListener('message',event=>{if(!adapter||event.origin!==location.origin||event.source!==adapter.frame.contentWindow)return;const data=event.data;
  if(data?.type==='seamform:wfc-selected'&&phase==='selecting'){finish();report('Selected seed '+data.seed+' with the lowest simulated movement. Results are available in tab 06.');window.dispatchEvent(new CustomEvent('seamform:gravity-ranked',{detail:window.seamformGravityRanking}));}
  if(data?.type==='seamform:wfc-save-error'&&phase!=='idle'){finish();report(data.message);}
  if(data?.type!=='seamform:wfc-outcomes'||phase!=='generating')return;
  batch=data.outcomes||[];if(!batch.length){finish();report('No valid WFC outcomes were generated; no gravity winner was selected.');return;}
  phase='ranking';worker=new Worker('./wfc-studio/src/gravity-ranking-worker.js',{type:'module'});const testedParameters=parameters();
  worker.onerror=error=>{finish();report('Gravity comparison could not complete: '+error.message);};
  worker.onmessage=({data})=>{
   if(data.type==='progress')report('2/3 · Simulating outcome '+(data.index+1)+'/'+data.total+' under gravity and X/Z pushes…');
   if(data.type!=='ranked')return;table(data.rows);
   if(!data.best){finish();report('No candidate passed the numerical/model-range checks. Review member size, supports and geometry in tab 06.');return;}
   if(stamp()!==fingerprint){finish();report('WFC settings changed during comparison. Run again to select from the current setup.');return;}
   const winner=batch[data.best.index];window.seamformGravityRanking={...data,output:winner};phase='selecting';report('3/3 · Selecting outcome '+(data.best.index+1)+' · seed '+winner.seed+'…');adapter.frame.contentWindow.postMessage({type:'seamform:select-wfc-seed',seed:winner.seed},location.origin);
  };
  worker.postMessage({type:'rank',outcomes:batch,parameters:testedParameters});
 });
})();
