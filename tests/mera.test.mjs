import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {serve} from './serve.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
let server, browser, base;
before(async () => {
  server = await serve(0); base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args:['--no-sandbox','--disable-dev-shm-usage']} : {});
});
after(async () => {await browser?.close(); server?.close();});
async function fresh(t) {
  const context = await browser.newContext({viewport:{width:390,height:844}});
  t.after(() => context.close()); const page = await context.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(e.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base); await page.waitForFunction(() => !document.getElementById('add-trigger').disabled);
  return page;
}
const recipe = (id, title, extra={}) => ({id,title,servings:2,minutes:20,instructions:'Смешать.',ingredients:[{name:'Фасоль',amount:'100',unit:'г'}],...extra});
async function seed(page, recipes) {await page.evaluate(async rows => {for (const r of rows) await transact('readwrite', s => s.put(r)); await listRecipes();}, recipes);}
const titles = p => p.locator('#recipes .tile:not([hidden]) strong').allTextContents();
const stored = p => p.evaluate(() => transact('readonly', s => s.getAll()));
const backupFile = data => ({name:'test-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
async function upload(page, data) {await page.click('#open-backups'); await page.setInputFiles('#restore-file', backupFile(data)); await page.waitForFunction(() => document.getElementById('restore-info').textContent);}
async function download(page, only=false) {
  await page.click('#open-backups');
  const [file] = await Promise.all([page.waitForEvent('download'),page.click(only?'#export-recipes':'#export-backup')]);
  return JSON.parse(readFileSync(await file.path(), 'utf8'));
}
test('v2 → v3 сохраняет ID, фото, заметки, меню и старые поля; seed идемпотентен', async t => {
  const context = await browser.newContext(); t.after(() => context.close()); const page = await context.newPage();
  server.overrides.set('/migration-blank.html', '<!doctype html><title>Migration test</title>');
  await page.goto(base+'migration-blank.html');
  const old = recipe(42, 'Старый рецепт', {favorite:true, isPrep:true, comments:[{id:'note',text:'Моя заметка',createdAt:'2026-01-01'}], custom:'сохранить'});
  await page.evaluate(async r => {
    await new Promise((resolve,reject) => {
      const req=indexedDB.open('recipekeeper-stage-one',2);
      req.onupgradeneeded=()=>{req.result.createObjectStore('recipes',{keyPath:'id',autoIncrement:true});req.result.createObjectStore('menus',{keyPath:'id',autoIncrement:true});};
      req.onsuccess=()=>{const db=req.result;const tx=db.transaction(['recipes','menus'],'readwrite');tx.objectStore('recipes').put({...r, photo:new Blob(['original-bytes'],{type:'image/jpeg'})});tx.objectStore('menus').put({id:9,name:'Неделя',entries:[{recipeId:42,servings:3}]});tx.oncomplete=()=>{db.close();resolve();};tx.onabort=reject;};
    });
  }, old);
  await page.goto(base); await page.waitForFunction(() => !document.getElementById('add-trigger').disabled);
  const state=await page.evaluate(async()=>{const [r]=await transact('readonly',s=>s.getAll());const {photo,...rest}=r; return {r:rest,photo:await photo.text(),version:database.version,menus:await transact('readonly',s=>s.getAll(),'menus'),tags:meraTags.length};});
  assert.deepEqual(state.r,old); assert.equal(state.photo,'original-bytes');assert.equal(state.version,3);assert.equal(state.menus[0].entries[0].recipeId,42);assert.equal(state.tags,17);
  await page.evaluate(()=>changeMeraTag('fish',{archived:true}));await page.reload();await page.waitForFunction(()=>!document.getElementById('add-trigger').disabled);
  assert.equal(await page.evaluate(()=>meraTags.find(t=>t.id==='fish').archived),true);
});
test('редактор: множественные теги, независимый ресурс, prep, заметки и избранное', async t => {
  const p=await fresh(t);await seed(p,[recipe(1,'Салат',{favorite:true,comments:[{id:'n',text:'Заметка',createdAt:'2026-01-01'}]})]);
  await p.click('.tile-open');await p.click('#edit');await p.locator('#form summary',{hasText:'Подборки и теги'}).click();
  await p.selectOption('#editor-resource','low');await p.locator('#editor-tags button',{hasText:'Источник белка'}).click();await p.locator('#editor-tags button',{hasText:'Бобовые',exact:true}).click();
  await p.check('[name=isPrep]');await p.click('#form [type=submit]');await p.waitForSelector('#detail:not([hidden])');
  let [r]=await stored(p);assert.deepEqual(new Set(r.tagIds),new Set(['protein','legumes','prep']));assert.equal(r.resourceLevel,'low');assert.equal(r.favorite,true);assert.equal(r.comments[0].text,'Заметка');
  await p.click('#edit');await p.selectOption('#editor-resource','');await p.uncheck('[name=isPrep]');await p.click('#form [type=submit]');await p.waitForSelector('#detail:not([hidden])');
  await p.reload();await p.waitForFunction(()=>!document.getElementById('add-trigger').disabled);[r]=await stored(p);assert.equal(r.resourceLevel,null);assert.deepEqual(r.tagIds,['protein','legumes']);assert.equal(r.isPrep,false);
});
test('фильтры: И между группами, ИЛИ внутри, ресурс+категория+избранное+ингредиент', async t => {
  const p=await fresh(t); await seed(p,[recipe(1,'Первый',{tagIds:['protein','legumes'],resourceLevel:'low',category:'salads',favorite:true}),recipe(2,'Второй',{tagIds:['vegetables','fish'],resourceLevel:'low',category:'salads'}),recipe(3,'Третий',{tagIds:['protein'],resourceLevel:'high'}),recipe(4,'Старый')]);
  await p.evaluate(()=>{meraFilters.tags=new Set(['protein','vegetables','legumes']);renderMeraFilters();renderRecipeList();}); assert.deepEqual(await titles(p),['Первый']);
  await p.evaluate(()=>{meraFilters.tags=new Set(['protein','vegetables']);renderRecipeList();});assert.equal((await titles(p)).length,3);
  await p.evaluate(()=>{meraFilters.resource='low';meraFilters.favorites=true;activeCategory='salads';renderMeraFilters();renderRecipeList();});
  await p.fill('#ingredient-search','фасол');assert.deepEqual(await titles(p),['Первый']);
  await p.click('#reset-filters');assert.equal((await titles(p)).length,4);
  await p.evaluate(()=>{meraFilters.untagged=true;renderMeraFilters();renderRecipeList();});assert.deepEqual(await titles(p),['Старый']);
});
test('все быстрые подборки используют данные, без автоматической классификации',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Быстрый суп',{minutes:1}),recipe(2,'Долгое запекание',{minutes:180,resourceLevel:'low',tagIds:['mera','plate-complete','legumes','fish','wholegrains','dessert','quick','vegetables','protein','complex-carbs'],isPrep:true})]);
  await p.click('#mera-collections > summary');
  for(const label of ['Мера','Полноценная тарелка','Низкий ресурс','Быстрые блюда','Заготовки','Овощи','Белковые','Крупы','Бобовые','Рыба','Цельные злаки','Любимые десерты']){
    await p.click('#reset-filters');await p.locator('#mera-quick button').getByText(label,{exact:true}).click();assert.deepEqual(await titles(p),['Долгое запекание'],label);
  }
});
test('личные теги: нормализация, переименование, удаление связей, архив',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Один')]);
  const result=await p.evaluate(async()=>{
    const tag=await createMeraTag('  Семейный   обед ');let duplicate=false;
    try{await createMeraTag('семейный обед');}catch{duplicate=true;}
    await transact('readwrite',s=>{const r=s.get(1);r.onsuccess=()=>s.put({...r.result,tagIds:[tag.id,'protein']});return r;});
    await changeMeraTag(tag.id,{label:'На дачу'});await changeMeraTag(tag.id,{archived:true});await loadMeraMetadata();
    const archived=meraTags.find(t=>t.id===tag.id);await changeMeraTag(tag.id,{remove:true});await loadMeraMetadata();
    return {duplicate,archived,recipe:await transact('readonly',s=>s.get(1)),removed:!meraTags.some(t=>t.id===tag.id)};
  });
  assert.equal(result.duplicate,true);assert.equal(result.archived.label,'На дачу');assert.equal(result.archived.archived,true);assert.equal(result.removed,true);assert.deepEqual(result.recipe.tagIds,['protein']);
});
test('массовое изменение: отмена, подтверждение, сохранение прежних тегов и снятие',async t=>{
  const p=await fresh(t);await seed(p,[1,2,3,4].map(id=>recipe(id,'Блюдо '+id,{tagIds:['protein']})));
  await p.click('#select-recipes');for(const id of [1,2,3]) await p.getByLabel('Выбрать Блюдо '+id,{exact:true}).check();
  await p.selectOption('#bulk-tag','legumes');p.once('dialog',d=>d.dismiss());await p.click('#bulk-save');assert.ok((await stored(p)).every(r=>r.tagIds.length===1));
  p.once('dialog',d=>d.accept());await p.click('#bulk-save');await p.waitForSelector('#bulk-panel[hidden]',{state:'attached'});
  let rows=await stored(p);assert.deepEqual(rows.slice(0,3).map(r=>r.tagIds),Array(3).fill(['protein','legumes']));assert.deepEqual(rows[3].tagIds,['protein']);
  await p.click('#select-recipes');await p.getByLabel('Выбрать Блюдо 2',{exact:true}).check();await p.selectOption('#bulk-tag','protein');await p.selectOption('#bulk-action','remove');await p.selectOption('#bulk-resource','low');
  p.once('dialog',d=>d.accept());await p.click('#bulk-save');await p.waitForSelector('#bulk-panel[hidden]',{state:'attached'});rows=await stored(p);assert.deepEqual(rows[1].tagIds,['legumes']);assert.equal(rows[1].resourceLevel,'low');assert.equal(rows[0].resourceLevel,null);
});
test('рецепт из меню открывается и возвращается в то же меню; порции не меняют рецепт',async t=>{
  const p=await fresh(t);await seed(p,[recipe(12,'Блины',{ingredients:[{name:'Яйца',amount:'3',unit:'шт'},{name:'Мука',amount:'101',unit:'г'}]})]);
  await p.evaluate(async()=>{for(const id of [1,2]) await transact('readwrite',s=>s.put({id,name:'Меню '+id,entries:[{recipeId:12,servings:3}]}),'menus');activeMenuId=1;});
  await p.click('#open-menus');await p.locator('#legacy-menus > summary').click();await p.click('.menu-recipe-link');await p.waitForSelector('#detail:not([hidden])');await p.click('#back');assert.equal(await p.inputValue('#menu-choice'),'1');
  assert.match(await p.textContent('#shopping-list'),/Мука — 152 г/);assert.match(await p.textContent('#shopping-list'),/Яйца — 5 шт/);assert.equal((await stored(p))[0].ingredients[1].amount,'101');
});
test('только рецепты: теги и ресурс round-trip; нет меню; повторный импорт без дублей',async t=>{
  const p=await fresh(t);await seed(p,[recipe(42,'Обед',{tagIds:['mera','legumes'],resourceLevel:'low',comments:[],favorite:true})]);
  await p.evaluate(async()=>{const tag=await createMeraTag('Мой набор');await transact('readwrite',s=>{const r=s.get(42);r.onsuccess=()=>s.put({...r.result,tagIds:[...r.result.tagIds,tag.id]});return r;});});
  const data=await download(p,true);assert.equal(data.format,'recipekeeper-recipes-v1');assert.equal(data.menus,undefined);assert.equal(data.settings,undefined);assert.equal(data.tags.length,3);
  const q=await fresh(t);
  for(let i=0;i<2;i++){await upload(q,data);await q.click('#restore-backup');await q.waitForSelector('#collection:not([hidden])');}
  const rows=await stored(q);assert.equal(rows.length,1);assert.equal(rows[0].id,42);assert.equal(rows[0].resourceLevel,'low');assert.equal(rows[0].tagIds.length,3);assert.equal(await q.evaluate(()=>meraTags.filter(t=>t.origin==='user').length),1);
});
test('полная копия сохраняет меню, скрытые seed-теги и настройки',async t=>{
  const p=await fresh(t);await seed(p,[recipe(42,'Обед')]);await p.evaluate(async()=>{await changeMeraTag('fish',{archived:true});await transact('readwrite',s=>s.put({id:'mera',meraUrl:'https://example.com/mera/'}),'settings');await transact('readwrite',s=>s.put({id:7,name:'Неделя',entries:[{recipeId:42,servings:4}],purchased:['x']}),'menus');});
  const data=await download(p);const q=await fresh(t);await upload(q,data);await q.click('#restore-backup');await q.waitForSelector('#collection:not([hidden])');
  const state=await q.evaluate(()=>readAllForBackup());assert.equal(state.menus[0].id,7);assert.equal(state.menus[0].entries[0].recipeId,42);assert.equal(state.tags.find(t=>t.id==='fish').archived,true);assert.equal(state.settings[0].meraUrl,'https://example.com/mera/');
});
test('конфликт ID требует выбора; отмена сохраняет базу; замена сохраняет ссылку меню',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Первоначальный')]);const data={format:'recipekeeper-backup-v1',recipes:[recipe(1,'Изменённый',{tagIds:['protein'],resourceLevel:'high'})],menus:[{id:2,name:'Меню',entries:[{recipeId:1,servings:2}]}]};
  await upload(p,data);assert.equal(await p.isDisabled('#restore-backup'),true);await p.click('#restore-cancel');assert.equal((await stored(p))[0].title,'Первоначальный');
  await upload(p,data);await p.selectOption('#restore-conflicts select','replace');p.once('dialog',d=>d.accept());await p.click('#restore-backup');await p.waitForSelector('#collection:not([hidden])');assert.equal((await stored(p))[0].title,'Изменённый');
  assert.equal(await p.evaluate(async()=>(await transact('readonly',s=>s.getAll(),'menus'))[0].entries[0].recipeId),1);
});
test('сохранить оба: разные рецепты одного имени и повторный импорт',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Суп')]);const data={format:'recipekeeper-backup-v1',recipes:[recipe(1,'Суп',{instructions:'Запечь.'})],menus:[{name:'Копия',entries:[{recipeId:1,servings:2}]}]};
  await upload(p,data);await p.selectOption('#restore-conflicts select','copy');await p.click('#restore-backup');await p.waitForSelector('#collection:not([hidden])');assert.equal((await stored(p)).length,2);
  await upload(p,data);await p.click('#restore-backup');await p.waitForSelector('#collection:not([hidden])');assert.equal((await stored(p)).length,2);
  const state=await p.evaluate(()=>readAllForBackup());assert.equal(state.menus.length,1);assert.equal(state.menus[0].entries[0].recipeId,2);
});
test('повреждённые ссылки/фото/ресурс, отмена и устаревший план не меняют базу',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Сохранить')]);
  for(const extra of [{tagIds:['missing']},{resourceLevel:'invalid'},{photo:'data:image/jpeg;base64,YQ=='}]){
    await upload(p,{format:'recipekeeper-backup-v1',recipes:[recipe(2,'Плохой',extra)],menus:[]});assert.equal(await p.isDisabled('#restore-backup'),true);assert.match(await p.textContent('#restore-info'),/не загружена/);assert.equal((await stored(p)).length,1);
  }
  await upload(p,{format:'recipekeeper-backup-v1',recipes:[recipe(2,'Новый')],menus:[]});await p.evaluate(()=>transact('readwrite',s=>s.put({id:3,title:'Другая вкладка'})));await p.click('#restore-backup');await p.waitForFunction(()=>document.getElementById('status').textContent.includes('Книга изменилась'));assert.equal((await stored(p)).length,2);
});
test('безопасная ссылка: очистка, валидация, без параметров и без opener',async t=>{
  const p=await fresh(t);await p.click('#integration-settings > summary');await p.fill('#mera-url','https://example.com/mera/?health=private#secret');await p.click('#mera-settings [type=submit]');await p.waitForFunction(()=>document.getElementById('mera-open').getAttribute('href'));
  assert.equal(await p.getAttribute('#mera-open','href'),'https://example.com/mera/');assert.equal(await p.getAttribute('#mera-open','rel'),'noopener noreferrer');assert.equal(await p.getAttribute('#mera-open','referrerpolicy'),'no-referrer');
  assert.equal(await p.evaluate(()=>{try{safeMeraUrl('javascript:alert(1)');return false;}catch{return true;}}),true);
  await p.fill('#mera-url','');await p.click('#mera-settings [type=submit]');await p.waitForFunction(()=>document.getElementById('mera-open').hidden);assert.equal(await p.evaluate(()=>meraSettings.meraUrl),'');
});
test('офлайн: редактор тегов, ресурс, фильтры и повторный запуск; экран 390px без переполнения',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Салат')]);await p.evaluate(()=>navigator.serviceWorker.ready);await p.reload();await p.waitForFunction(()=>navigator.serviceWorker.controller && !document.getElementById('add-trigger').disabled);await p.context().setOffline(true);
  await p.click('.tile-open');await p.click('#edit');await p.locator('#form summary',{hasText:'Подборки и теги'}).click();await p.selectOption('#editor-resource','low');await p.locator('#editor-tags button',{hasText:'Мера',exact:true}).click();await p.click('#form [type=submit]');await p.waitForSelector('#detail:not([hidden])');await p.reload();await p.waitForFunction(()=>!document.getElementById('add-trigger').disabled);
  await p.click('#mera-collections > summary');await p.locator('#mera-quick button').getByText('Низкий ресурс',{exact:true}).click();assert.deepEqual(await titles(p),['Салат']);assert.equal((await stored(p))[0].tagIds[0],'mera');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
});
test('из подборки в план: выбранный рецепт добавляется без создания списка меню',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Первый'),recipe(2,'Выбранный',{resourceLevel:'low'})]);await p.evaluate(()=>{meraFilters.resource='low';renderMeraFilters();renderRecipeList();});
  await p.getByRole('button',{name:'Добавить в меню: Выбранный',exact:true}).click();
  const dialog=p.locator('dialog.planner-dialog');
  assert.equal(await dialog.getByRole('combobox',{name:'Рецепт',exact:true}).inputValue(),'2');
  await dialog.getByRole('button',{name:'Добавить в меню',exact:true}).click();
  await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
  assert.equal(await p.evaluate(async()=>(await transact('readonly',s=>s.get('meal-planner'),'settings')).days[0].meals.flatMap(m=>m.entries)[0].recipeId),2);
});
test('ошибка в конце транзакции восстановления откатывает новые рецепты',async t=>{
  const p=await fresh(t);await seed(p,[recipe(1,'Существующий')]);const result=await p.evaluate(async()=>{
    const data=validateBackup({format:'recipekeeper-backup-v1',recipes:[{id:2,title:'Новый',servings:2,instructions:'Готовить.',ingredients:[]}],menus:[]});
    const plan=await prepareRestore(data);const tag={id:'duplicate',label:'Проверка',group:'custom',origin:'user',sortOrder:1000};plan.tags.push(tag,tag);
    let aborted=false;try{await restoreBackupPlan(plan);}catch{aborted=true;}return {aborted,ids:(await transact('readonly',s=>s.getAll())).map(r=>r.id)};
  });assert.deepEqual(result,{aborted:true,ids:[1]});
});
