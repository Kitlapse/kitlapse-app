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

// Makers always offered in the dropdown; any others you've used are added.
const MAKERS = ['Alpha Models', 'Aoshima', 'Beemax', 'Heller', 'Italeri', 'Tamiya'];
const OTHER = '__other';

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
            ${dateLine(k) ? `<div class="item-sub item-date">${esc(dateLine(k))}</div>` : ''}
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
    ? { id: newId(), name: '', manufacturer: '', scale: '', kitNumber: '', status: 'stash', started: '', finished: '', notes: '', photo: null }
    : await get('kits', id);

  if (!kit) {
    view.innerHTML = `<div class="empty"><h2>Kit not found</h2><p><a href="#/kits">Back to kits</a></p></div>`;
    return { title: 'Kit' };
  }

  // Manufacturers you've already used, offered as suggestions.
  const used = (await getAll('kits')).map(k => k.manufacturer).filter(Boolean);
  const makers = [...new Set([...MAKERS, ...used, kit.manufacturer].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' }));
  let photo = kit.photo || null;

  view.innerHTML = `
    <form class="form" id="kit-form" autocomplete="off">
      <label class="photo-pick">
        <input type="file" accept="image/*" id="photo-input" hidden>
        <div id="photo-box">${photo ? `<img src="${photoUrl(photo)}" alt="Box art">` : `<span>Add box photo</span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link-btn" id="photo-remove">Remove photo</button>` : ''}

      <label>Name<input name="name" required value="${esc(kit.name)}" placeholder="e.g. Spitfire Mk.IXc"></label>
      <label>Manufacturer<select name="makerPick">
          <option value="">Choose…</option>
          ${makers.map(m => `<option value="${esc(m)}" ${m === kit.manufacturer ? 'selected' : ''}>${esc(m)}</option>`).join('')}
          <option value="${OTHER}">Other…</option>
        </select></label>
      <label id="maker-other" hidden>New manufacturer<input name="makerOther" placeholder="Type the maker's name"></label>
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
      <div class="two" id="dates">
        <label id="started-wrap">Started<input type="date" name="started" value="${esc(kit.started || '')}"></label>
        <label id="finished-wrap">Finished<input type="date" name="finished" value="${esc(kit.finished || '')}"></label>
      </div>
      <p class="hint" id="build-time" hidden></p>
      <label>Notes<textarea name="notes" rows="3" placeholder="Anything worth remembering">${esc(kit.notes)}</textarea></label>

      <button class="btn wide" type="submit">${isNew ? 'Add kit' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-kit">Delete kit</button>`}
      <a class="link-btn center" href="#/kits">Cancel</a>
    </form>`;

  const form = view.querySelector('#kit-form');

  // Tamiya lookup: opens Tamiya's own site search with the kit number,
  // or the name if there's no number. Shown when the maker is Tamiya or blank.
  const el = form.elements;
  const makerOther = view.querySelector('#maker-other');
  const makerValue = () => el.makerPick.value === OTHER ? el.makerOther.value.trim() : el.makerPick.value;
  el.makerPick.addEventListener('change', () => {
    makerOther.hidden = el.makerPick.value !== OTHER;
    if (!makerOther.hidden) el.makerOther.focus();
    updateLookup();
  });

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

  const lookup = view.querySelector('#tamiya-lookup');
  const updateLookup = () => {
    const maker = makerValue().toLowerCase();
    const q = form.elements.kitNumber.value.trim() || form.elements.name.value.trim();
    lookup.hidden = !q || (maker && !maker.includes('tamiya'));
    lookup.href = TAMIYA_SEARCH + encodeURIComponent(q);
  };
  ['makerOther', 'kitNumber', 'name'].forEach(n => el[n].addEventListener('input', updateLookup));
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
      manufacturer: makerValue(),
      scale: f.get('scale').trim(),
      kitNumber: f.get('kitNumber').trim(),
      status: f.get('status') || 'stash',
      started: el.started.value || '',
      finished: el.finished.value || '',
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
