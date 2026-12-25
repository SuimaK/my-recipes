import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {serve} from './serve.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
let server,browser,base;
before(async()=>{server=await serve(0);base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});});
after(async()=>{await browser?.close();server?.close();});
async function page(){const context=await browser.newContext({viewport:{width:390,height:844}}),p=await context.newPage();await p.goto(base);await p.waitForFunction(()=>!!database);await p.click('#open-menus');await p.waitForSelector('.planner-day');return p;}
const snapshot=p=>p.evaluate(()=>transact('readonly',s=>s.get('meal-planner'),'settings'));
async function addText(p,name){await p.locator('.planner-meal-heading button').first().click();await p.getByLabel('Название блюда',{exact:true}).fill(name);await p.getByRole('button',{name:'Добавить в меню',exact:true}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});}
test('free entries, extra snack, 7/14 days, navigation, reload and responsive grid',async()=>{
 const p=await page();await addText(p,'Омлет');await addText(p,'Творог');assert.equal((await snapshot(p)).days[0].meals[0].entries.length,2);
 await p.getByRole('combobox',{name:'Период',exact:true}).selectOption('14');assert.equal(await p.locator('.planner-day').count(),14);
 await p.getByRole('button',{name:'+ Ещё перекус',exact:true}).first().click();assert.equal((await snapshot(p)).days[0].meals.filter(m=>m.type==='snack').length,2);
 await p.getByRole('button',{name:'→',exact:true}).click();assert.equal(await p.locator('.planner-entry').count(),0);
 await p.getByRole('button',{name:'←',exact:true}).click();assert.equal(await p.locator('.planner-entry').count(),2);
 await p.reload();await p.click('#open-menus');await p.waitForSelector('.planner-entry');assert.equal(await p.locator('.planner-entry').count(),2);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await p.setViewportSize({width:1600,height:1000});assert.equal(await p.locator('.planner-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),7);
 await p.context().close();
});
test('builder creates reusable component, template, independent duplicate and snapshot',async()=>{
 const p=await page();await p.locator('.planner-meal-heading button').first().click();await p.getByRole('button',{name:'Собрать из компонентов',exact:true}).click();
 await p.getByRole('button',{name:'Добавить компонент',exact:true}).click();const component=p.locator('dialog').last();await component.getByLabel('Название',{exact:true}).fill('Запечённое мясо');await component.getByRole('button',{name:'Сохранить компонент',exact:true}).click();
 await p.getByLabel('Сохранить как шаблон').check();await p.getByRole('button',{name:'Добавить в меню',exact:true}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
 let data=await snapshot(p);assert.equal(data.components.length,1);assert.equal(data.templates.length,1);assert.equal(data.days[0].meals[0].entries[0].components[0].name,'Запечённое мясо');
 await p.locator('.planner-entry summary').click();await p.getByRole('button',{name:'Дублировать',exact:true}).click();data=await snapshot(p);const entries=data.days[0].meals[0].entries;assert.notEqual(entries[0].id,entries[1].id);
 await p.locator('.planner-entry > button').first().click();await p.getByLabel('Название блюда',{exact:true}).fill('Мясо с овощами');await p.getByRole('button',{name:'Сохранить изменения'}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
 data=await snapshot(p);assert.equal(data.days[0].meals[0].entries[1].name,'Запечённое мясо');
 await p.context().close();
});
test('calendar dates, copy isolation, backup additive merge and recipe remapping',async()=>{
 const p=await page();await addText(p,'Обед в кафе');
 const result=await p.evaluate(async()=>{const P=PlannerModel,source=await transact('readonly',s=>s.get('meal-planner'),'settings');source.components.push({id:'meat',name:'Мясо',recipeId:2,uses:[]});source.days[0].meals[0].entries.push({id:'r1',type:'recipe',name:'Удалённый рецепт',recipeId:2});const merged=P.merge(P.empty(),source,new Map([[2,42]]));const twice=P.merge(merged,source,new Map([[2,42]]));return {date:P.shift('2026-12-31',1),monday:P.monday('2026-12-27'),merged,twice,copy:P.cloneEntry(source.days[0].meals[0].entries[0])};});
 assert.equal(result.date,'2027-01-01');assert.equal(result.monday,'2026-12-21');assert.equal(result.merged.components[0].recipeId,42);assert.deepEqual(result.twice,result.merged);assert.notEqual(result.copy.id,result.merged.days[0].meals[0].entries[0].id);
 // Full existing backup pipeline accepts planner settings, restores twice without duplication.
 await p.evaluate(async()=>{const data={format:'recipekeeper-backup-v1',schemaVersion:2,recipes:[],menus:[],settings:[await transact('readonly',s=>s.get('meal-planner'),'settings')]};validateBackup(data);await restoreBackup(data);await restoreBackup(data);});
 assert.equal((await snapshot(p)).days[0].meals[0].entries.length,1);await p.context().close();
});
test('old undated menus preserve original name, migrate to uncategorized only on chosen date',async()=>{
 const p=await page();await p.evaluate(async()=>{const recipeId=await transact('readwrite',s=>s.add({title:'Гречка',servings:2,ingredients:[],instructions:''}));await transact('readwrite',s=>s.add({name:'Старое меню',entries:[{recipeId,servings:2}]}),'menus');});
 await p.click('#open-menus');await p.locator('#legacy-menus > summary').click();await p.click('#schedule-legacy');await p.getByRole('button',{name:'Добавить к меню',exact:true}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
 const data=await snapshot(p);assert.equal(data.days[0].meals.find(m=>m.type==='uncategorized').entries[0].name,'Гречка');
 assert.equal(await p.evaluate(async()=>(await transact('readonly',s=>s.getAll(),'menus')).length),1);await p.context().close();
});
test('copy and move to same day create new IDs and preserve other meals',async()=>{
 const p=await page();await addText(p,'Салат');const source=(await snapshot(p)).days[0];
 await p.locator('.planner-entry summary').click();await p.getByRole('button',{name:'Перенести',exact:true}).click();
 await p.getByLabel('Дата',{exact:true}).fill(source.date);await p.getByRole('combobox',{name:'Приём пищи',exact:true}).selectOption('dinner');await p.getByRole('button',{name:'Добавить к меню',exact:true}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
 let result=(await snapshot(p)).days[0];assert.equal(result.meals[0].entries.length,0);assert.equal(result.meals.find(m=>m.type==='dinner').entries.length,1);assert.notEqual(result.meals.find(m=>m.type==='dinner').entries[0].id,source.meals[0].entries[0].id);
 await p.getByRole('button',{name:'Копировать день',exact:true}).first().click();await p.getByLabel('Дата',{exact:true}).fill(source.date);await p.getByRole('button',{name:'Добавить к меню',exact:true}).click();await p.waitForSelector('dialog.planner-dialog',{state:'detached'});
 result=(await snapshot(p)).days[0];assert.equal(result.meals.flatMap(m=>m.entries).length,2);await p.context().close();
});
test('planner optimistic save prevents overwriting another tab',async()=>{
 const p=await page();await addText(p,'Первый');
 await p.locator('.planner-meal-heading button').first().click();await p.getByLabel('Название блюда',{exact:true}).fill('Второй');
 await p.evaluate(()=>transact('readwrite',s=>{const r=s.get('meal-planner');r.onsuccess=()=>s.put({...r.result,history:['Из другой вкладки']});return r;},'settings'));
 await p.getByRole('button',{name:'Добавить в меню',exact:true}).click();await p.waitForFunction(()=>document.getElementById('status').textContent.includes('другой вкладке'));
 assert.equal((await snapshot(p)).days[0].meals[0].entries.length,1);assert.deepEqual((await snapshot(p)).history,['Из другой вкладки']);await p.context().close();
});
