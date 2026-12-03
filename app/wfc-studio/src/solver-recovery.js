export function recoveryConfig(config,attempt) {
  // Change search preferences only. Endpoints, angles, hierarchy, pins and supports stay fixed.
  const factor=attempt<2?1:attempt===2?10:50;
  return {...config,modules:config.modules.map(module=>({...module,
    weight:module.kind==='void'&&module.enabled&&module.weight>0?Math.min(100, module.weight*factor):module.weight}))};
}
export function failureExplanation(config,result,supportRejected=false) {
  const active=config.modules.filter(m=>m.enabled&&m.weight>0&&m.kind!=='void');
  if(!active.length)return 'No non-empty tiles are available. Select at least one shortlisted tile; selecting a tile only permits it, it does not require it.';
  if(supportRejected)return 'Connected candidates were found, but none passed the requested ground-support check. Add ground-facing connections or change the grid/support settings.';
  if(result.status==='limit')return 'The search budget was reached, not a proof that these rules are impossible. Automatic retries tried other seeds and gave empty cells more preference.';
  if(config.faceMatch&&!config.outerBoxOpen&&!config.capBoundary)return 'This tile pool cannot form a connected assembly with strict Ground only boundaries. Enable Cap closed exterior ends, add end tiles, or use Outer box. Trying more seeds cannot repair a proven boundary conflict.';
  const angle=config.jointAngles?' the '+config.jointAngles.min+'°–'+config.jointAngles.max+'° joint range,':'';
  return 'No connected non-empty assembly satisfies this tile pool,'+angle+' height/placement and boundary rules. Empty cells cannot replace the neighbour of an exposed interior line endpoint. Add compatible tile options, adjust the joint range, or allow outer-box openings.';
}

export function catalogueWarnings(config) {
  const h=config.valencyHierarchy;if(!h)return [];
  const active=new Set(config.modules.filter(m=>m.enabled&&m.weight>0&&m.kind!=='void').map(m=>m.valency));
  return (h.scope==='base'?[['base','Base']]:[['base','Base'],['middle','Middle'],['top','Top']]).filter(([key])=>!active.has(h[key])).map(([key,name])=>name+(h.scope==='boundary'?' boundary':' band')+': no V'+h[key]+' options are available, so these constrained cells can only be empty.');
}
