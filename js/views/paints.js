import { getAll, get, put, remove, newId } from '../db.js';
import { esc } from '../util.js';

export const STOCK = [
  { id: 'got',  label: 'Got' },
  { id: 'low',  label: 'Low' },
  { id: 'need', label: 'Need' },
];
const stockLabel = id => (STOCK.find(s => s.id === id) || STOCK[0]).label;

// Brands always offered in the dropdown; any others you've used are added.
const BRANDS = ['AK', 'Humbrol', 'Mr Hobby', 'Revell', 'Tamiya', 'Vallejo'];
const TYPES = ['Acrylic', 'Lacquer', 'Enamel', 'Spray can', 'Primer'];
const FINISHES = ['Flat', 'Gloss', 'Semi-gloss', 'Metallic', 'Clear'];
const OTHER = '__other';

const byName = (a, b) => (a || '').localeCompare(b || '', 'en-GB', { sensitivity: 'base' });
// Natural order for codes, so XF-2 comes before XF-10.
const byCode = (a, b) => (a.code || '').localeCompare(b.code || '', 'en-GB', { numeric: true, sensitivity: 'base' }) || byName(a.name, b.name);
// Number of pots/cans. Paints saved before quantities existed count as 1, or 0 if marked Need.
export const qtyOf = p => Number.isInteger(p.qty) ? p.qty : (p.stock === 'need' ? 0 : 1);
// Quantity drives stock at the ends: 0 means Need; back above 0 from Need means Got. Low is set by hand.
export const stockForQty = (qty, stock) => qty === 0 ? 'need' : stock === 'need' ? 'got' : stock;
export const money = n => '£' + Number(n).toFixed(2);

// Colour groups for the colour filter. Each paint's group is guessed from its
// name unless one has been chosen on the form (field colourGroup).
export const COLOUR_GROUPS = [
  { id: 'black',  label: 'Blacks',  dot: '#111111', words: ['black', 'nato black'] },
  { id: 'white',  label: 'Whites',  dot: '#ffffff', words: ['white', 'cream', 'ivory'] },
  { id: 'grey',   label: 'Greys',   dot: '#8a8a8a', words: ['grey', 'gray'] },
  { id: 'metal',  label: 'Silvers & metals', dot: 'linear-gradient(135deg,#f4f4f4,#8d8d8d 55%,#dcdcdc)',
    words: ['silver', 'aluminium', 'aluminum', 'chrome', 'gun metal', 'gunmetal', 'steel', 'iron', 'titanium', 'metal', 'metallic'] },
  { id: 'gold',   label: 'Golds & brass', dot: 'linear-gradient(135deg,#f3d77a,#b8901f)', words: ['gold', 'brass', 'bronze', 'copper'] },
  { id: 'red',    label: 'Reds',    dot: '#c62828', words: ['red', 'maroon', 'crimson', 'pink', 'scarlet'] },
  { id: 'orange', label: 'Oranges', dot: '#ef7a00', words: ['orange'] },
  { id: 'yellow', label: 'Yellows', dot: '#f6d21a', words: ['yellow'] },
  { id: 'green',  label: 'Greens',  dot: '#4b7d3a', words: ['green', 'olive', 'olive drab'] },
  { id: 'blue',   label: 'Blues',   dot: '#1f5ae0', words: ['blue', 'navy', 'azure', 'cobalt'] },
  { id: 'purple', label: 'Purples', dot: '#6a3d9a', words: ['purple', 'violet'] },
  { id: 'brown',  label: 'Browns & earths', dot: '#8b5a2b',
    words: ['brown', 'earth', 'tan', 'buff', 'khaki', 'sand', 'desert', 'wood', 'rust', 'leather', 'dunkelgelb'] },
  { id: 'clear',  label: 'Clears',  dot: 'repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/8px 8px', words: ['clear', 'smoke'] },
  { id: 'other',  label: 'Other',   dot: 'repeating-linear-gradient(45deg,#ccc 0 3px,#fff 3px 6px)', words: [] },
];
const groupOf = id => COLOUR_GROUPS.find(g => g.id === id);
// Guess from the name: the colour word that comes last wins, so "Black green"
// is green and "Flat black" is black. "Clear …" and "Smoke" always count as clear.
export function guessColourGroup(p) {
  const name = ` ${(p.name || '').toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  if (/ (clear|smoke) /.test(name) || p.finish === 'Clear') return 'clear';
  let best = null, bestAt = -1;
  for (const g of COLOUR_GROUPS) for (const w of g.words) {
    const at = name.lastIndexOf(` ${w} `);
    if (at >= 0 && at + w.length > bestAt) { best = g.id; bestAt = at + w.length; }
  }
  if (!best && p.finish === 'Metallic') return 'metal';
  return best || 'other';
}
export const colourGroupOf = p => (groupOf(p.colourGroup) ? p.colourGroup : guessColourGroup(p));
const dotStyle = g => `background:${g.dot}`;

// Filter buttons work like the Kits ones, and the choice is kept after the app is closed:
//   only   - show just this stock status (first tap on a button)
//   hidden - statuses to leave out (second tap); third tap clears it again.
//            While any are hidden, tapping another status hides that one too.
// "Shopping list" is a shortcut that shows Low and Need together; tap it again to go back to All.
const SHOP = 'shop';
const isStock = id => STOCK.some(st => st.id === id);
// The colour row (cOnly / cHidden) works the same way and combines with the status row.
const listState = { q: '', only: null, hidden: [], cOnly: null, cHidden: [] };
try {
  const saved = JSON.parse(localStorage.getItem('paintFilter') || '{}');
  if (isStock(saved.only) || saved.only === SHOP) listState.only = saved.only;
  if (Array.isArray(saved.hidden)) listState.hidden = saved.hidden.filter(isStock);
  if (groupOf(saved.cOnly)) listState.cOnly = saved.cOnly;
  if (Array.isArray(saved.cHidden)) listState.cHidden = saved.cHidden.filter(groupOf);
} catch { /* ignore a bad saved filter */ }
const saveFilter = () => localStorage.setItem('paintFilter', JSON.stringify(
  { only: listState.only, hidden: listState.hidden, cOnly: listState.cOnly, cHidden: listState.cHidden }));
const colourChipClass = id => id === 'all'
  ? (!listState.cOnly && !listState.cHidden.length ? 'on' : '')
  : listState.cOnly === id ? 'on' : listState.cHidden.includes(id) ? 'off' : '';
const passesColour = p => {
  const g = colourGroupOf(p);
  return listState.cOnly ? g === listState.cOnly : !listState.cHidden.includes(g);
};
const chipClass = id => id === 'all'
  ? (!listState.only && !listState.hidden.length ? 'on' : '')
  : listState.only === id ? 'on' : listState.hidden.includes(id) ? 'off' : '';
const passes = p => listState.only === SHOP ? (p.stock === 'low' || p.stock === 'need')
  : listState.only ? p.stock === listState.only
  : !listState.hidden.includes(p.stock);

// ---------- List ----------

export async function renderList(view) {
  const paints = await getAll('paints');

  const counts = { all: paints.length, [SHOP]: paints.filter(p => p.stock === 'low' || p.stock === 'need').length };
  for (const st of STOCK) counts[st.id] = paints.filter(p => p.stock === st.id).length;
  const countStock = () => {
    const c = { all: paints.length, [SHOP]: paints.filter(p => p.stock === 'low' || p.stock === 'need').length };
    for (const st of STOCK) c[st.id] = paints.filter(p => p.stock === st.id).length;
    view.querySelectorAll('.chip[data-filter] span').forEach(sp => { sp.textContent = c[sp.parentNode.dataset.filter]; });
  };
  const chips = [{ id: 'all', label: 'All' }, ...STOCK, { id: SHOP, label: 'Shopping list' }];
  // Colour buttons: only groups you have paints in (or that a saved filter names).
  const cCounts = {};
  for (const p of paints) { const g = colourGroupOf(p); cCounts[g] = (cCounts[g] || 0) + 1; }
  const cChips = COLOUR_GROUPS.filter(g => cCounts[g.id] || listState.cOnly === g.id || listState.cHidden.includes(g.id));

  view.innerHTML = `
    <div class="search">
      <input type="search" id="paint-search" placeholder="Search code, name, brand" value="${esc(listState.q)}" autocomplete="off">
    </div>
    <div class="chips" role="tablist">
      ${chips.map(f => `
        <button class="chip ${chipClass(f.id)}" data-filter="${f.id}">
          ${esc(f.label)} <span>${counts[f.id]}</span>
        </button>`).join('')}
    </div>
    ${cChips.length ? `<div class="chips colour-chips" role="tablist" aria-label="Colour">
      <button class="chip ${colourChipClass('all')}" data-colour="all">All colours</button>
      ${cChips.map(g => `
        <button class="chip ${colourChipClass(g.id)}" data-colour="${g.id}">
          <i class="dot" style="${dotStyle(g)}"></i>${esc(g.label)} <span>${cCounts[g.id] || 0}</span>
        </button>`).join('')}
    </div>` : ''}
    <div id="paint-list"></div>
    <a class="fab" href="#/paints/new" aria-label="Add paint">+</a>`;

  const listEl = view.querySelector('#paint-list');

  const draw = () => {
    const q = listState.q.trim().toLowerCase();
    const shown = paints.filter(p => passes(p) && passesColour(p) &&
      (!q || [p.brand, p.code, p.name, p.type, p.finish, p.notes, groupOf(colourGroupOf(p)).label].some(v => (v || '').toLowerCase().includes(q))));

    if (!paints.length) {
      listEl.innerHTML = `<div class="empty"><h2>No paints yet</h2><p>Tap + to add your first paint.</p></div>`;
      return;
    }
    if (!shown.length) {
      listEl.innerHTML = `<div class="empty"><p>${listState.only === SHOP && !q ? 'Nothing to buy. Paints marked Low or Need show here.' : 'No paints match.'}</p></div>`;
      return;
    }

    // Group by brand, brands A-Z, paints by code within each brand.
    const groups = new Map();
    for (const p of shown) {
      const b = p.brand || 'No brand';
      if (!groups.has(b)) groups.set(b, []);
      groups.get(b).push(p);
    }
    const brands = [...groups.keys()].sort(byName);
    listEl.innerHTML = brands.map(b => `
      <h3 class="group-head">${esc(b)} <span>${groups.get(b).length}</span></h3>
      <ul class="list">
        ${groups.get(b).sort(byCode).map(p => `
          <li class="paint-row" data-id="${esc(p.id)}">
            <a class="item" href="#/paints/${encodeURIComponent(p.id)}">
              <span class="swatch ${p.colour ? '' : 'none'}" ${p.colour ? `style="background:${esc(p.colour)}"` : ''}></span>
              <div class="item-main">
                <div class="item-title">${esc([p.code, p.name].filter(Boolean).join(' ') || 'Untitled paint')}</div>
                <div class="item-sub">${esc([p.type, p.finish, p.price != null && p.price !== '' ? money(p.price) : ''].filter(Boolean).join(' · '))}</div>
              </div>
              <span class="badge k-${esc(p.stock)}">${esc(stockLabel(p.stock))}</span>
            </a>
            <div class="qty-step" aria-label="Quantity">
              <button type="button" data-step="-1" aria-label="One less" ${qtyOf(p) === 0 ? 'disabled' : ''}>−</button>
              <span class="qty-n">${qtyOf(p)}</span>
              <button type="button" data-step="1" aria-label="One more">+</button>
            </div>
          </li>`).join('')}
      </ul>`).join('');
  };
  draw();

  // − / + on a row: save the new quantity straight away. The row stays in view
  // even if its stock no longer matches the filter, so it doesn't jump away mid-tap.
  listEl.addEventListener('click', async e => {
    const btn = e.target.closest('.qty-step button');
    if (!btn) return;
    e.preventDefault();
    const row = btn.closest('.paint-row');
    const p = paints.find(x => x.id === row.dataset.id);
    if (!p) return;
    const qty = Math.max(0, qtyOf(p) + Number(btn.dataset.step));
    if (qty === qtyOf(p)) return;
    p.qty = qty;
    p.stock = stockForQty(qty, p.stock);
    p.updated = Date.now();
    row.querySelector('.qty-n').textContent = qty;
    row.querySelector('[data-step="-1"]').disabled = qty === 0;
    const badge = row.querySelector('.badge');
    badge.className = `badge k-${p.stock}`;
    badge.textContent = stockLabel(p.stock);
    countStock();
    await put('paints', p);
  });

  view.querySelector('#paint-search').addEventListener('input', e => { listState.q = e.target.value; draw(); });
  view.querySelectorAll('.chip[data-filter]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.filter;
    if (id === 'all') { listState.only = null; listState.hidden = []; }
    else if (id === SHOP) { listState.hidden = []; listState.only = listState.only === SHOP ? null : SHOP; }
    else if (listState.only === id) { listState.only = null; listState.hidden = [id]; }   // 2nd tap: hide
    else if (listState.hidden.includes(id)) { listState.hidden = listState.hidden.filter(h => h !== id); } // 3rd tap: back to normal
    else if (listState.hidden.length) { listState.hidden = [...listState.hidden, id]; }    // already hiding some: hide this too
    else { listState.only = id; }                                                          // 1st tap: show only
    saveFilter();
    view.querySelectorAll('.chip[data-filter]').forEach(b => { b.className = `chip ${chipClass(b.dataset.filter)}`; });
    draw();
  }));
  view.querySelectorAll('.chip[data-colour]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.colour;
    const st = listState;
    if (id === 'all') { st.cOnly = null; st.cHidden = []; }
    else if (st.cOnly === id) { st.cOnly = null; st.cHidden = [id]; }                   // 2nd tap: hide
    else if (st.cHidden.includes(id)) { st.cHidden = st.cHidden.filter(h => h !== id); } // 3rd tap: back to normal
    else if (st.cHidden.length) { st.cHidden = [...st.cHidden, id]; }                    // already hiding some: hide this too
    else { st.cOnly = id; }                                                              // 1st tap: show only
    saveFilter();
    view.querySelectorAll('.chip[data-colour]').forEach(b => { b.className = `chip ${colourChipClass(b.dataset.colour)}`; });
    draw();
  }));
}

// ---------- Add / edit ----------

export async function renderForm(view, id) {
  const isNew = id === 'new';
  const paint = isNew
    ? { id: newId(), brand: '', code: '', name: '', type: '', finish: '', stock: 'got', colour: '', price: '', notes: '' }
    : await get('paints', id);

  if (!paint) {
    view.innerHTML = `<div class="empty"><h2>Paint not found</h2><p><a href="#/paints">Back to paints</a></p></div>`;
    return { title: 'Paint' };
  }

  // The brand dropdown offers the standard list plus any brand typed via "Other…" before.
  const allPaints = await getAll('paints');
  const extra = allPaints.map(p => p.brand).concat(paint.brand).filter(v => v && !BRANDS.includes(v));
  const brands = [...BRANDS, ...new Set(extra)].sort(byName);
  // New paints start with the brand you used last, since you often add several from one range.
  const lastBrand = isNew && allPaints.length
    ? allPaints.slice().sort((a, b) => (b.created || 0) - (a.created || 0))[0].brand : '';
  const brandNow = paint.brand || lastBrand || '';

  const options = (list, current) => `<option value="">Choose…</option>` +
    list.map(o => `<option value="${esc(o)}" ${o === current ? 'selected' : ''}>${esc(o)}</option>`).join('');
  let colour = paint.colour || '';

  view.innerHTML = `
    <form class="form" id="paint-form" autocomplete="off">
      <label>Brand<select name="brandPick">
          ${options(brands, brandNow)}
          <option value="${OTHER}">Other…</option>
        </select></label>
      <label class="other-box" hidden>New brand<input name="brandOther" placeholder="Type the brand name"></label>
      <div class="two">
        <label>Code<input name="code" value="${esc(paint.code)}" placeholder="e.g. XF-1" autocapitalize="characters"></label>
        <label>Name<input name="name" value="${esc(paint.name)}" placeholder="e.g. Flat Black"></label>
      </div>
      <div class="two">
        <label>Type<select name="type">${options(TYPES, paint.type)}</select></label>
        <label>Finish<select name="finish">${options(FINISHES, paint.finish)}</select></label>
      </div>
      <label>Colour group<select name="colourGroup">
          <option value="" id="cg-auto"></option>
          ${COLOUR_GROUPS.map(g => `<option value="${g.id}" ${paint.colourGroup === g.id ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}
        </select></label>
      <label>Quantity
        <span class="qty-field">
          <button type="button" data-step="-1" aria-label="One less">−</button>
          <input name="qty" type="number" inputmode="numeric" min="0" step="1" value="${qtyOf(paint)}">
          <button type="button" data-step="1" aria-label="One more">+</button>
        </span>
      </label>
      <fieldset class="seg seg-3">
        <legend>Stock</legend>
        ${STOCK.map(s => `
          <label><input type="radio" name="stock" value="${s.id}" ${paint.stock === s.id ? 'checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}
      </fieldset>
      <div class="two">
        <div class="col">
          <label>Colour
            <span class="colour-pick">
              <span class="swatch big ${colour ? '' : 'none'}" id="colour-swatch" ${colour ? `style="background:${esc(colour)}"` : ''}></span>
              <span id="colour-text">${colour ? 'Change' : 'Choose'}</span>
              <input type="color" name="colour" value="${esc(colour || '#808080')}">
            </span>
          </label>
          <button type="button" class="link-btn" id="colour-clear" ${colour ? '' : 'hidden'}>No colour</button>
        </div>
        <label>Price (£)<input name="price" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(paint.price ?? '')}" placeholder="optional"></label>
      </div>
      <label>Notes<textarea name="notes" rows="3" placeholder="e.g. thinning ratio, where it's stored">${esc(paint.notes)}</textarea></label>

      <button class="btn wide" type="submit">${isNew ? 'Add paint' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-paint">Delete paint</button>`}
      <a class="link-btn center" href="#/paints">Cancel</a>
    </form>`;

  const form = view.querySelector('#paint-form');
  const el = form.elements;

  const brandBox = el.brandOther.closest('label');
  el.brandPick.addEventListener('change', () => {
    brandBox.hidden = el.brandPick.value !== OTHER;
    if (!brandBox.hidden) el.brandOther.focus();
  });
  // "Automatic" shows what the name guess currently gives, and updates as you type.
  const autoOpt = view.querySelector('#cg-auto');
  const showGuess = () => {
    autoOpt.textContent = `Automatic (${groupOf(guessColourGroup({ name: el.name.value, finish: el.finish.value })).label})`;
  };
  el.name.addEventListener('input', showGuess);
  el.finish.addEventListener('change', showGuess);
  showGuess();
  // Quantity: − / + buttons, and stock follows it (0 = Need, back above 0 = Got).
  const readQty = () => Math.max(0, parseInt(el.qty.value, 10) || 0);
  const qtyChanged = () => {
    const now = (form.querySelector('input[name=stock]:checked') || {}).value || 'got';
    const next = stockForQty(readQty(), now);
    if (next !== now) form.querySelector(`input[name=stock][value=${next}]`).checked = true;
  };
  form.querySelectorAll('.qty-field button').forEach(b => b.addEventListener('click', () => {
    el.qty.value = Math.max(0, readQty() + Number(b.dataset.step));
    qtyChanged();
  }));
  el.qty.addEventListener('change', qtyChanged);
  const brandValue = () => el.brandPick.value === OTHER ? el.brandOther.value.trim() : el.brandPick.value;

  // Colour picker: the swatch shows the chosen colour; "No colour" clears it.
  const swatch = view.querySelector('#colour-swatch');
  const colourText = view.querySelector('#colour-text');
  const clearBtn = view.querySelector('#colour-clear');
  const showColour = () => {
    swatch.classList.toggle('none', !colour);
    swatch.style.background = colour || '';
    colourText.textContent = colour ? 'Change' : 'Choose';
    clearBtn.hidden = !colour;
  };
  el.colour.addEventListener('input', () => { colour = el.colour.value; showColour(); });
  el.colour.addEventListener('change', () => { colour = el.colour.value; showColour(); });
  clearBtn.addEventListener('click', () => { colour = ''; showColour(); });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const brand = brandValue();
    const code = el.code.value.trim().toUpperCase();
    const name = el.name.value.trim();
    if (!code && !name) {
      alert('Give the paint a code or a name.');
      return;
    }
    // Warn about a second entry for the same paint.
    const same = code && allPaints.find(p => p.id !== paint.id &&
      (p.code || '').toUpperCase() === code && byName(p.brand, brand) === 0);
    if (same && !confirm(`${brand || 'This brand'} ${code} is already in your paints. Add it again?`)) return;

    const price = el.price.value.trim();
    const now = Date.now();
    await put('paints', {
      ...paint,
      brand, code, name,
      type: el.type.value,
      finish: el.finish.value,
      colourGroup: el.colourGroup.value,
      stock: (form.querySelector('input[name=stock]:checked') || {}).value || 'got',
      qty: readQty(),
      colour,
      price: price === '' ? '' : Math.round(parseFloat(price) * 100) / 100,
      notes: el.notes.value.trim(),
      created: paint.created || now,
      updated: now,
    });
    location.hash = '#/paints';
  });

  const del = view.querySelector('#delete-paint');
  if (del) del.addEventListener('click', async () => {
    const label = [paint.code, paint.name].filter(Boolean).join(' ') || 'this paint';
    if (!confirm(`Delete "${label}"? This can't be undone.`)) return;
    await remove('paints', paint.id);
    location.hash = '#/paints';
  });

  return { title: isNew ? 'Add paint' : 'Edit paint' };
}
