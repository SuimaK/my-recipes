'use strict';
// Backward-compatible snapshots. Restore is planned before one atomic write.
const backupLimit = 250 * 1024 * 1024;
function backupPhoto(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob);
  });
}
function readAllForBackup() {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(['recipes', 'menus', 'tags', 'settings'], 'readonly');
    const requests = Object.fromEntries(['recipes', 'menus', 'tags', 'settings'].map(name => [name, tx.objectStore(name).getAll()]));
    tx.oncomplete = () => resolve(Object.fromEntries(Object.entries(requests).map(([name, request]) => [name, request.result])));
    tx.onabort = () => reject(tx.error);
  });
}
async function exportRecipeBackup(recipesOnly = false) {
  const button = byId(recipesOnly ? 'export-recipes' : 'export-backup'); button.disabled = true;
  try {
    const snapshot = await readAllForBackup();
    const used = new Set(snapshot.recipes.flatMap(recipeTagIds));
    const tags = recipesOnly ? snapshot.tags.filter(tag => used.has(tag.id)) : snapshot.tags;
    const parts = ['{"format":' + JSON.stringify(recipesOnly ? 'recipekeeper-recipes-v1' : 'recipekeeper-backup-v1') +
      ',"schemaVersion":2,"createdAt":' + JSON.stringify(new Date().toISOString()) + ',"recipes":['];
    let size = 0;
    for (const [index, source] of snapshot.recipes.entries()) {
      const {thumb, ...recipe} = source;
      recipe.tagIds = recipeTagIds(recipe); recipe.resourceLevel ??= null;
      recipe.photo = recipe.photo ? await backupPhoto(recipe.photo) : null;
      const part = new Blob([(index ? ',' : '') + JSON.stringify(recipe)]); size += part.size;
      if (size > backupLimit) throw Error('Копия больше 250 МБ. Уменьши крупные фото и повтори экспорт; данные не изменены.');
      parts.push(part);
    }
    parts.push('],"tags":' + JSON.stringify(tags) + (recipesOnly ? '' : ',"menus":' + JSON.stringify(snapshot.menus) + ',"settings":' + JSON.stringify(snapshot.settings)) + '}');
    const blob = new Blob(parts, {type: 'application/json'});
    if (blob.size > backupLimit) throw Error('Копия больше 250 МБ; уменьши крупные фото перед экспортом.');
    const url = URL.createObjectURL(blob); const link = element('a'); link.href = url;
    link.download = (recipesOnly ? 'recipes-only-' : 'recipes-backup-') + new Date().toISOString().slice(0, 10) + '.json';
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    message('Копия подготовлена. Сохрани файл в «Файлы» или iCloud Drive.');
  } catch (error) { message('Не удалось создать копию. ' + error.message); }
  finally { button.disabled = false; }
}
byId('export-backup').onclick = () => exportRecipeBackup();
byId('export-recipes').onclick = () => exportRecipeBackup(true);
const isText = value => typeof value === 'string';
function validateBackup(data) {
  const only = data?.format === 'recipekeeper-recipes-v1';
  if ((!only && data?.format !== 'recipekeeper-backup-v1') || !Array.isArray(data.recipes) || (!only && !Array.isArray(data.menus))) throw Error('Неверный формат копии');
  if (data.schemaVersion != null && ![1, 2].includes(data.schemaVersion)) throw Error('Эта версия копии пока не поддерживается');
  if (only && (data.menus != null || data.settings != null)) throw Error('Копия рецептов не должна содержать меню или настройки');
  data.menus ??= []; data.tags ??= []; data.settings ??= [];
  if (!Array.isArray(data.tags) || !Array.isArray(data.settings)) throw Error('Повреждены теги или настройки');
  const tagIds = new Set(); const labels = new Set();
  for (const tag of data.tags) {
    const seed = seedTags.find(t => t.id === tag?.id);
    if (!tag || !isText(tag.id) || !tag.id || tag.id.length > 200 || tagIds.has(tag.id) || !isText(tag.label) || !tag.label.trim() || tag.label.length > 80 || labels.has(tagNameKey(tag.label))
      || !Object.hasOwn(meraGroups, tag.group) || !['seed', 'user'].includes(tag.origin) || !Number.isFinite(tag.sortOrder)
      || (tag.archived != null && typeof tag.archived !== 'boolean')
      || (seed ? tag.origin !== 'seed' || seed.group !== tag.group || seed.label !== tag.label || seed.key !== tag.key : tag.origin !== 'user' || tag.group !== 'custom')) throw Error('Повреждён справочник тегов');
    tagIds.add(tag.id); labels.add(tagNameKey(tag.label));
  }
  for (const seed of seedTags) tagIds.add(seed.id);
  const ids = new Set();
  for (const recipe of data.recipes) {
    if (!Number.isInteger(recipe?.id) || recipe.id < 1 || ids.has(recipe.id) || !isText(recipe.title) || !recipe.title.trim()
      || !isText(recipe.instructions) || !Number.isInteger(recipe.servings) || recipe.servings < 1 || recipe.servings > 999
      || !Array.isArray(recipe.ingredients) || recipe.ingredients.some(item => !item || ['name','amount','unit'].some(key => !isText(item[key])))
      || (recipe.minutes != null && (!Number.isFinite(recipe.minutes) || recipe.minutes <= 0))
      || (recipe.isPrep != null && typeof recipe.isPrep !== 'boolean') || (recipe.favorite != null && typeof recipe.favorite !== 'boolean')) throw Error('Повреждён рецепт');
    ids.add(recipe.id);
    if (recipe.comments != null && (!Array.isArray(recipe.comments) || recipe.comments.some(c => !c || !isText(c.text) || !isText(c.id) || !Number.isFinite(Date.parse(c.createdAt))))) throw Error('Повреждены заметки');
    if (recipe.tagIds != null && (!Array.isArray(recipe.tagIds) || recipe.tagIds.some(id => !isText(id) || !tagIds.has(id)))) throw Error('В рецепте есть неизвестный тег');
    if (recipe.resourceLevel != null && !Object.hasOwn(resourceLabels, recipe.resourceLevel)) throw Error('Неизвестный уровень ресурса');
    recipe.tagIds = recipeTagIds(recipe); recipe.resourceLevel ??= null;
    recipe.isPrep = recipe.tagIds.includes('prep');
    if (recipe.importKey != null && !isText(recipe.importKey)) throw Error('Повреждён ключ импорта');
    delete recipe.thumb;
    if (recipe.photo != null) {
      if (!isText(recipe.photo) || !/^data:image\/(jpeg|png|webp|gif|heic|heif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(recipe.photo)) throw Error('Неверный формат фото');
      const [header, body] = recipe.photo.split(',');
      const bytes = Uint8Array.from(atob(body), character => character.charCodeAt(0));
      recipe.photo = new Blob([bytes], {type: header.slice(5, header.indexOf(';'))});
    }
  }
  for (const menu of data.menus) {
    if (!isText(menu?.name) || !Array.isArray(menu.entries) || menu.entries.some(e => (!ids.has(e?.recipeId) && !(isText(e?.name) && e.name.trim())) || !Number.isInteger(e.servings) || e.servings < 1 || e.servings > 999)
      || (menu.purchased != null && (!Array.isArray(menu.purchased) || menu.purchased.some(item => !isText(item))))) throw Error('Повреждено меню или отсутствует связанный рецепт');
  }
  for (const settings of data.settings) {
    if (settings?.id === 'meal-planner') { PlannerModel.validate(settings); continue; }
    if (settings?.id !== 'mera' || !isText(settings.meraUrl)) throw Error('Повреждены настройки');
    settings.meraUrl = safeMeraUrl(settings.meraUrl);
  }
  return data;
}
function recipeFingerprint(recipe) {
  return JSON.stringify([normalizeRecipeTitle(recipe.title), String(recipe.instructions || '').trim(),
    (recipe.ingredients || []).map(item => [item.name, item.amount, item.unit].map(value => String(value || '').trim()))]);
}
function menuFingerprint(menu) { return JSON.stringify([normalizeRecipeTitle(menu.name), (menu.entries || []).map(e => [e.recipeId, e.servings])]); }
function sortedValue(value) {
  if (Array.isArray(value)) return value.map(sortedValue);
  if (value instanceof Blob) return {blobSize: value.size, blobType: value.type};
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => [k, sortedValue(value[k])]));
  return value;
}
function snapshotKey(value) { return JSON.stringify(sortedValue(value)); }
async function comparableRecipe(recipe) {
  const {id, thumb, ...rest} = recipe;
  const normalized = {...rest, tagIds: recipeTagIds(recipe).sort(), resourceLevel: recipe.resourceLevel || null,
    favorite: Boolean(recipe.favorite), isPrep: recipeTagIds(recipe).includes('prep'), comments: recipe.comments || [],
    minutes: recipe.minutes ?? null, difficulty: recipe.difficulty || '', photo: recipe.photo ? await backupPhoto(recipe.photo) : null};
  return snapshotKey(normalized);
}
async function prepareRestore(data) {
  const snapshot = await readAllForBackup();
  const tags = [...snapshot.tags]; const tagMap = new Map();
  for (const tag of data.tags) {
    const known = tags.find(t => t.origin === 'seed' && t.id === tag.id) || tags.find(t => tagNameKey(t.label) === tagNameKey(tag.label));
    if (known) { tagMap.set(tag.id, known.id); continue; }
    const id = tags.some(t => t.id === tag.id) ? 'user-' + crypto.randomUUID() : tag.id;
    tags.push({...tag, id}); tagMap.set(tag.id, id);
  }
  const comparable = new Map();
  for (const r of snapshot.recipes) comparable.set(r.id, await comparableRecipe(r));
  const knownIds = new Map(snapshot.recipes.map(r => [r.id, r]));
  const byContent = new Map(snapshot.recipes.map(r => [recipeFingerprint(r), r]));
  const withinFile = new Map(); const entries = [];
  for (const source of data.recipes) {
    const recipe = {...source, tagIds: recipeTagIds(source).map(id => tagMap.get(id) || id)};
    const fingerprint = recipeFingerprint(recipe); const comparison = await comparableRecipe(recipe);
    // Re-importing an explicitly kept copy must not create another copy.
    const exact = snapshot.recipes.find(r => comparable.get(r.id) === comparison);
    const existing = exact || knownIds.get(recipe.id) || byContent.get(fingerprint);
    if (existing) {
      const same = comparable.get(existing.id) === comparison;
      entries.push({recipe, existing, kind: same ? 'existing' : 'conflict', choice: same ? 'keep' : ''});
    } else if (withinFile.has(comparison)) {
      entries.push({recipe, alias: withinFile.get(comparison), kind: 'alias'});
    } else { entries.push({recipe, kind: 'new'}); withinFile.set(comparison, recipe.id); }
  }
  return {snapshot, tags, entries, data};
}
function restoreBackupPlan(plan) {
  if (plan.entries.some(e => e.kind === 'conflict' && !['keep','replace','copy'].includes(e.choice))) return Promise.reject(Error('Выбери вариант для каждого конфликта.'));
  return new Promise((resolve, reject) => {
    const tx = database.transaction(['recipes','menus','tags','settings'], 'readwrite');
    const requests = Object.fromEntries(['recipes','menus','tags','settings'].map(name => [name, tx.objectStore(name).getAll()]));
    let error; const result = {added:0, skipped:0, replaced:0, menusAdded:0, menusSkipped:0};
    requests.settings.onsuccess = () => {
      const live = Object.fromEntries(Object.entries(requests).map(([name,r]) => [name,r.result]));
      if (snapshotKey(live) !== snapshotKey(plan.snapshot)) { error = Error('Книга изменилась в другой вкладке. Выбери файл заново.'); tx.abort(); return; }
      const recipes = tx.objectStore('recipes'), menus = tx.objectStore('menus');
      const mapping = new Map(); const used = new Set(live.recipes.map(r => r.id));
      // Reserve all original IDs first, so a conflicting copy cannot steal an incoming ID.
      let nextId = [...used, ...plan.entries.map(e => e.recipe.id)].reduce((max, id) => Math.max(max, id), 0) + 1;
      for (const entry of plan.entries) {
        if (entry.kind === 'alias') continue;
        if (entry.kind === 'existing' || entry.choice === 'keep') { mapping.set(entry.recipe.id, entry.existing.id); result.skipped++; continue; }
        if (entry.choice === 'replace') { recipes.put({...entry.recipe, id: entry.existing.id}); mapping.set(entry.recipe.id, entry.existing.id); result.replaced++; continue; }
        const id = used.has(entry.recipe.id) ? nextId++ : entry.recipe.id;
        used.add(id); recipes.add({...entry.recipe, id}); mapping.set(entry.recipe.id, id); result.added++;
      }
      for (const entry of plan.entries.filter(e => e.kind === 'alias')) { mapping.set(entry.recipe.id, mapping.get(entry.alias)); result.skipped++; }
      const knownMenus = new Set(live.menus.map(menuFingerprint));
      const menuIds = new Set(live.menus.map(m => m.id));
      for (const {id,...source} of plan.data.menus) {
        const menu = {...source, entries: source.entries.map(e => ({...e, recipeId:mapping.get(e.recipeId) ?? null}))};
        const key = menuFingerprint(menu);
        if (knownMenus.has(key)) { result.menusSkipped++; continue; }
        knownMenus.add(key);
        if (Number.isInteger(id) && !menuIds.has(id)) { menu.id = id; menuIds.add(id); }
        menus.add(menu); result.menusAdded++;
      }
      const storedTags = new Set(live.tags.map(t => t.id));
      for (const tag of plan.tags) if (!storedTags.has(tag.id)) tx.objectStore('tags').add(tag);
      const pristineTags = live.tags.length === seedTags.length && live.tags.every(tag => snapshotKey(tag) === snapshotKey(seedTags.find(seed => seed.id === tag.id)));
      if (!live.recipes.length && !live.settings.length && pristineTags) {
        for (const tag of plan.data.tags.filter(t => t.origin === 'seed')) tx.objectStore('tags').put(tag);
      }
      // Preserve current settings; restore into a fresh DB only.
      for (const setting of plan.data.settings) {
        if (setting.id === 'meal-planner') {
          tx.objectStore('settings').put(PlannerModel.merge(live.settings.find(s => s.id === setting.id), setting, mapping));
        } else if (!live.settings.some(s => s.id === setting.id)) tx.objectStore('settings').put(setting);
      }
    };
    tx.oncomplete = () => resolve(result); tx.onabort = () => reject(error || tx.error || Error('Восстановление отменено.'));
  });
}
async function restoreBackup(data) { return restoreBackupPlan(await prepareRestore(data)); }
let restoreData, restorePlan, restoreGeneration = 0;
let restorePhotoURLs = [];
function cancelRestore() {
  for (const url of restorePhotoURLs) URL.revokeObjectURL(url);
  restorePhotoURLs = [];
  restoreGeneration++; restoreData = restorePlan = null;
  byId('restore-file').value = ''; byId('restore-info').textContent = '';
  byId('restore-conflicts').replaceChildren(); byId('restore-backup').disabled = true;
}
function renderRestorePlan() {
  const entries = restorePlan.entries;
  byId('restore-info').textContent = `Новых: ${entries.filter(e => e.kind === 'new').length}. Уже есть: ${entries.filter(e => ['existing','alias'].includes(e.kind)).length}. Конфликтов: ${entries.filter(e => e.kind === 'conflict').length}. Меню в файле: ${restoreData.menus.length}.`;
  const box = byId('restore-conflicts'); box.replaceChildren();
  for (const entry of entries.filter(e => e.kind === 'conflict')) {
    const row = element('div'); row.className = 'restore-conflict';
    row.append(element('strong', 'В копии: ' + entry.recipe.title + ' · в книге: ' + entry.existing.title));
    const details = element('details'); details.append(element('summary', 'Сравнить содержимое'));
    for (const [label, recipe] of [['В книге',entry.existing], ['В копии',entry.recipe]]) {
      const section = element('section');
      section.append(element('h4', label + ': ' + recipe.title));
      section.append(element('p', [categoryLabels[inferCategory(recipe)], recipe.minutes ? recipe.minutes + ' мин' : '',
        recipe.servings + ' порц.', recipe.favorite ? 'Избранное' : '', recipe.isPrep ? 'Заготовка' : '',
        difficultyLabels[recipe.difficulty] || ''].filter(Boolean).join(' · ')));
      section.append(element('p', 'Ресурс: ' + (resourceLabels[recipe.resourceLevel] || 'не задан')));
      const dictionary = label === 'В книге' ? meraTags : restorePlan.tags;
      section.append(element('p', 'Теги: ' + (recipeTagIds(recipe).map(id => dictionary.find(t => t.id === id)?.label || id).join(', ') || 'не заданы')));
      const text = element('p', recipe.ingredients.map(item => ingredientText(item, recipe.servings, recipe.servings)).join('\n') +
        '\n\n' + recipe.instructions + '\n\nЗаметки: ' + ((recipe.comments || []).map(c => c.text).join('\n') || 'нет'));
      text.className = 'steps'; section.append(text);
      if (recipe.photo) {
        const photo = element('img'); const url = URL.createObjectURL(recipe.photo); restorePhotoURLs.push(url);
        photo.src = url; photo.alt = label + ': фото рецепта'; photo.className = 'restore-photo'; section.append(photo);
      }
      details.append(section);
    }
    const label = element('label','Что сохранить'); const select = element('select');
    select.append(option('', 'Выбери действие'), option('keep','Оставить рецепт в книге'), option('replace','Заменить данными из копии'), option('copy','Сохранить оба рецепта'));
    select.onchange = () => { entry.choice = select.value; byId('restore-backup').disabled = entries.some(e => e.kind === 'conflict' && !e.choice); };
    label.append(select); row.append(details,label); box.append(row);
  }
  byId('restore-backup').disabled = entries.some(e => e.kind === 'conflict');
}
async function loadBackupFile(file, data) {
  cancelRestore(); const generation = restoreGeneration;
  try {
    if (file.size > backupLimit) throw Error('Копия больше 250 МБ');
    const parsed = validateBackup(data ?? JSON.parse(await file.text()));
    // Decode before any write, catching corrupt photo payloads in otherwise valid JSON.
    for (const recipe of parsed.recipes) if (recipe.photo) {
      const url = URL.createObjectURL(recipe.photo);
      try { const image = new Image(); image.src = url; await image.decode(); }
      catch { throw Error('Фото рецепта «' + recipe.title + '» не читается.'); }
      finally { URL.revokeObjectURL(url); }
    }
    const plan = await prepareRestore(parsed);
    if (generation !== restoreGeneration) return;
    restoreData = parsed; restorePlan = plan; renderRestorePlan();
  } catch (error) {
    if (generation !== restoreGeneration) return;
    byId('restore-info').textContent = 'Копия не загружена: ' + (error instanceof SyntaxError ? 'файл повреждён' : error.message);
  }
}
byId('restore-file').onchange = e => { const file = e.target.files[0]; if (file) return loadBackupFile(file); cancelRestore(); };
byId('restore-cancel').onclick = cancelRestore;
byId('restore-backup').onclick = async () => {
  if (!restorePlan) return;
  if (restorePlan.entries.some(e => e.choice === 'replace') && !confirm('Заменить выбранные рецепты данными из копии? Перед заменой можно отменить и скачать текущую базу.')) return;
  byId('restore-backup').disabled = true;
  try {
    const result = await restoreBackupPlan(restorePlan); cancelRestore(); await loadMeraMetadata(); await returnToList();
    message('Копия восстановлена. Добавлено рецептов: ' + result.added + ', уже были в книге: ' + result.skipped +
      (result.replaced ? ', заменено: ' + result.replaced : '') + '. Добавлено меню: ' + result.menusAdded + '. Меню уже были в книге: ' + result.menusSkipped + '.');
  } catch (error) { message('Восстановление отменено. Частичные данные не сохранены. ' + error.message); }
};
