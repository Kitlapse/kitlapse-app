import { getAll, get, put, remove, newId, countBy, removeKitLog } from '../db.js';
import { esc, resizeImage, photoUrl, photoToStore } from '../util.js';

export const STATUSES = [
  { id: 'stash',    label: 'Stash' },
  { id: 'building', label: 'In progress' },
  { id: 'done',     label: 'Done' },
  { id: 'wishlist', label: 'Wishlist' },
];
const statusLabel = id => (STATUSES.find(s => s.id === id) || STATUSES[0]).label;

const SCALES = ['1/6', '1/8', '1/12', '1/16', '1/20', '1/24', '1/25', '1/32', '1/35', '1/43', '1/48', '1/72', '1/144', '1/350', '1/700'];
const TYPES = ['Road Cars', 'Race Cars', 'Rally Cars', 'Motorcycles', 'Aircraft', 'Military Vehicles', 'Ships', 'Figures', 'Sci-Fi / Mecha'];

// Makers always offered in the dropdown; any others you've used are added.
const MAKERS = ['Alpha Models', 'Aoshima', 'Beemax', 'Heller', 'Italeri', 'Tamiya'];
const OTHER = '__other';

const money = n => '£' + Number(n).toFixed(2);
const toPrice = v => { const n = parseFloat(String(v).replace(/[£,\s]/g, '')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : ''; };

// "3 parts · 1 needed" for the kit list; '' when a kit has no parts.
function partsLine(k) {
  const parts = k.parts || [];
  if (!parts.length) return '';
  const need = parts.filter(p => !p.have).length;
  return `${parts.length} part${parts.length === 1 ? '' : 's'}${need ? ` · ${need} needed` : ''}`;
}

// Dates are stored as 'YYYY-MM-DD' text (what the iPhone date picker gives).
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const shortDate = s => {
  const d = toDate(s);
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-GB', opts);
};
// "23 days", "1 day", "same day"; null if either date is missing or out of order.
export function buildTime(started, finished) {
  if (!started || !finished) return null;
  const days = Math.round((toDate(finished) - toDate(started)) / 86400000);
  if (days < 0) return null;
  return days === 0 ? 'same day' : days === 1 ? '1 day' : `${days} days`;
}
// The date line shown under a kit in the list.
function dateLine(k) {
  if (k.status === 'building' && k.started) return `Started ${shortDate(k.started)}`;
  if (k.status === 'done' && k.finished) {
    const t = buildTime(k.started, k.finished);
    return `Finished ${shortDate(k.finished)}${t ? ` · built in ${t}` : ''}`;
  }
  return '';
}

const SPANNER = `<svg class="log-icon" viewBox="0 0 24 24" role="img" aria-label="Has build log"><path d="M14.7 6.3a4 4 0 0 0-5 5L3 18l3 3 6.7-6.7a4 4 0 0 0 5-5l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;

// Remember the search while moving between pages. The status filter is also
// kept after the app is closed:
//   only   - show just this status (first tap on a button)
//   hidden - statuses to leave out (second tap); third tap clears it again.
//            While any are hidden, tapping another button hides that one too.
// The Type row (tOnly / tHidden) works the same way and combines with the status row.
const NO_TYPE = '__none';
const typeKey = k => (k.type || '').trim() || NO_TYPE;
const listState = { q: '', only: null, hidden: [], tOnly: null, tHidden: [] };
try {
  const saved = JSON.parse(localStorage.getItem('kitFilter') || '{}');
  if (STATUSES.some(st => st.id === saved.only)) listState.only = saved.only;
  if (Array.isArray(saved.hidden)) listState.hidden = saved.hidden.filter(h => STATUSES.some(st => st.id === h));
  if (typeof saved.tOnly === 'string') listState.tOnly = saved.tOnly;
  if (Array.isArray(saved.tHidden)) listState.tHidden = saved.tHidden.filter(t => typeof t === 'string');
} catch { /* ignore a bad saved filter */ }
const saveFilter = () => localStorage.setItem('kitFilter', JSON.stringify(
  { only: listState.only, hidden: listState.hidden, tOnly: listState.tOnly, tHidden: listState.tHidden }));
const typeChipClass = id => id === 'all'
  ? (!listState.tOnly && !listState.tHidden.length ? 'on' : '')
  : listState.tOnly === id ? 'on' : listState.tHidden.includes(id) ? 'off' : '';
const passesType = k => listState.tOnly ? typeKey(k) === listState.tOnly : !listState.tHidden.includes(typeKey(k));
const chipClass = id => id === 'all'
  ? (!listState.only && !listState.hidden.length ? 'on' : '')
  : listState.only === id ? 'on' : listState.hidden.includes(id) ? 'off' : '';

// ---------- List ----------

export async function renderList(view) {
  const kits = await getAll('kits');
  // Kits with at least one build log entry get a small spanner by their name.
  const logged = new Set((await getAll('buildlog')).map(e => e.kitId));
  kits.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'en-GB', { sensitivity: 'base' }));

  const counts = { all: kits.length };
  for (const s of STATUSES) counts[s.id] = kits.filter(k => k.status === s.id).length;

  // Type buttons: only types you have kits in (or that a saved filter names),
  // in the dropdown's order, then any typed via "Other…", then "No type".
  const tCounts = {};
  for (const k of kits) tCounts[typeKey(k)] = (tCounts[typeKey(k)] || 0) + 1;
  const present = new Set([...Object.keys(tCounts), listState.tOnly, ...listState.tHidden].filter(Boolean));
  const typeChips = [
    ...TYPES.filter(t => present.has(t)),
    ...[...present].filter(t => t !== NO_TYPE && !TYPES.includes(t)).sort(),
    ...(present.has(NO_TYPE) ? [NO_TYPE] : []),
  ];

  view.innerHTML = `
    <div class="search">
      <input type="search" id="kit-search" placeholder="Search name, maker, scale, kit no." value="${esc(listState.q)}" autocomplete="off">
    </div>
    <div class="chips" role="tablist">
      ${[{ id: 'all', label: 'All' }, ...STATUSES].map(s => `
        <button class="chip ${chipClass(s.id)}" data-status="${s.id}">
          ${esc(s.label)} <span>${counts[s.id]}</span>
        </button>`).join('')}
    </div>
    ${typeChips.length > 1 || listState.tOnly || listState.tHidden.length ? `<div class="chips colour-chips" role="tablist" aria-label="Type">
      <button class="chip ${typeChipClass('all')}" data-type="all">All types</button>
      ${typeChips.map(t => `
        <button class="chip ${typeChipClass(t)}" data-type="${esc(t)}">
          ${esc(t === NO_TYPE ? 'No type' : t)} <span>${tCounts[t] || 0}</span>
        </button>`).join('')}
    </div>` : ''}
    <ul class="list" id="kit-list"></ul>
    <a class="fab" href="#/kits/new" aria-label="Add kit">+</a>`;

  const listEl = view.querySelector('#kit-list');

  const draw = () => {
    const q = listState.q.trim().toLowerCase();
    const shown = kits.filter(k =>
      (listState.only ? k.status === listState.only : !listState.hidden.includes(k.status)) && passesType(k) &&
      (!q || [k.name, k.manufacturer, k.type, k.scale, k.kitNumber, k.notes, k.shop, ...(k.parts || []).flatMap(p => [p.name, p.maker, p.partNo])].some(v => (v || '').toLowerCase().includes(q))));

    if (!kits.length) {
      listEl.innerHTML = `<li class="empty"><h2>No kits yet</h2><p>Tap + to add your first kit.</p></li>`;
      return;
    }
    if (!shown.length) {
      listEl.innerHTML = `<li class="empty"><p>No kits match.</p></li>`;
      return;
    }
    listEl.innerHTML = shown.map(k => `
      <li>
        <a class="item" href="#/kits/${encodeURIComponent(k.id)}">
          ${k.photo ? `<img class="thumb" src="${photoUrl(k.photo)}" alt="">` : `<div class="thumb none"></div>`}
          <div class="item-main">
            <div class="item-title">${esc(k.name || 'Untitled kit')}${logged.has(k.id) ? SPANNER : ''}${k.gift ? '<span class="tag-gift">Gift</span>' : ''}</div>
            <div class="item-sub">${esc([k.manufacturer, k.type, k.scale, k.kitNumber && '#' + k.kitNumber].filter(Boolean).join(' · '))}</div>
            ${dateLine(k) ? `<div class="item-sub item-date">${esc(dateLine(k))}</div>` : ''}
            ${partsLine(k) ? `<div class="item-sub">${esc(partsLine(k))}</div>` : ''}
          </div>
          <span class="badge s-${esc(k.status)}">${esc(statusLabel(k.status))}</span>
        </a>
      </li>`).join('');
  };
  draw();

  view.querySelector('#kit-search').addEventListener('input', e => { listState.q = e.target.value; draw(); });
  view.querySelectorAll('.chip[data-status]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.status;
    if (id === 'all') { listState.only = null; listState.hidden = []; }
    else if (listState.only === id) { listState.only = null; listState.hidden = [id]; }   // 2nd tap: hide
    else if (listState.hidden.includes(id)) { listState.hidden = listState.hidden.filter(h => h !== id); } // 3rd tap: back to normal
    else if (listState.hidden.length) { listState.hidden = [...listState.hidden, id]; }    // already hiding some: hide this too
    else { listState.only = id; }                                                          // 1st tap: show only
    saveFilter();
    view.querySelectorAll('.chip[data-status]').forEach(b => { b.className = `chip ${chipClass(b.dataset.status)}`; });
    draw();
  }));
  view.querySelectorAll('.chip[data-type]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.type;
    const st = listState;
    if (id === 'all') { st.tOnly = null; st.tHidden = []; }
    else if (st.tOnly === id) { st.tOnly = null; st.tHidden = [id]; }                   // 2nd tap: hide
    else if (st.tHidden.includes(id)) { st.tHidden = st.tHidden.filter(h => h !== id); } // 3rd tap: back to normal
    else if (st.tHidden.length) { st.tHidden = [...st.tHidden, id]; }                    // already hiding some: hide this too
    else { st.tOnly = id; }                                                              // 1st tap: show only
    saveFilter();
    view.querySelectorAll('.chip[data-type]').forEach(b => { b.className = `chip ${typeChipClass(b.dataset.type)}`; });
    draw();
  }));
}

// ---------- Add / edit ----------

export async function renderForm(view, id) {
  const isNew = id === 'new';
  const kit = isNew
    ? { id: newId(), name: '', manufacturer: '', scale: '', kitNumber: '', type: '', price: '', gift: false, shop: '', bought: today(), parts: [], status: 'stash', started: '', finished: '', notes: '', photo: null }
    : await get('kits', id);

  if (!kit) {
    view.innerHTML = `<div class="empty"><h2>Kit not found</h2><p><a href="#/kits">Back to kits</a></p></div>`;
    return { title: 'Kit' };
  }

  // Manufacturers you've already used, offered as suggestions.
  // Each dropdown offers the standard list plus anything you've typed via "Other…" before.
  const allKits = await getAll('kits');
  const withUsed = (base, field) => {
    const extra = allKits.map(k => k[field]).concat(kit[field]).filter(v => v && !base.includes(v));
    return [...base, ...new Set(extra)];
  };
  const byName = (a, b) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' });
  const makers = withUsed(MAKERS, 'manufacturer').sort(byName);
  const types = withUsed(TYPES, 'type');
  const scaleNum = v => { const m = /1\s*[\/:]\s*(\d+)/.exec(v); return m ? +m[1] : Infinity; };
  const scales = withUsed(SCALES, 'scale').sort((a, b) => scaleNum(a) - scaleNum(b) || byName(a, b));
  // A dropdown with "Other…", which reveals a box to type a new value.
  const pick = (field, label, options, otherLabel, placeholder) => `
      <label>${label}<select name="${field}Pick">
          <option value="">Choose…</option>
          ${options.map(o => `<option value="${esc(o)}" ${o === kit[field] ? 'selected' : ''}>${esc(o)}</option>`).join('')}
          <option value="${OTHER}">Other…</option>
        </select></label>
      <label class="other-box" hidden>${otherLabel}<input name="${field}Other" placeholder="${placeholder}"></label>`;
  const shops = [...new Set(allKits.map(k => k.shop).filter(Boolean))].sort(byName);
  let photo = kit.photo || null;
  const logCount = isNew ? 0 : await countBy('buildlog', 'kitId', kit.id);

  view.innerHTML = `
    <form class="form" id="kit-form" autocomplete="off">
      <label class="photo-pick">
        <input type="file" accept="image/*" id="photo-input" hidden>
        <div id="photo-box">${photo ? `<img src="${photoUrl(photo)}" alt="Box art">` : `<span>Add box photo</span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link-btn" id="photo-remove">Remove photo</button>` : ''}
      ${isNew ? '' : `<a class="log-link" href="#/log/${encodeURIComponent(kit.id)}">
        <span><strong>Build log</strong><span class="small">${logCount ? `${logCount} entr${logCount === 1 ? 'y' : 'ies'}` : 'Progress photos and notes'}</span></span>
        <span class="chev">›</span></a>`}

      <label>Name<input name="name" required value="${esc(kit.name)}" placeholder="e.g. Spitfire Mk.IXc"></label>
      ${pick('manufacturer', 'Manufacturer', makers, 'New manufacturer', "Type the maker's name")}
      ${pick('type', 'Type', types, 'New type', 'e.g. Trucks')}
      <div class="two">
        <div class="col"><label>Kit number<input name="kitNumber" value="${esc(kit.kitNumber)}" placeholder="e.g. 82163"></label></div>
        <div class="col">${pick('scale', 'Scale', scales, 'Other scale', 'e.g. 1/9')}</div>
      </div>
      <div class="two${kit.status === 'wishlist' ? ' single' : ''}" id="price-row">
        <label><span id="price-label">${kit.status === 'wishlist' ? 'Expected price (£)' : 'Price paid (£)'}</span><input name="price" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(kit.price ?? '')}" placeholder="inc. postage"></label>
        <label id="bought-wrap" ${kit.status === 'wishlist' ? 'hidden' : ''}><span id="bought-label">${kit.gift ? 'Date received' : 'Date bought'}</span><input type="date" name="bought" value="${esc(kit.bought || '')}"></label>
      </div>
      <label class="check-row"><input type="checkbox" name="gift" ${kit.gift ? 'checked' : ''}><span>Gift (price £0)</span></label>
      <label><span id="shop-label">${kit.gift ? 'Gift from' : 'Where bought'}</span><input name="shop" list="shops" value="${esc(kit.shop || '')}" placeholder="${kit.gift ? 'e.g. John, Christmas' : 'e.g. Hannants, eBay'}">
        <datalist id="shops">${shops.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>

      <section class="parts">
        <div class="parts-head"><span>Detail-up parts</span><span id="parts-total"></span></div>
        <div id="parts-list"></div>
        <button type="button" class="btn ghost wide" id="add-part">+ Add part</button>
      </section>

      <label>Notes<textarea name="notes" rows="3" placeholder="Anything worth remembering">${esc(kit.notes)}</textarea></label>
      <fieldset class="seg">
        <legend>Status</legend>
        ${STATUSES.map(s => `
          <label><input type="radio" name="status" value="${s.id}" ${kit.status === s.id ? 'checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}
      </fieldset>
      <div class="two" id="dates">
        <label id="started-wrap">Started<input type="date" name="started" value="${esc(kit.started || '')}"></label>
        <label id="finished-wrap">Finished<input type="date" name="finished" value="${esc(kit.finished || '')}"></label>
      </div>
      <p class="hint" id="build-time" hidden></p>

      <button class="btn wide" type="submit">${isNew ? 'Add kit' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-kit">Delete kit</button>`}
      <a class="link-btn center" href="#/kits">Cancel</a>
    </form>`;

  const form = view.querySelector('#kit-form');

  const el = form.elements;
  // Value of a dropdown field, or what was typed if "Other…" is chosen.
  const pickValue = field => el[field + 'Pick'].value === OTHER ? el[field + 'Other'].value.trim() : el[field + 'Pick'].value;
  ['manufacturer', 'type', 'scale'].forEach(field => {
    const sel = el[field + 'Pick'];
    const box = el[field + 'Other'].closest('label');
    sel.addEventListener('change', () => {
      box.hidden = sel.value !== OTHER;
      if (!box.hidden) el[field + 'Other'].focus();
    });
  });

  // ---- Detail-up parts: an itemised list kept on the kit ----
  const partsList = view.querySelector('#parts-list');
  const partsTotal = view.querySelector('#parts-total');
  let partSeq = 0;
  const partRow = (p = {}) => {
    const n = partSeq++;
    const row = document.createElement('div');
    row.className = 'part';
    row.innerHTML = `
      <label>Part<input data-f="name" value="${esc(p.name || '')}" placeholder="e.g. Photo-etch set"></label>
      <div class="two">
        <label>Maker<input data-f="maker" value="${esc(p.maker || '')}" placeholder="e.g. Eduard"></label>
        <label>Part no.<input data-f="partNo" value="${esc(p.partNo || '')}" placeholder="optional"></label>
      </div>
      <div class="two">
        <label>Price (£)<input data-f="price" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(p.price ?? '')}" placeholder="optional"></label>
        <fieldset class="seg seg2"><legend>Have it?</legend>
          <label><input type="radio" name="have-${n}" value="1" ${p.have ? 'checked' : ''}><span>Got it</span></label>
          <label><input type="radio" name="have-${n}" value="0" ${p.have ? '' : 'checked'}><span>Need it</span></label>
        </fieldset>
      </div>
      <button type="button" class="link-btn remove-part">Remove part</button>`;
    row.querySelector('.remove-part').addEventListener('click', () => { row.remove(); updatePartsTotal(); });
    row.querySelector('[data-f=price]').addEventListener('input', updatePartsTotal);
    partsList.append(row);
    return row;
  };
  const readParts = () => [...partsList.querySelectorAll('.part')].map(row => {
    const v = f => row.querySelector(`[data-f=${f}]`).value.trim();
    return {
      name: v('name'), maker: v('maker'), partNo: v('partNo'),
      price: toPrice(v('price')),
      have: (row.querySelector('input[type=radio]:checked') || {}).value === '1',
    };
  }).filter(p => p.name || p.maker || p.partNo || p.price !== '');
  function updatePartsTotal() {
    const total = readParts().reduce((sum, p) => sum + (p.price || 0), 0);
    partsTotal.textContent = total ? `Total ${money(total)}` : '';
  }
  (kit.parts || []).forEach(p => partRow(p));
  updatePartsTotal();
  view.querySelector('#add-part').addEventListener('click', () => partRow().querySelector('[data-f=name]').focus());

  // Wishlist kits record an expected price rather than a price paid.
  // Gift: price fixed at £0 and "Where bought" becomes "Gift from".
  // Unticking gives back whatever price was there before.
  const shopLabel = view.querySelector('#shop-label');
  let priceBeforeGift = kit.gift ? '' : el.price.value;
  const updateGift = () => {
    const gift = el.gift.checked;
    if (gift && !el.price.disabled) priceBeforeGift = el.price.value;
    el.price.value = gift ? '0' : (el.price.disabled ? priceBeforeGift : el.price.value);
    el.price.disabled = gift;
    shopLabel.textContent = gift ? 'Gift from' : 'Where bought';
    view.querySelector('#bought-label').textContent = gift ? 'Date received' : 'Date bought';
    el.shop.placeholder = gift ? 'e.g. John, Christmas' : 'e.g. Hannants, eBay';
  };
  el.gift.addEventListener('change', updateGift);
  if (kit.gift) { el.price.value = '0'; el.price.disabled = true; }

  const priceLabel = view.querySelector('#price-label');
  // Wishlist kits haven't been bought yet: expected price, no date bought.
  // (Any date already entered is kept, just hidden.)
  const priceRow = view.querySelector('#price-row');
  const boughtWrap = view.querySelector('#bought-wrap');
  form.querySelectorAll('input[name=status]').forEach(r => r.addEventListener('change', () => {
    if (!r.checked) return;
    const wish = r.value === 'wishlist';
    priceLabel.textContent = wish ? 'Expected price (£)' : 'Price paid (£)';
    boughtWrap.hidden = wish;
    priceRow.classList.toggle('single', wish);
  }));

  // Started shows for In progress and Done; Finished for Done only.
  // Moving a kit back to Stash/Wishlist hides the dates but keeps them.
  const datesBox = view.querySelector('#dates');
  const startedWrap = view.querySelector('#started-wrap');
  const finishedWrap = view.querySelector('#finished-wrap');
  const buildTimeEl = view.querySelector('#build-time');
  const updateDates = fillToday => {
    const status = (form.querySelector('input[name=status]:checked') || {}).value;
    const showStart = status === 'building' || status === 'done';
    const showFinish = status === 'done';
    if (fillToday && status === 'building' && !el.started.value) el.started.value = today();
    if (fillToday && status === 'done' && !el.finished.value) el.finished.value = today();
    datesBox.hidden = !showStart;
    startedWrap.hidden = !showStart;
    finishedWrap.hidden = !showFinish;
    const t = showFinish && buildTime(el.started.value, el.finished.value);
    buildTimeEl.hidden = !t;
    buildTimeEl.textContent = t ? `Built in ${t}` : '';
  };
  form.querySelectorAll('input[name=status]').forEach(r => r.addEventListener('change', () => updateDates(true)));
  el.started.addEventListener('change', () => updateDates(false));
  el.finished.addEventListener('change', () => updateDates(false));
  updateDates(false);

  const photoBox = view.querySelector('#photo-box');

  view.querySelector('#photo-input').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    photoBox.innerHTML = '<span>Processing…</span>';
    try {
      photo = await resizeImage(file);
      photoBox.innerHTML = `<img src="${photoUrl(photo)}" alt="Box art">`;
    } catch (err) {
      photoBox.innerHTML = `<span>${esc(err.message)}</span>`;
    }
  });

  const removeBtn = view.querySelector('#photo-remove');
  if (removeBtn) removeBtn.addEventListener('click', () => {
    photo = null;
    photoBox.innerHTML = '<span>Add box photo</span>';
    removeBtn.remove();
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(form);
    const now = Date.now();
    await put('kits', {
      ...kit,
      name: f.get('name').trim(),
      manufacturer: pickValue('manufacturer'),
      type: pickValue('type'),
      scale: pickValue('scale'),
      kitNumber: f.get('kitNumber').trim(),
      gift: el.gift.checked,
      price: el.gift.checked ? 0 : toPrice(el.price.value),
      shop: el.shop.value.trim(),
      bought: el.bought.value || '',
      parts: readParts(),
      status: f.get('status') || 'stash',
      started: el.started.value || '',
      finished: el.finished.value || '',
      notes: f.get('notes').trim(),
      photo: await photoToStore(photo),
      created: kit.created || now,
      updated: now,
    });
    location.hash = '#/kits';
  });

  const del = view.querySelector('#delete-kit');
  if (del) del.addEventListener('click', async () => {
    if (!confirm(`Delete "${kit.name || 'this kit'}"${logCount ? ' and its build log' : ''}? This can't be undone.`)) return;
    await remove('kits', kit.id);
    await removeKitLog(kit.id);
    location.hash = '#/kits';
  });

  return { title: isNew ? 'Add kit' : 'Edit kit' };
}
