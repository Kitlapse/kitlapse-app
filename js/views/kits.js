import { getAll, get, put, remove, newId } from '../db.js';
import { esc, resizeImage, photoUrl } from '../util.js';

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
      (!q || [k.name, k.manufacturer, k.type, k.scale, k.kitNumber, k.notes].some(v => (v || '').toLowerCase().includes(q))));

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
            <div class="item-sub">${esc([k.manufacturer, k.type, k.scale, k.kitNumber && '#' + k.kitNumber].filter(Boolean).join(' · '))}</div>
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
    ? { id: newId(), name: '', manufacturer: '', scale: '', kitNumber: '', type: '', status: 'stash', started: '', finished: '', notes: '', photo: null }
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
  let photo = kit.photo || null;

  view.innerHTML = `
    <form class="form" id="kit-form" autocomplete="off">
      <label class="photo-pick">
        <input type="file" accept="image/*" id="photo-input" hidden>
        <div id="photo-box">${photo ? `<img src="${photoUrl(photo)}" alt="Box art">` : `<span>Add box photo</span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link-btn" id="photo-remove">Remove photo</button>` : ''}

      <label>Name<input name="name" required value="${esc(kit.name)}" placeholder="e.g. Spitfire Mk.IXc"></label>
      ${pick('manufacturer', 'Manufacturer', makers, 'New manufacturer', "Type the maker's name")}
      ${pick('type', 'Type', types, 'New type', 'e.g. Trucks')}
      <div class="two">
        <div class="col"><label>Kit number<input name="kitNumber" value="${esc(kit.kitNumber)}" placeholder="e.g. 82163"></label></div>
        <div class="col">${pick('scale', 'Scale', scales, 'Other scale', 'e.g. 1/9')}</div>
      </div>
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
