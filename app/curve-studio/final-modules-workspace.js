(()=>{
 const $=id=>document.getElementById(id);let latest=window.seamformSelectedOutcome,batch=window.seamformOutcomes||[];
 try{latest||=JSON.parse(localStorage.getItem('seamform-selected-outcome-v1')||'null');}catch{}
 try{if(!batch.length)batch=JSON.parse(localStorage.getItem('seamform-outcomes-v1')||'[]');}catch{}
 window.addEventListener('seamform:outcomes',event=>{batch=event.detail;try{localStorage.setItem('seamform-outcomes-v1',JSON.stringify(batch));}catch{}});
 window.addEventListener('seamform:selected-outcome',event=>{latest=event.detail;try{localStorage.setItem('seamform-selected-outcome-v1',JSON.stringify(latest));}catch{}});
 function install(){const wfc=$('workflow-wfc');if(!wfc||$('workflow-final'))return false;
  const tab=document.createElement('button');tab.id='workflow-final';tab.setAttribute('role','tab');tab.setAttribute('aria-selected','false');tab.setAttribute('aria-controls','final-modules-workspace');tab.innerHTML='<strong>05 · Final modules</strong><small>Replace lines with geometry</small>';wfc.after(tab);
  const area=document.createElement('section');area.id='final-modules-workspace';area.hidden=true;area.innerHTML='<iframe title="Final modules · geometry replacement" style="border:0;width:100%;height:calc(100dvh - 165px);min-height:650px"></iframe>';document.body.append(area);const frame=area.querySelector('iframe');
  function send(){if(latest)frame.contentWindow?.postMessage({type:'seamform:final-input',output:latest,outcomes:batch,theme:document.documentElement.dataset.theme},location.origin);}
  tab.onclick=()=>{for(const id of ['curve-wfc-workspace','how-it-works','gallery','angle-guide','v4-families','custom-editor','workspace-intro']){const e=$(id);if(e)e.hidden=true;}document.querySelector('main').style.display='none';area.hidden=false;$('export').style.display='none';document.querySelectorAll('#workflow-tabs [role="tab"]').forEach(t=>t.setAttribute('aria-selected',t===tab));if(!frame.hasAttribute('src'))frame.src='./wfc-studio/final-modules.html';else send();const url=new URL(location.href);url.searchParams.set('view','final');url.hash='';history.replaceState(null,'',url);};
  document.addEventListener('click',event=>{if(event.target.closest('#workflow-generated,#workflow-shortlist,#workflow-create,#workflow-wfc,#workflow-learn')){area.hidden=true;tab.setAttribute('aria-selected','false');$('export').style.display='';}});
  window.addEventListener('message',event=>{if(event.origin===location.origin&&event.source===frame.contentWindow&&event.data?.type==='seamform:request-final-input')send();});
  if(window.initialCurveView==='final')tab.click();return true;
 }
 if(!install()){const observer=new MutationObserver(()=>{if(install())observer.disconnect();});observer.observe(document.body,{childList:true,subtree:true});}
})();
