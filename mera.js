'use strict';
// Additive metadata: recipes and menu IDs remain in their original stores.
const meraGroups = {composition: 'Состав', variety: 'Разнообразие', purpose: 'Назначение', program: 'Программа', custom: 'Мои теги'};
const resourceLabels = {low: 'Низкий ресурс — минимум усилий', medium: 'Средний ресурс — привычное приготовление', high: 'Высокий ресурс — больше времени/интереса'};
const seedTags = [
  ['plate-complete', 'Полноценная тарелка', 'composition'], ['protein', 'Источник белка', 'composition'],
  ['vegetables', 'Овощи', 'composition'], ['complex-carbs', 'Сложные углеводы', 'composition'], ['fats', 'Источник жиров', 'composition'],
  ['legumes', 'Бобовые', 'variety'], ['fish', 'Рыба', 'variety'], ['wholegrains', 'Цельнозерновые', 'variety'],
  ['fruit-berries', 'Фрукты и ягоды', 'variety'], ['nuts-seeds', 'Орехи и семена', 'variety'], ['greens', 'Зелень', 'variety'],
  ['quick', 'Быстро', 'purpose'], ['prep', 'Заготовка', 'purpose'], ['no-cook', 'Без готовки', 'purpose'],
  ['freezer', 'Подходит для заморозки', 'purpose'], ['dessert', 'Любимый десерт', 'purpose'], ['mera', 'Мера', 'program']
].map(([id, label, group], sortOrder) => ({id, key: id, label, group, origin: 'seed', sortOrder, updatedAt: '2026-12-09T00:00:00Z'}));
let meraTags = [];
let meraSettings = {};
let tagDraft = new Set();
const meraFilters = {tags: new Set(), resource: '', minutes: '', favorites: false, untagged: false};
let selectingRecipes = false;
const selectedRecipes = new Set();
const tagNameKey = value => String(value).normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru');
// prep is a view of the existing isPrep flag, never a competing classification.
function recipeTagIds(recipe) {
  const ids = new Set(recipe.tagIds || []);
  if (recipe.isPrep) ids.add('prep');
  return [...ids];
}
function classifyRecipe(recipe, ids, resource) {
  return {...recipe, tagIds: [...new Set(ids)], isPrep: ids.includes('prep'), resourceLevel: resource || null};
}
function matchesMera(recipe) {
  const ids = recipeTagIds(recipe);
  if (meraFilters.resource && recipe.resourceLevel !== meraFilters.resource) return false;
  if (meraFilters.minutes && (!recipe.minutes || recipe.minutes > Number(meraFilters.minutes))) return false;
  if (meraFilters.favorites && !recipe.favorite) return false;
  if (meraFilters.untagged && (recipe.tagIds || []).length) return false;
  // OR inside a group; AND between groups.
  const groups = new Map();
  for (const id of meraFilters.tags) {
    const group = meraTags.find(tag => tag.id === id)?.group || 'custom';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(id);
  }
  return [...groups.values()].every(group => group.some(id => ids.includes(id)));
}
function safeMeraUrl(value) {
  if (!value.trim()) return '';
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Укажи адрес http/https без логина и пароля.');
  if (location.protocol === 'https:' && url.protocol !== 'https:') throw Error('Для опубликованного приложения нужен адрес HTTPS.');
  // This integration intentionally carries no data or filter parameters.
  url.search = ''; url.hash = '';
  return url.href;
}
async function loadMeraMetadata() {
  meraTags = await transact('readonly', s => s.getAll(), 'tags');
  meraTags.sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'ru'));
  meraSettings = (await transact('readonly', s => s.get('mera'), 'settings')) || {id: 'mera', meraUrl: ''};
  renderMeraFilters();
  renderMeraSettings();
}
function chip(label, checked, action) {
  const button = element('button', label);
  button.type = 'button'; button.className = 'mera-chip';
  button.setAttribute('aria-pressed', String(checked)); button.onclick = action;
  return button;
}
function tagChoices(container, selected, change, query = '') {
  container.replaceChildren();
  for (const [group, label] of Object.entries(meraGroups)) {
    const tags = meraTags.filter(t => t.group === group && (!t.archived || selected.has(t.id)) && tagNameKey(t.label).includes(tagNameKey(query)));
    if (!tags.length) continue;
    const section = element('fieldset'); section.append(element('legend', label));
    const chips = element('div'); chips.className = 'mera-chips';
    for (const tag of tags) chips.append(chip(tag.label + (tag.archived ? ' (скрыт)' : ''), selected.has(tag.id), () => {
      if (selected.has(tag.id)) selected.delete(tag.id); else selected.add(tag.id);
      change();
    }));
    section.append(chips); container.append(section);
  }
}
function resetMeraFilters() {
  meraFilters.tags.clear(); meraFilters.resource = ''; meraFilters.minutes = '';
  meraFilters.favorites = false; meraFilters.untagged = false;
  activeCategory = 'all'; titleSearch.value = ''; ingredientSearch.value = '';
  renderCategoryFilters(); renderMeraFilters(); renderRecipeList();
}
function renderMeraFilters() {
  const quick = byId('mera-quick');
  quick.replaceChildren();
  for (const [id, label] of [['mera', 'Мера'], ['plate-complete', 'Полноценная тарелка'], ['low', 'Низкий ресурс'],
    ['quick', 'Быстрые блюда'], ['prep', 'Заготовки'], ['vegetables', 'Овощи'], ['protein', 'Белковые'],
    ['complex-carbs', 'Крупы'], ['legumes', 'Бобовые'], ['fish', 'Рыба'], ['wholegrains', 'Цельные злаки'],
    ['dessert', 'Любимые десерты'], ['untagged', 'Без новых тегов']]) {
    const selected = id === 'low' ? meraFilters.resource === 'low' : id === 'untagged' ? meraFilters.untagged : meraFilters.tags.has(id);
    quick.append(chip(label, selected, () => {
      if (id === 'low') meraFilters.resource = selected ? '' : 'low';
      else if (id === 'untagged') meraFilters.untagged = !selected;
      else if (selected) meraFilters.tags.delete(id); else meraFilters.tags.add(id);
      renderMeraFilters(); renderRecipeList();
    }));
  }
  tagChoices(byId('mera-filter-tags'), meraFilters.tags, () => { renderMeraFilters(); renderRecipeList(); });
  byId('filter-resource').value = meraFilters.resource;
  byId('filter-minutes').value = meraFilters.minutes;
  byId('filter-favorite').checked = meraFilters.favorites;
  const labels = [...meraFilters.tags].map(id => meraTags.find(t => t.id === id)?.label || id);
  if (meraFilters.resource) labels.push(resourceLabels[meraFilters.resource]);
  if (meraFilters.minutes) labels.push('До ' + meraFilters.minutes + ' мин');
  if (meraFilters.favorites) labels.push('Избранное');
  if (meraFilters.untagged) labels.push('Без новых тегов');
  byId('mera-active').textContent = labels.length ? 'Подборка: ' + labels.join(' · ') : '';
}
function renderEditorTags() {
  tagChoices(byId('editor-tags'), tagDraft, () => {
    fields.isPrep.checked = tagDraft.has('prep'); renderEditorTags();
  }, byId('tag-search').value);
}
function editMeraRecipe(recipe) {
  tagDraft = new Set(recipe ? recipeTagIds(recipe) : []);
  fields.resourceLevel.value = recipe?.resourceLevel || '';
  byId('tag-search').value = ''; byId('new-tag-label').value = '';
  renderEditorTags();
}
function recipeMeraBadges(recipe, interactive = false) {
  const row = element('div'); row.className = 'mera-chips';
  const tags = recipeTagIds(recipe).map(id => meraTags.find(t => t.id === id)).filter(Boolean);
  for (const tag of interactive ? tags : tags.slice(0, 2)) {
    const node = interactive ? chip(tag.label, false, async () => {
      resetMeraFilters(); meraFilters.tags.add(tag.id); renderMeraFilters(); await returnToList();
    }) : element('small', tag.label);
    row.append(node);
  }
  if (resourceLabels[recipe.resourceLevel]) {
    const label = resourceLabels[recipe.resourceLevel].split(' — ')[0];
    row.append(interactive ? chip(label, false, async () => {
      resetMeraFilters(); meraFilters.resource = recipe.resourceLevel; renderMeraFilters(); await returnToList();
    }) : element('small', label));
  }
  return row;
}
async function createMeraTag(label) {
  label = label.trim().replace(/\s+/gu, ' ');
  if (!label || label.length > 80) throw Error('Название тега должно содержать от 1 до 80 символов.');
  const tag = {id: 'user-' + crypto.randomUUID(), label, group: 'custom', origin: 'user', sortOrder: 1000, updatedAt: new Date().toISOString()};
  await transact('readwrite', s => {
    const request = s.getAll();
    request.onsuccess = () => {
      if (request.result.some(t => tagNameKey(t.label) === tagNameKey(label))) { request.transaction.abort(); return; }
      s.add(tag);
    }; return request;
  }, 'tags').catch(() => { throw Error('Тег с таким названием уже есть или не удалось сохранить.'); });
  await loadMeraMetadata(); return tag;
}
function renderTagManager() {
  const list = byId('tag-manager-list'); list.replaceChildren();
  for (const tag of meraTags) {
    const count = collectionRecipes.filter(r => recipeTagIds(r).includes(tag.id)).length;
    const row = element('div'); row.className = 'tag-manager-row';
    row.append(element('span', tag.label + ' · рецептов: ' + count));
    const update = async (action, label) => {
      if (!confirm(label + ' «' + tag.label + '»? Связанных рецептов: ' + count + '.')) return;
      try {
        await changeMeraTag(tag.id, action);
        await loadMeraMetadata(); await listRecipes(); renderTagManager();
      } catch (error) { message(error.message || 'Не удалось изменить тег.'); }
    };
    if (tag.origin === 'user') {
      const rename = element('button', 'Переименовать'); rename.type = 'button'; rename.className = 'quiet';
      rename.onclick = async () => {
        const label = prompt('Новое название тега', tag.label);
        if (label === null) return;
        await update({label}, 'Переименовать');
      };
      const remove = element('button', 'Удалить'); remove.type = 'button'; remove.className = 'quiet';
      remove.onclick = () => update({remove: true}, 'Удалить тег из справочника и рецептов');
      row.append(rename, remove);
    }
    const archive = element('button', tag.archived ? 'Показать' : 'Скрыть'); archive.type = 'button'; archive.className = 'quiet';
    archive.onclick = () => update({archived: !tag.archived}, tag.archived ? 'Показать' : 'Скрыть из выбора, сохранив связи');
    row.append(archive); list.append(row);
  }
}
function changeMeraTag(id, action) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(['tags', 'recipes'], 'readwrite');
    const store = tx.objectStore('tags'); const all = store.getAll(); let error;
    all.onsuccess = () => {
      const tag = all.result.find(t => t.id === id);
      if (!tag) { tx.abort(); return; }
      if (action.remove && tag.origin === 'user') {
        store.delete(id);
        const cursor = tx.objectStore('recipes').openCursor();
        cursor.onsuccess = () => { const c = cursor.result; if (!c) return;
          if ((c.value.tagIds || []).includes(id)) c.update({...c.value, tagIds: c.value.tagIds.filter(t => t !== id)});
          c.continue();
        };
      } else {
        if (action.label != null) {
          action.label = action.label.trim().replace(/\s+/gu, ' ');
          if (!action.label || action.label.length > 80 || all.result.some(t => t.id !== id && tagNameKey(t.label) === tagNameKey(action.label))) {
            error = Error('Пустое, слишком длинное или повторяющееся название тега.'); tx.abort(); return;
          }
        }
        store.put({...tag, ...action, updatedAt: new Date().toISOString()});
      }
    };
    tx.oncomplete = () => { if (action.remove) meraFilters.tags.delete(id); resolve(); };
    tx.onabort = () => reject(error || tx.error || Error('Изменение отменено.'));
  });
}
function recipeSelectionControl(recipe) {
  const label = element('label', 'Выбрать'); label.className = 'recipe-select'; label.hidden = !selectingRecipes;
  const input = element('input'); input.type = 'checkbox'; input.checked = selectedRecipes.has(recipe.id);
  input.setAttribute('aria-label', 'Выбрать ' + recipe.title);
  input.onchange = () => { if (input.checked) selectedRecipes.add(recipe.id); else selectedRecipes.delete(recipe.id); updateBulkCount(); };
  label.prepend(input); return label;
}
function updateBulkCount() { byId('bulk-count').textContent = 'Выбрано: ' + selectedRecipes.size; }
function setSelecting(value) {
  selectingRecipes = value; selectedRecipes.clear();
  byId('bulk-panel').hidden = !value; byId('select-recipes').setAttribute('aria-pressed', String(value));
  byId('bulk-resource').value = 'keep'; byId('bulk-action').value = 'add';
  byId('bulk-tag').replaceChildren(option('', 'Не менять теги'), ...meraTags.filter(t => !t.archived).map(t => option(t.id, t.label)));
  buildRecipeTiles(); updateBulkCount();
}
async function applyBulkClassification() {
  if (!selectedRecipes.size) { message('Сначала выбери рецепты.'); return; }
  const id = byId('bulk-tag').value, resource = byId('bulk-resource').value, action = byId('bulk-action').value;
  if (!id && resource === 'keep') { message('Выбери тег или уровень ресурса.'); return; }
  if (!confirm('Изменить выбранные рецепты (' + selectedRecipes.size + ')? ' +
    (id ? (action === 'add' ? 'Добавить' : 'Снять') + ' тег «' + meraTags.find(t => t.id === id)?.label + '». ' : '') +
    (resource !== 'keep' ? 'Ресурс: ' + (resourceLabels[resource] || 'не задан') + '.' : ''))) return;
  byId('bulk-save').disabled = true;
  try {
    await new Promise((resolve, reject) => {
      const tx = database.transaction(['recipes', 'tags'], 'readwrite');
      const store = tx.objectStore('recipes');
      const tagRequest = tx.objectStore('tags').getAll();
      tagRequest.onsuccess = () => {
        if (id && !tagRequest.result.some(t => t.id === id)) { tx.abort(); return; }
        for (const recipeId of selectedRecipes) {
          const request = store.get(recipeId);
          request.onsuccess = () => {
            const recipe = request.result; if (!recipe) return;
            const ids = new Set(recipeTagIds(recipe));
            if (id) { if (action === 'add') ids.add(id); else ids.delete(id); }
            store.put(classifyRecipe(recipe, [...ids], resource === 'keep' ? recipe.resourceLevel : resource));
          };
        }
      };
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
    setSelecting(false); await listRecipes(); message('Теги и ресурс сохранены.');
  } catch { message('Не удалось сохранить изменения. Рецепты не изменены.'); }
  finally { byId('bulk-save').disabled = false; }
}
function renderMeraSettings() {
  byId('mera-url').value = meraSettings.meraUrl || '';
  const link = byId('mera-open'); link.hidden = !meraSettings.meraUrl;
  if (meraSettings.meraUrl) link.href = safeMeraUrl(meraSettings.meraUrl); else link.removeAttribute('href');
}
function initMeraUI() {
  for (const id of ['filter-resource', 'editor-resource', 'bulk-resource']) {
    for (const [value, label] of Object.entries(resourceLabels)) byId(id).append(option(value, label));
  }
  byId('filter-resource').onchange = e => { meraFilters.resource = e.target.value; renderMeraFilters(); renderRecipeList(); };
  byId('filter-minutes').oninput = e => { meraFilters.minutes = e.target.validity.valid ? e.target.value : ''; renderMeraFilters(); renderRecipeList(); };
  byId('filter-favorite').onchange = e => { meraFilters.favorites = e.target.checked; renderMeraFilters(); renderRecipeList(); };
  byId('reset-filters').onclick = resetMeraFilters;
  byId('tag-search').oninput = renderEditorTags;
  fields.isPrep.onchange = () => { if (fields.isPrep.checked) tagDraft.add('prep'); else tagDraft.delete('prep'); renderEditorTags(); };
  byId('create-tag').onclick = async () => {
    try { const tag = await createMeraTag(byId('new-tag-label').value); tagDraft.add(tag.id); byId('new-tag-label').value = ''; renderEditorTags(); }
    catch (error) { message(error.message); }
  };
  byId('tag-manager').ontoggle = () => { if (byId('tag-manager').open) renderTagManager(); };
  byId('select-recipes').onclick = () => setSelecting(!selectingRecipes);
  byId('bulk-cancel').onclick = () => setSelecting(false);
  byId('bulk-save').onclick = applyBulkClassification;
  byId('mera-suggest').onclick = () => { byId('mera-url').value = 'https://suimak.github.io/-mera-web/'; };
  byId('mera-settings').onsubmit = async event => {
    event.preventDefault();
    try {
      const settings = {id: 'mera', meraUrl: safeMeraUrl(byId('mera-url').value)};
      await transact('readwrite', s => s.put(settings), 'settings'); meraSettings = settings; renderMeraSettings();
      message('Ссылка сохранена. Параметры и фрагмент адреса удалены; данные не передаются.');
    } catch (error) { message('Ссылка не сохранена: ' + error.message); }
  };
}
