import { getAll, get, put, remove, newId } from '../db.js';
import { esc, resizeImage, photoUrl } from '../util.js';

export const STATUSES = [
  { id: 'stash',    label: 'Stash' },
  { id: 'building', label: 'In progress' },
  { id: 'done',     label: 'Done' },
  { id: 'wishlist', label: 'Wishlist' },
];
const statusLabel = id => (STATUSES.find(s => s.id === id) || STATUSES[0]).label;

const SCALES = ['1/24', '1/32', '1/35', '1/48', '1/72', '1/144', '1/350', '1/700', '1/12', '1/16', '1/20', '1/25'];

const TAMIYA_SEARCH = 'https://www.tamiya.com/english/search_result.html?search_language=english&q=';

// Remember the search and filter while moving between pages.
const listState = { q: '', status: 'all' };

// ---------- List ----------

export async function renderList(view) {
  const kits = await getAll('kits');
  kits.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'en-GB', { sensitivity: 'base' }));

  const counts = { all: kits.length };
  for (const s of STATUSES) counts[s.id] = kits.filter(k => k.status === s.id).length;

  view.innerHTML = `
    <div class="search">
      <input type="search" id="kit-search" placeholder="Search name, maker, scale, kit no." value="${esc(listState.q)}" autocomplete="off">
    </div>
    <div class="chips" role="tablist">
      ${[{ id: 'all', label: 'All' }, ...STATUSES].map(s => `
        <button class="chip ${listState.status === s.id ? 'on' : ''}" data-status="${s.id}">
          ${esc(s.label)} <span>${counts[s.id]}</span>
        </button>`).join('')}
    </div>
    <ul class="list" id="kit-list"></ul>
    <a class="fab" href="#/kits/new" aria-label="Add kit">+</a>`;

  const listEl = view.querySelector('#kit-list');

  const draw = () => {
    const q = listState.q.trim().toLowerCase();
    const shown = kits.filter(k =>
      (listState.status === 'all' || k.status === listState.status) &&
      (!q || [k.name, k.manufacturer, k.scale, k.kitNumber, k.notes].some(v => (v || '').toLowerCase().includes(q))));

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
            <div class="item-title">${esc(k.name || 'Untitled kit')}</div>
            <div class="item-sub">${esc([k.manufacturer, k.scale, k.kitNumber && '#' + k.kitNumber].filter(Boolean).join(' · '))}</div>
          </div>
          <span class="badge s-${esc(k.status)}">${esc(statusLabel(k.status))}</span>
        </a>
      </li>`).join('');
  };
  draw();

  view.querySelector('#kit-search').addEventListener('input', e => { listState.q = e.target.value; draw(); });
  view.querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    listState.status = btn.dataset.status;
    view.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b === btn));
    draw();
  }));
}

// ---------- Add / edit ----------

export async function renderForm(view, id) {
  const isNew = id === 'new';
  const kit = isNew
    ? { id: newId(), name: '', manufacturer: '', scale: '', kitNumber: '', status: 'stash', notes: '', photo: null }
    : await get('kits', id);

  if (!kit) {
    view.innerHTML = `<div class="empty"><h2>Kit not found</h2><p><a href="#/kits">Back to kits</a></p></div>`;
    return { title: 'Kit' };
  }

  // Manufacturers you've already used, offered as suggestions.
  const makers = [...new Set((await getAll('kits')).map(k => k.manufacturer).filter(Boolean))].sort();
  let photo = kit.photo || null;

  view.innerHTML = `
    <form class="form" id="kit-form" autocomplete="off">
      <label class="photo-pick">
        <input type="file" accept="image/*" id="photo-input" hidden>
        <div id="photo-box">${photo ? `<img src="${photoUrl(photo)}" alt="Box art">` : `<span>Add box photo</span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link-btn" id="photo-remove">Remove photo</button>` : ''}

      <label>Name<input name="name" required value="${esc(kit.name)}" placeholder="e.g. Spitfire Mk.IXc"></label>
      <label>Manufacturer<input name="manufacturer" list="makers" value="${esc(kit.manufacturer)}" placeholder="e.g. Eduard">
        <datalist id="makers">${makers.map(m => `<option value="${esc(m)}">`).join('')}</datalist></label>
      <div class="two">
        <label>Scale<input name="scale" list="scales" value="${esc(kit.scale)}" placeholder="1/48" inputmode="text">
          <datalist id="scales">${SCALES.map(s => `<option value="${s}">`).join('')}</datalist></label>
        <label>Kit number<input name="kitNumber" value="${esc(kit.kitNumber)}" placeholder="e.g. 82163"></label>
      </div>
      <a class="link-btn" id="tamiya-lookup" target="_blank" rel="noopener" hidden>Look up on Tamiya ↗</a>
      <fieldset class="seg">
        <legend>Status</legend>
        ${STATUSES.map(s => `
          <label><input type="radio" name="status" value="${s.id}" ${kit.status === s.id ? 'checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}
      </fieldset>
      <label>Notes<textarea name="notes" rows="3" placeholder="Anything worth remembering">${esc(kit.notes)}</textarea></label>

      <button class="btn wide" type="submit">${isNew ? 'Add kit' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-kit">Delete kit</button>`}
      <a class="link-btn center" href="#/kits">Cancel</a>
    </form>`;

  const form = view.querySelector('#kit-form');

  // Tamiya lookup: opens Tamiya's own site search with the kit number,
  // or the name if there's no number. Shown when the maker is Tamiya or blank.
  const lookup = view.querySelector('#tamiya-lookup');
  const updateLookup = () => {
    const maker = form.elements.manufacturer.value.trim().toLowerCase();
    const q = form.elements.kitNumber.value.trim() || form.elements.name.value.trim();
    lookup.hidden = !q || (maker && !maker.includes('tamiya'));
    lookup.href = TAMIYA_SEARCH + encodeURIComponent(q);
  };
  ['manufacturer', 'kitNumber', 'name'].forEach(n => form.elements[n].addEventListener('input', updateLookup));
  updateLookup();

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
      manufacturer: f.get('manufacturer').trim(),
      scale: f.get('scale').trim(),
      kitNumber: f.get('kitNumber').trim(),
      status: f.get('status') || 'stash',
      notes: f.get('notes').trim(),
      photo,
      created: kit.created || now,
      updated: now,
    });
    location.hash = '#/kits';
  });

  const del = view.querySelector('#delete-kit');
  if (del) del.addEventListener('click', async () => {
    if (!confirm(`Delete "${kit.name || 'this kit'}"? This can't be undone.`)) return;
    await remove('kits', kit.id);
    location.hash = '#/kits';
  });

  return { title: isNew ? 'Add kit' : 'Edit kit' };
}
