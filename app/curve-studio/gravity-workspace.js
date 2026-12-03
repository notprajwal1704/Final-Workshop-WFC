(()=>{
 const $=id=>document.getElementById(id);let latest=window.seamformSelectedOutcome;
 try{latest||=JSON.parse(localStorage.getItem('seamform-selected-outcome-v1')||'null');}catch{}
const defaults={E:69e9,density:2700,radius:.02,poisson:.33,support:'fixed',damping:.04,push:10};try{window.seamformGravityParameters={...defaults,...JSON.parse(localStorage.getItem('seamform-gravity-parameters-v1')||'{}')};}catch{window.seamformGravityParameters=defaults;}let ranking=null,autoRun=false;
 const area=document.createElement('section');area.id='gravity-workspace';area.hidden=true;area.innerHTML='<iframe title="Gravity and wobble simulation" style="width:100%;height:calc(100dvh - 160px);min-height:650px;border:0"></iframe>';document.body.append(area);const frame=area.querySelector('iframe');
 const compare=document.createElement('nav');compare.className='workshop-actions';
 const compareButton=document.createElement('button');compareButton.textContent='Open Seed Compare';
 compareButton.onclick=()=>$('workflow-seed-compare').click();
 compare.append(compareButton);area.prepend(compare);
 const tab=document.createElement('button');tab.id='workflow-gravity';tab.setAttribute('role','tab');tab.setAttribute('aria-controls','gravity-workspace');tab.setAttribute('aria-selected','false');tab.innerHTML='<strong>06 · Gravity & wobble</strong><small>Self-weight and movement</small>';
 const sendTheme=()=>frame.contentWindow?.postMessage({type:'workshop:theme',theme:document.documentElement.dataset.theme},location.origin);
 frame.addEventListener('load',sendTheme);
 new MutationObserver(sendTheme).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 function send(){if(latest&&frame.hasAttribute('src'))frame.contentWindow.postMessage({type:'seamform:gravity-input',output:latest,parameters:ranking?.parameters||window.seamformGravityParameters,ranking,autoRun,theme:document.documentElement.dataset.theme},location.origin);autoRun=false;}
 window.addEventListener('seamform:selected-outcome',event=>{latest=event.detail;if(ranking&&latest?.seed!==ranking.output.seed){ranking=null;autoRun=false;}if(!area.hidden)send();});
 window.addEventListener('message',event=>{if(event.origin!==location.origin||event.source!==frame.contentWindow)return;if(event.data?.type==='seamform:request-gravity-input')send();if(event.data?.type==='seamform:gravity-parameters'){if(ranking&&['E','density','radius','support','damping','push'].some(key=>ranking.parameters[key]!==event.data.parameters[key]))ranking=null;window.seamformGravityParameters=event.data.parameters;try{localStorage.setItem('seamform-gravity-parameters-v1',JSON.stringify(event.data.parameters));}catch{}window.dispatchEvent(new Event('seamform:gravity-parameters'));}});
 window.addEventListener('seamform:gravity-ranked',event=>{ranking=event.detail;latest=ranking.output;autoRun=true;tab.click();});
 tab.onclick=()=>{window.scrollTo({top:0,left:0});window.pauseTileDrawing?.();for(const id of ['curve-wfc-workspace','final-modules-workspace','how-it-works','gallery','angle-guide','v4-families','workspace-intro']){const e=$(id);if(e)e.hidden=true;}document.querySelector('main').style.display='none';area.hidden=false;document.querySelectorAll('#workflow-tabs [role="tab"]').forEach(t=>t.setAttribute('aria-selected',t===tab));if(!frame.hasAttribute('src'))frame.src='./wfc-studio/gravity.html';else send();const url=new URL(location.href);url.searchParams.set('view','gravity');history.replaceState(null,'',url);requestAnimationFrame(()=>{frame.style.width='100%';window.dispatchEvent(new Event('resize'));});};
 document.addEventListener('click',event=>{const other=event.target.closest('#workflow-tabs [role="tab"]');if(other&&other!==tab){area.hidden=true;tab.setAttribute('aria-selected','false');frame.contentWindow?.postMessage({type:'seamform:gravity-pause'},location.origin);}});
 function install(){if(!$('workflow-learn'))return false;$('workflow-tabs').append(tab);if(window.initialCurveView==='gravity')tab.click();return true;}
 if(!install()){const observer=new MutationObserver(()=>{if(install())observer.disconnect();});observer.observe(document.body,{childList:true,subtree:true});}
})();
