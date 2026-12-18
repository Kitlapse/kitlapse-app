import { getAll, get, put, remove, newId } from '../db.js';
import { esc, resizeImage, photoUrl, photoToStore } from '../util.js';

export const TOOL_STATUS = [
  { id: 'got',      label: 'Got' },
  { id: 'wishlist', label: 'Wishlist' },
];
const statusLabel = id => (TOOL_STATUS.find(s => s.id === id) || TOOL_STATUS[0]).label;

// Always offered in the dropdowns; any others you've typed via "Other…" are added.
const CATEGORIES = ['Cutting', 'Sanding & files', 'Glue & filler', 'Airbrush & painting',
  'Clamps & holding', 'Measuring', 'Weathering', 'Magnifier & lighting', 'Other'];
const BRANDS = ['GodHand', 'Harder & Steenbeck', 'Iwata', 'Mr Hobby', 'Tamiya', 'Trumpeter'];
const OTHER = '__other';

const byName = (a, b) => (a || '').localeCompare(b || '', 'en-GB', { sensitivity: 'base' });
const money = n => '£' + Number(n).toFixed(2);
const hasPrice = v => v !== '' && v != null && !isNaN(Number(v));

// Dates are stored as 'YYYY-MM-DD' text (what the iPhone date picker gives).
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const FILTERS = [
  { id: 'all',      label: 'All',      test: () => true },
  { id: 'got',      label: 'Got',      test: t => t.status !== 'wishlist' },
  { id: 'wishlist', label: 'Wishlist', test: t => t.status === 'wishlist' },
];

// Remember the search and filter while moving between pages.
const listState = { q: '', filter: 'all' };

// ---------- List ----------

export async function renderList(view) {
  const tools = await getAll('tools');

  const counts = {};
  for (const f of FILTERS) counts[f.id] = tools.filter(f.test).length;

  view.innerHTML = `
    <div class="search">
      <input type="search" id="tool-search" placeholder="Search name, brand, category" value="${esc(listState.q)}" autocomplete="off">
    </div>
    <div class="chips" role="tablist">
      ${FILTERS.map(f => `
        <button class="chip ${listState.filter === f.id ? 'on' : ''}" data-filter="${f.id}">
          ${esc(f.label)} <span>${counts[f.id]}</span>
        </button>`).join('')}
    </div>
    <div id="tool-list"></div>
    <a class="fab" href="#/tools/new" aria-label="Add tool">+</a>`;

  const listEl = view.querySelector('#tool-list');

  const draw = () => {
    const q = listState.q.trim().toLowerCase();
    const filter = FILTERS.find(f => f.id === listState.filter) || FILTERS[0];
    const shown = tools.filter(t => filter.test(t) &&
      (!q || [t.name, t.brand, t.category, t.shop, t.notes].some(v => (v || '').toLowerCase().includes(q))));

    if (!tools.length) {
      listEl.innerHTML = `<div class="empty"><h2>No tools yet</h2><p>Tap + to add your first tool.</p></div>`;
      return;
    }
    if (!shown.length) {
      listEl.innerHTML = `<div class="empty"><p>${listState.filter === 'wishlist' && !q ? 'Nothing on your wishlist.' : 'No tools match.'}</p></div>`;
      return;
    }

    // Group by category (in the dropdown's order), tools A-Z within each.
    const groups = new Map();
    for (const t of shown) {
      const c = t.category || 'No category';
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(t);
    }
    const rank = c => { const i = CATEGORIES.indexOf(c); return i < 0 ? (c === 'No category' ? 999 : 500) : i; };
    const cats = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || byName(a, b));
    listEl.innerHTML = cats.map(c => `
      <h3 class="group-head">${esc(c)} <span>${groups.get(c).length}</span></h3>
      <ul class="list">
        ${groups.get(c).sort((a, b) => byName(a.name, b.name)).map(t => `
          <li>
            <a class="item" href="#/tools/${encodeURIComponent(t.id)}">
              ${t.photo ? `<img class="thumb" src="${photoUrl(t.photo)}" alt="">` : `<div class="thumb none"></div>`}
              <div class="item-main">
                <div class="item-title">${esc(t.name || 'Untitled tool')}</div>
                <div class="item-sub">${esc([t.brand, hasPrice(t.price) ? money(t.price) : ''].filter(Boolean).join(' · '))}</div>
              </div>
              <span class="badge t-${esc(t.status || 'got')}">${esc(statusLabel(t.status))}</span>
            </a>
          </li>`).join('')}
      </ul>`).join('');
  };
  draw();

  view.querySelector('#tool-search').addEventListener('input', e => { listState.q = e.target.value; draw(); });
  view.querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    listState.filter = btn.dataset.filter;
    view.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b === btn));
    draw();
  }));
}

// ---------- Add / edit ----------

export async function renderForm(view, id) {
  const isNew = id === 'new';
  const tool = isNew
    ? { id: newId(), name: '', category: '', brand: '', status: 'got', price: '', shop: '', bought: today(), notes: '', photo: null }
    : await get('tools', id);

  if (!tool) {
    view.innerHTML = `<div class="empty"><h2>Tool not found</h2><p><a href="#/tools">Back to tools</a></p></div>`;
    return { title: 'Tool' };
  }

  const allTools = await getAll('tools');
  // Each dropdown offers its standard list plus anything typed via "Other…" before.
  const listWith = (base, field) => {
    const extra = allTools.map(t => t[field]).concat(tool[field]).filter(v => v && !base.includes(v));
    return [...base, ...new Set(extra)];
  };
  const categories = listWith(CATEGORIES, 'category');
  const brands = listWith(BRANDS, 'brand').sort(byName);
  const shops = [...new Set(allTools.map(t => t.shop).filter(Boolean))].sort(byName);

  const pick = (field, label, list, otherLabel, placeholder) => `
      <label>${label}<select name="${field}Pick">
          <option value="">Choose…</option>
          ${list.map(o => `<option value="${esc(o)}" ${o === tool[field] ? 'selected' : ''}>${esc(o)}</option>`).join('')}
          <option value="${OTHER}">Other…</option>
        </select></label>
      <label class="other-box" hidden>${otherLabel}<input name="${field}Other" placeholder="${placeholder}"></label>`;

  let photo = tool.photo || null;

  view.innerHTML = `
    <form class="form" id="tool-form" autocomplete="off">
      <label class="photo-pick">
        <input type="file" accept="image/*" id="photo-input" hidden>
        <div id="photo-box">${photo ? `<img src="${photoUrl(photo)}" alt="Tool photo">` : `<span>Add photo</span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link-btn" id="photo-remove">Remove photo</button>` : ''}

      <label>Name<input name="name" required value="${esc(tool.name)}" placeholder="e.g. Side cutters"></label>
      ${pick('category', 'Category', categories, 'New category', 'e.g. Scribing')}
      ${pick('brand', 'Brand', brands, 'New brand', 'Type the brand name')}
      <fieldset class="seg seg-2">
        <legend>Status</legend>
        ${TOOL_STATUS.map(s => `
          <label><input type="radio" name="status" value="${s.id}" ${(tool.status || 'got') === s.id ? 'checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}
      </fieldset>
      <div class="two">
        <label><span id="price-label">${tool.status === 'wishlist' ? 'Expected price (£)' : 'Price (£)'}</span><input name="price" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(tool.price ?? '')}" placeholder="optional"></label>
        <label id="bought-wrap">Date bought<input type="date" name="bought" value="${esc(tool.bought || '')}"></label>
      </div>
      <label>Shop<input name="shop" list="tool-shops" value="${esc(tool.shop || '')}" placeholder="e.g. Hannants, Amazon">
        <datalist id="tool-shops">${shops.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
      <label>Notes<textarea name="notes" rows="3" placeholder="e.g. spare blades, where it's kept">${esc(tool.notes)}</textarea></label>

      <button class="btn wide" type="submit">${isNew ? 'Add tool' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-tool">Delete tool</button>`}
      <a class="link-btn center" href="#/tools">Cancel</a>
    </form>`;

  const form = view.querySelector('#tool-form');
  const el = form.elements;

  for (const field of ['category', 'brand']) {
    const sel = el[field + 'Pick'];
    const box = el[field + 'Other'].closest('label');
    sel.addEventListener('change', () => {
      box.hidden = sel.value !== OTHER;
      if (!box.hidden) el[field + 'Other'].focus();
    });
  }
  const pickValue = field => el[field + 'Pick'].value === OTHER
    ? el[field + 'Other'].value.trim() : el[field + 'Pick'].value;

  // A wishlist tool hasn't been bought, so its date is hidden (but kept).
  const boughtWrap = view.querySelector('#bought-wrap');
  const priceLabel = view.querySelector('#price-label');
  const updateStatus = () => {
    const wish = (form.querySelector('input[name=status]:checked') || {}).value === 'wishlist';
    boughtWrap.hidden = wish;
    priceLabel.textContent = wish ? 'Expected price (£)' : 'Price (£)';
  };
  form.querySelectorAll('input[name=status]').forEach(r => r.addEventListener('change', updateStatus));
  updateStatus();

  const photoBox = view.querySelector('#photo-box');
  view.querySelector('#photo-input').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    photoBox.innerHTML = '<span>Processing…</span>';
    try {
      photo = await resizeImage(file);
      photoBox.innerHTML = `<img src="${photoUrl(photo)}" alt="Tool photo">`;
    } catch (err) {
      photoBox.innerHTML = `<span>${esc(err.message)}</span>`;
    }
  });
  const removeBtn = view.querySelector('#photo-remove');
  if (removeBtn) removeBtn.addEventListener('click', () => {
    photo = null;
    photoBox.innerHTML = '<span>Add photo</span>';
    removeBtn.remove();
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = el.name.value.trim();
    if (!name) { alert('Give the tool a name.'); return; }
    const price = el.price.value.trim();
    const now = Date.now();
    await put('tools', {
      ...tool,
      name,
      category: pickValue('category'),
      brand: pickValue('brand'),
      status: (form.querySelector('input[name=status]:checked') || {}).value || 'got',
      price: price === '' ? '' : Math.round(parseFloat(price) * 100) / 100,
      shop: el.shop.value.trim(),
      bought: el.bought.value || '',
      notes: el.notes.value.trim(),
      photo: await photoToStore(photo),
      created: tool.created || now,
      updated: now,
    });
    location.hash = '#/tools';
  });

  const del = view.querySelector('#delete-tool');
  if (del) del.addEventListener('click', async () => {
    if (!confirm(`Delete "${tool.name || 'this tool'}"? This can't be undone.`)) return;
    await remove('tools', tool.id);
    location.hash = '#/tools';
  });

  return { title: isNew ? 'Add tool' : 'Edit tool' };
}
