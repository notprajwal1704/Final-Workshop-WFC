export const groupNames = {
  rhythm: 'Floral',
  random: 'Random',
  more: 'More options · V3 / V4',
};

const names = {
  rhythm: ['Single bloom', 'Paired blooms', 'Staggered blooms'],
  random: ['Mixed tile set', 'Alternate layout', 'Third layout'],
  more: ['Most V4', 'Alternate layout', 'Third layout'],
};

export const groupDimensions = height => `3 × 3 × ${height}`;
export const rankSevenSeed = 694667228;
export const optionName = (style,index) => names[style][index];

export async function loadRankSevenStoryboard() {
  const response = await fetch('/saved-seeds.json');
  if (!response.ok) throw Error('The saved Seed Compare models could not be loaded.');
  const { seeds } = await response.json();
  const entry = seeds.find(item => item.id === 'c8a5cfc6-ef10-465b-abec-e7145d77d8fe');
  if (entry?.snapshot?.seed !== rankSevenSeed || entry.snapshot.cells.length !== 20) {
    throw Error('The saved rank #7 model was not found.');
  }
  function asOption({snapshot}) {
    const used = new Set(snapshot.cells.map(cell => cell.module || cell.key));
    const modules = snapshot.modules.filter(module => used.has(module.id));
    const byId = new Map(modules.map(module=>[module.id,module.valency]));
    const mix = {2:0,3:0,4:0};
    for (const cell of snapshot.cells) {
      const type = byId.get(cell.module || cell.key);
      if (type in mix) mix[type]++;
    }
    return {snapshot:{...snapshot,modules}, metrics:{mix}, animation:{steps:[],tiles:[],modules:[]}};
  }
  const option=asOption(entry);
  const {nx,ny,nz,size}=entry.snapshot;
  const comparable=seeds.filter(item=>{
    const model=item.snapshot;
    return item.id!==entry.id && model?.status==='solved' && model.cells.length &&
      model.nx===nx && model.ny===ny && model.nz===nz && model.size===size;
  });
  const variants=[comparable.find(item=>item.seed===rankSevenSeed),comparable.find(item=>item.seed!==rankSevenSeed)];
  return {option,variants:[option,...variants.filter(Boolean).map(asOption)]};
}

export async function loadWorkshopOptions() {
  const response = await fetch('/workshop-exploration.json');
  if (!response.ok) throw new Error('The solved options could not be loaded.');
  return response.json();
}
