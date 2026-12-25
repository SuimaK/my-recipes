'use strict';
// Calendar strings are local dates, never UTC instants.
const PlannerModel = (() => {
  const id = () => crypto.randomUUID();
  const date = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const parse = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y,m-1,d,12); };
  const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && date(parse(s)) === s;
  const shift = (s,n) => { const d=parse(s); d.setDate(d.getDate()+n); return date(d); };
  const monday = s => shift(s,-((parse(s).getDay()+6)%7));
  const empty = () => ({id:'meal-planner',version:1,days:[],components:[],templates:[],history:[]});
  const meal = type => ({id:id(),type,time:'',entries:[]});
  const day = date => ({date,meals:['breakfast','lunch','dinner','snack'].map(meal)});
  const cloneEntry = e => ({...structuredClone(e),id:id()});
  function validate(p) {
    const text = x => typeof x === 'string';
    const list = (xs,check) => Array.isArray(xs) && xs.every(check);
    const component = c => c && text(c.id) && text(c.name) && c.name.trim() && (c.recipeId == null || Number.isInteger(c.recipeId));
    const entry = e => e && text(e.id) && text(e.name) && ['text','recipe','combination'].includes(e.type) && (e.recipeId == null || Number.isInteger(e.recipeId)) && (e.components == null || list(e.components,component));
    if (!p || p.id!=='meal-planner' || p.version!==1 || !list(p.days,d => validDate(d.date) && list(d.meals,m => text(m.id) && ['breakfast','lunch','dinner','snack','uncategorized'].includes(m.type) && list(m.entries,entry))) || !list(p.components,c => component(c) && list(c.uses || [],text)) || !list(p.templates,t => text(t.id) && text(t.name) && list(t.components,component)) || !list(p.history,text)) throw Error('Повреждён план питания');
    if (new Set(p.days.map(d=>d.date)).size!==p.days.length) throw Error('Повтор даты в плане');
    return p;
  }
  // Additive import: preserve local edits, add independent incoming entries by stable ID.
  function merge(local,incoming,mapping=new Map()) {
    const out=structuredClone(local || empty()), source=structuredClone(validate(incoming));
    const remap = x => { if(x.recipeId != null) x.recipeId=mapping.get(x.recipeId) ?? null; (x.components || []).forEach(remap); };
    source.components.forEach(remap); source.templates.forEach(remap);
    for(const key of ['components','templates']) for(const item of source[key]) if(!out[key].some(x=>x.id===item.id)) out[key].push(item);
    for(const d of source.days) {
      let target=out.days.find(x=>x.date===d.date);
      if(!target) { target={date:d.date,meals:[]}; out.days.push(target); }
      for(const m of d.meals) {
        let meal=target.meals.find(x=>x.id===m.id) || (m.type!=='snack' && target.meals.find(x=>x.type===m.type));
        if(!meal) { meal={...m,entries:[]}; target.meals.push(meal); }
        for(const e of m.entries) { remap(e); if(!target.meals.some(x=>x.entries.some(a=>a.id===e.id))) meal.entries.push(e); }
      }
    }
    out.history=[...new Set([...out.history,...source.history])]; return out;
  }
  return {id,date,parse,validDate,shift,monday,empty,meal,day,cloneEntry,validate,merge};
})();
