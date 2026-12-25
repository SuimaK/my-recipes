'use strict';
(() => {
  const P=PlannerModel, root=byId('planner');
  const labels={breakfast:'Завтрак',lunch:'Обед',dinner:'Ужин',snack:'Перекус',uncategorized:'Без категории'};
  const categories=['','Белковая основа','Гарнир','Овощи','Хлеб / основа','Соус','Добавка','Другое'];
  const formats=['','Горячее','Салат','Сэндвич','Ролл','Боул','Перекус','Другое'];
  let baseline, state, recipes=[], start=P.monday(P.date()), length=7, collapsed=new Set(), busy=false;
  const node=(tag,text)=>element(tag,text);
  function notice(text) {
    message(text);
    const d=[...document.querySelectorAll('.planner-dialog[open]')].at(-1);
    if(d) { let status=d.querySelector('.planner-error'); if(!status){status=node('p');status.className='planner-error';status.setAttribute('role','alert');d.append(status);} status.textContent=text; }
  }
  function button(text,action) { const b=node('button',text); b.type='button'; b.className='quiet'; b.onclick=action; return b; }
  function input(label,value='',type='text') { const box=node('label',label), el=node('input'); el.type=type; el.value=value; box.append(el); return {box,el}; }
  function select(label,items,value='') { const box=node('label',label),el=node('select'); for(const [v,t] of items) el.append(option(v,t)); el.value=value; box.append(el); return {box,el}; }
  function getDay(date) { let d=state.days.find(x=>x.date===date); if(!d) {d=P.day(date);state.days.push(d);} return d; }
  async function load() { [state,recipes]=await Promise.all([transact('readonly',s=>s.get('meal-planner'),'settings'),transact('readonly',s=>s.getAll())]); baseline=JSON.stringify(state); state=state ? P.validate(state):P.empty(); }
  async function save(action) {
    if(busy)return false; busy=true; const before=structuredClone(state);
    try { action(); P.validate(state); await new Promise((resolve,reject)=>{
      const tx=database.transaction('settings','readwrite'),store=tx.objectStore('settings'),request=store.get('meal-planner');
      let conflict=false;
      request.onsuccess=()=>{if(JSON.stringify(request.result)!==baseline){conflict=true;tx.abort();}else store.put(state);};
      tx.oncomplete=resolve;tx.onabort=()=>reject(Error(conflict?'План изменился в другой вкладке. Открой меню заново.':'Ошибка хранилища'));
    }); baseline=JSON.stringify(state); render(); return true; }
    catch(e){state=before;notice('Не удалось сохранить план. '+e.message);return false;} finally{busy=false;}
  }
  function dialog(title) {
    const d=node('dialog'), heading=node('h2',title), body=node('div');
    d.className='planner-dialog'; d.append(heading,body,button('Закрыть',()=>d.close()));
    d.addEventListener('close',()=>{d.remove();updateReloadCheck();}); document.body.append(d); d.showModal(); return {d,body};
  }
  function destination(title,callback,withMeal=true) {
    const {d,body}=dialog(title), date=input('Дата',P.date(),'date'), meal=select('Приём пищи',Object.entries(labels),'lunch');
    date.el.required=true; body.append(date.box); if(withMeal)body.append(meal.box);
    body.append(button('Добавить к меню',async()=>{if(!date.el.reportValidity() || !P.validDate(date.el.value))return; if(await save(()=>callback(getDay(date.el.value),meal.el.value)))d.close();}));
  }
  function targetMeal(day,type){let m=day.meals.find(x=>x.type===type);if(!m){m=P.meal(type);day.meals.push(m);}return m;}
  function transfer(entries,title,remove) { destination(title,(day,type)=>{targetMeal(day,type).entries.push(...entries.map(P.cloneEntry));remove?.();}); }
  function suggestions(c) {
    const byCategory={'Белковая основа':['Горячее','Салат','Сэндвич'],'Гарнир':['Горячее','Боул'],'Овощи':['Салат','Ролл'],'Хлеб / основа':['Сэндвич'],'Соус':['Салат','Сэндвич'],'Добавка':['Боул','Перекус']};
    return [...new Set([...(c.uses || []),...(byCategory[c.category] || ['Перекус'])])];
  }
  function componentEditor(existing,onDone) {
    const {d,body}=dialog(existing?'Изменить компонент':'Добавить компонент');
    const name=input('Название',existing?.name),category=select('Категория',categories.map(x=>[x,x || 'Не указана']),existing?.category || ''), link=select('Рецепт (необязательно)',[['','Без рецепта'],...recipes.map(r=>[r.id,r.title])],existing?.recipeId || ''),comment=input('Комментарий',existing?.comment),uses=input('Варианты использования через запятую',(existing?.uses || []).join(', '));
    name.el.required=true; body.append(name.box,category.box,link.box,comment.box,uses.box);
    body.append(button('Сохранить компонент',async()=>{if(!name.el.reportValidity() || !name.el.value.trim())return;
      const c={id:existing?.id || P.id(),name:name.el.value.trim(),category:category.el.value,recipeId:link.el.value?+link.el.value:null,comment:comment.el.value,uses:uses.el.value.split(',').map(x=>x.trim()).filter(Boolean),favorite:existing?.favorite || false};
      if(await save(()=>{const i=state.components.findIndex(x=>x.id===c.id);if(i<0)state.components.push(c);else state.components[i]=c;})){d.close();onDone?.(c);}
    }));
  }
  function library() {
    const {d,body}=dialog('Библиотека компонентов'), search=input('Найти компонент'),list=node('div');
    const draw=()=>{list.replaceChildren();for(const c of state.components.filter(c=>c.name.toLowerCase().includes(search.el.value.toLowerCase()))) {
      const card=node('article');card.className='component-card';card.append(node('h3',c.name),node('p',[c.category,c.comment].filter(Boolean).join(' · ')),button(c.favorite?'★ В избранном':'☆ В избранное',async()=>{await save(()=>{c.favorite=!c.favorite;});draw();}),button('Изменить',()=>componentEditor(c,draw)),button('Удалить',async()=>{if(confirm('Удалить компонент из библиотеки? Состав меню сохранится.')){await save(()=>{state.components=state.components.filter(x=>x.id!==c.id);});draw();}}));
      const recipe=recipes.find(r=>r.id===c.recipeId);if(recipe)card.append(button('Открыть рецепт',()=>{d.close();viewRecipe(recipe,true);}));
      card.append(button('Использовать в меню',()=>chooseTarget(c,'')));
      for(const use of suggestions(c))card.append(button(use,()=>chooseTarget(c,use)));list.append(card);
    }};
    const chooseTarget=(c,format)=>{const pick=dialog('Куда добавить блюдо?'),date=input('Дата',P.date(),'date'),meal=select('Приём пищи',Object.entries(labels),'lunch');pick.body.append(date.box,meal.box,button('Открыть конструктор',()=>{if(!P.validDate(date.el.value))return;pick.d.close();editor(date.el.value,null,null,{components:[structuredClone(c)],format},meal.el.value);}));};
    search.el.oninput=draw;body.append(search.box,button('Добавить компонент',()=>componentEditor(null,draw)),list);draw();
  }
  function editor(date,mealId,entry=null,seed={},mealType='lunch') {
    const {d,body}=dialog(entry?'Изменить блюдо':'Добавить блюдо');
    let mode=entry?.type || (seed.components?'combination':seed.recipeId?'recipe':'text'), chosen=structuredClone(entry?.components || seed.components || []);
    const tabs=node('div'), form=node('form'), fields=node('div'), name=input('Название блюда',entry?.name || ''),comment=input('Комментарий (необязательно)',entry?.comment || ''),quantity=input('Количество / порции (необязательно)',entry?.quantity || ''),format=select('Формат',formats.map(x=>[x,x || 'Не указан']),entry?.format || seed.format || ''),recipe=select('Рецепт',recipes.map(r=>[r.id,r.title]),entry?.recipeId || seed.recipeId || recipes[0]?.id || '');
    if(format.el.value !== (entry?.format || seed.format || '')) { format.el.append(option(entry?.format || seed.format,entry?.format || seed.format));format.el.value=entry?.format || seed.format; }
    name.el.maxLength=300;const history=node('datalist');history.id='dish-history';for(const t of state.history)history.append(option(t,t));name.el.setAttribute('list',history.id);
    const search=input('Поиск рецепта / компонента'),list=node('div'),selected=node('div'),template=input('Сохранить как шаблон', '', 'checkbox');
    const auto=()=>chosen.map(c=>c.name).join(' + ');
    const drawList=()=>{list.replaceChildren();selected.replaceChildren();const q=search.el.value.toLowerCase();
      if(mode==='recipe'){const previous=recipe.el.value;recipe.el.replaceChildren(...recipes.filter(r=>r.title.toLowerCase().includes(q)).map(r=>option(r.id,r.title)));if([...recipe.el.options].some(o=>o.value===previous))recipe.el.value=previous;}
      if(mode==='combination'){
        for(const c of chosen)selected.append(button('✓ '+c.name+' ×',()=>{chosen=chosen.filter(x=>x.id!==c.id);drawList();}));
        const recent=new Set(state.days.flatMap(d=>d.meals.flatMap(m=>m.entries.flatMap(e=>(e.components || []).map(c=>c.id)))));
        for(const c of [...state.components].sort((a,b)=>Number(b.favorite)-Number(a.favorite)||Number(recent.has(b.id))-Number(recent.has(a.id))).filter(c=>c.name.toLowerCase().includes(q))) {
          const b=button((c.favorite?'★ ':recent.has(c.id)?'Недавно · ':'')+c.name,()=>{if(!chosen.some(x=>x.id===c.id))chosen.push(structuredClone(c));drawList();});list.append(b);
        }
        name.el.placeholder=auto() || 'Название или описание из компонентов';
      }
    };
    const draw=()=>{fields.replaceChildren();if(mode!=='text')fields.append(search.box);if(mode==='recipe')fields.append(recipe.box);if(mode==='combination')fields.append(format.box,selected,list,button('Добавить компонент',()=>componentEditor(null,c=>{chosen.push(structuredClone(c));drawList();})),template.box);
      for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));drawList();};
    for(const [value,text] of [['text','Написать блюдо'],['recipe','Выбрать рецепт'],['combination','Собрать из компонентов']]){const b=button(text,()=>{mode=value;draw();});b.dataset.mode=value;tabs.append(b);}
    search.el.oninput=drawList;
    const submit=node('button',entry?'Сохранить изменения':'Добавить в меню');submit.type='submit';
    form.append(fields,name.box,history,quantity.box,comment.box,submit);body.append(tabs,form);
    if(!entry && state.templates.length){const templates=select('Шаблоны',[['','Выбрать шаблон'],...state.templates.map(t=>[t.id,t.name])]);templates.el.onchange=()=>{const t=state.templates.find(x=>x.id===templates.el.value);if(t){mode='combination';chosen=structuredClone(t.components);name.el.value=t.name;format.el.value=t.format || '';draw();}};body.prepend(templates.box);}
    form.onsubmit=async e=>{e.preventDefault();const r=recipes.find(x=>x.id===+recipe.el.value);const title=name.el.value.trim() || (mode==='recipe'?r?.title:mode==='combination'?auto():'');
      if(!title || mode==='combination'&&!chosen.length || mode==='recipe'&&!r){notice('Укажи название, выбери рецепт или компоненты.');return;}
      const item={id:entry?.id || P.id(),type:mode,name:title,comment:comment.el.value,quantity:quantity.el.value,recipeId:mode==='recipe'?r.id:null,components:mode==='combination'?structuredClone(chosen):[],format:format.el.value};
      if(await save(()=>{const day=getDay(date),meal=day.meals.find(x=>x.id===mealId) || targetMeal(day,mealType);if(entry){const i=meal.entries.findIndex(x=>x.id===entry.id);meal.entries[i]=item;}else meal.entries.push(item);state.history=[...new Set([title,...state.history])];if(mode==='combination'&&template.el.checked)state.templates.push({id:P.id(),name:title,format:item.format,components:structuredClone(chosen)});} ))d.close();
    };draw();if(mode==='text')name.el.focus();
  }
  function render() {
    root.replaceChildren();const intro=node('div');intro.className='planner-toolbar';
    intro.append(node('h2','План питания'),button('Компоненты',library));
    const nav=node('div');nav.className='planner-toolbar';
    const period=select('Период',[['7','7 дней'],['14','14 дней']],String(length));period.el.onchange=()=>{length=+period.el.value;render();};
    const jump=input('Перейти к дате',start,'date');jump.el.onchange=()=>{if(P.validDate(jump.el.value)){start=P.monday(jump.el.value);render();}};
    nav.append(button('←',()=>{start=P.shift(start,-length);render();}),node('strong',P.parse(start).toLocaleDateString('ru-RU')+' — '+P.parse(P.shift(start,length-1)).toLocaleDateString('ru-RU')),button('→',()=>{start=P.shift(start,length);render();}),period.box,button('Сегодня',()=>{start=P.monday(P.date());collapsed.delete(P.date());render();byId('day-'+P.date())?.scrollIntoView({block:'center'});}),jump.box);
    root.append(intro,nav);const grid=node('div');grid.className='planner-grid';root.append(grid);
    for(let i=0;i<length;i++) {
      const date=P.shift(start,i),day=state.days.find(x=>x.date===date) || P.day(date),card=node('article');card.className='planner-day'+(date===P.date()?' is-today':'');card.id='day-'+date;
      const title=node('h3'),toggle=button(P.parse(date).toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'short'})+(date===P.date()?' · Сегодня':''),()=>{collapsed.has(date)?collapsed.delete(date):collapsed.add(date);render();});toggle.setAttribute('aria-expanded',String(!collapsed.has(date)));title.append(toggle);card.append(title);
      if(!collapsed.has(date)){
        card.append(button('Копировать день',()=>destination('Копировать день (добавить к существующему)',target=>{let snack=0;
          for(const m of structuredClone(day.meals)) {
            let dest=m.type==='snack'?target.meals.filter(x=>x.type==='snack')[snack++]:targetMeal(target,m.type);
            if(!dest){dest=P.meal(m.type);target.meals.push(dest);}
            if(!dest.time)dest.time=m.time;
            dest.entries.push(...m.entries.map(P.cloneEntry));
          }},false)));
        for(const meal of day.meals) {
          const block=node('section');block.className='planner-meal';const header=node('div');header.className='planner-meal-heading';
          header.append(node('strong',labels[meal.type]),button('+',()=>editor(date,meal.id,null,{},meal.type)));header.lastChild.setAttribute('aria-label','Добавить: '+labels[meal.type]+' '+date);block.append(header);
          const time=input('Время',meal.time || '','time');time.el.onchange=()=>save(()=>{const m=getDay(date).meals.find(x=>x.id===meal.id) || targetMeal(getDay(date),meal.type);m.time=time.el.value;});const timing=node('details');timing.append(node('summary',meal.time || 'Указать время'),time.box);block.append(timing);
          for(const entry of meal.entries){const row=node('div');row.className='planner-entry';row.append(button(entry.name,()=>editor(date,meal.id,entry)),node('small',[entry.format,entry.quantity,entry.comment,...(entry.components || []).map(c=>c.name)].filter(Boolean).join(' · ')));
            const actions=node('details');actions.append(node('summary','Действия'));
            const recipe=recipes.find(r=>r.id===entry.recipeId);if(recipe)actions.append(button('Открыть рецепт',()=>viewRecipe(recipe,true)));
            actions.append(button('Дублировать',()=>save(()=>{meal.entries.push(P.cloneEntry(entry));})),button('Копировать',()=>transfer([entry],'Копировать блюдо')),button('Перенести',()=>transfer([entry],'Перенести блюдо',()=>{meal.entries=meal.entries.filter(x=>x.id!==entry.id);})),button('Удалить',()=>save(()=>{meal.entries=meal.entries.filter(x=>x.id!==entry.id);} )));
            if(entry.type==='text')actions.append(button('Создать рецепт',()=>editRecipe({title:entry.name,servings:1,ingredients:[],instructions:'',category:'other'},true)));
            row.append(actions);block.append(row);
          }
          if(meal.entries.length)block.append(button('Копировать приём пищи',()=>transfer(meal.entries,'Копировать приём пищи')));
          card.append(block);
        }
        card.append(button('+ Ещё перекус',()=>save(()=>{getDay(date).meals.push(P.meal('snack'));})));
      }grid.append(card);
    }
  }
  window.openPlanner=async()=>{await load();render();};
  window.recipeInPlanner=async recipe=>{await load();render();editor(P.date(),null,null,{recipeId:recipe.id});};
  window.legacyInPlanner=async menu=>{await load();destination('Старое меню → дата, без категории',day=>{const m=targetMeal(day,'uncategorized');m.entries.push(...menu.entries.map(e=>({id:P.id(),type:'recipe',recipeId:e.recipeId,name:e.name || recipes.find(r=>r.id===e.recipeId)?.title || 'Рецепт удалён',quantity:String(e.servings),servings:e.servings})));},false);};
})();
