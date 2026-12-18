// Build log: dated entries of notes and photos for each kit.
//   #/log/<kitId>                 the kit's log, newest entry first
//   #/log/<kitId>/<entryId|new>   add or edit an entry
// Full-size photos live in the 'logphotos' store and only load when one is
// opened; the log page shows the small thumbnails kept on each entry.
import { get, getAllBy, writeAll, newId } from '../db.js';
import { esc, photoUrl, shrinkLogPhoto } from '../util.js';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const longDate = s => toDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
// "Day 12" counted from the kit's Started date (day 1 = the day it was started).
const dayNo = (kit, date) => {
  if (!kit.started || !date) return '';
  const n = Math.round((toDate(date) - toDate(kit.started)) / 86400000) + 1;
  return n >= 1 ? `Day ${n}` : '';
};
const sortEntries = list => list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
const photoWord = n => `${n} photo${n === 1 ? '' : 's'}`;

function notFound(view) {
  view.innerHTML = `<div class="empty"><h2>Kit not found</h2><p><a href="#/kits">Back to kits</a></p></div>`;
  return { title: 'Build log' };
}

// ---------- The log ----------

export async function renderLog(view, kitId) {
  const kit = await get('kits', kitId);
  if (!kit) return notFound(view);
  const entries = sortEntries(await getAllBy('buildlog', 'kitId', kitId));
  const photoCount = entries.reduce((n, e) => n + (e.photos || []).length, 0);
  const kitHref = `#/kits/${encodeURIComponent(kit.id)}`;
  const base = `#/log/${encodeURIComponent(kit.id)}`;

  view.innerHTML = `
    <a class="link-btn back" href="${kitHref}">‹ ${esc(kit.name || 'Kit')}</a>
    <div class="log-head">
      <h2>Build log</h2>
      <span>${entries.length ? `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} · ${photoWord(photoCount)}` : ''}</span>
    </div>
    ${entries.length ? '' : `<div class="empty"><h2>No entries yet</h2><p>Tap + to add today's progress, with photos and notes.</p></div>`}
    <ol class="log">
      ${entries.map(e => `
        <li class="log-entry">
          <a class="log-date" href="${base}/${encodeURIComponent(e.id)}">
            <span>${esc(longDate(e.date))}</span>
            <span class="log-day">${esc(dayNo(kit, e.date))}</span>
            <span class="log-edit">Edit</span>
          </a>
          ${e.text ? `<p class="log-text">${esc(e.text)}</p>` : ''}
          ${(e.photos || []).length ? `<div class="log-photos">
            ${e.photos.map((p, i) => `<button type="button" class="log-thumb" data-entry="${esc(e.id)}" data-i="${i}"><img src="${photoUrl(p.thumb)}" alt="Photo ${i + 1}" loading="lazy"></button>`).join('')}
          </div>` : ''}
        </li>`).join('')}
    </ol>
    <a class="fab" href="${base}/new" aria-label="Add entry">+</a>`;

  view.querySelectorAll('.log-thumb').forEach(btn => btn.addEventListener('click', () => {
    const entry = entries.find(e => e.id === btn.dataset.entry);
    openViewer(entry.photos.map(p => p.id), +btn.dataset.i, longDate(entry.date));
  }));
  return { title: 'Build log' };
}

// ---------- Full-screen photo viewer ----------
// Swipe or tap the arrows to move between an entry's photos.
// Press and hold the photo to save or share it (iPhone's own menu).
async function openViewer(ids, start, caption) {
  const box = document.createElement('div');
  box.className = 'viewer';
  box.innerHTML = `
    <button type="button" class="viewer-close" aria-label="Close">✕</button>
    <img alt="">
    <button type="button" class="viewer-nav prev" aria-label="Previous">‹</button>
    <button type="button" class="viewer-nav next" aria-label="Next">›</button>
    <div class="viewer-cap"></div>`;
  document.body.append(box);
  const img = box.querySelector('img');
  const cap = box.querySelector('.viewer-cap');
  let i = start, url = '';
  const show = async () => {
    box.querySelector('.prev').hidden = i === 0;
    box.querySelector('.next').hidden = i === ids.length - 1;
    cap.textContent = `${caption}${ids.length > 1 ? ` · ${i + 1} of ${ids.length}` : ''}`;
    const rec = await get('logphotos', ids[i]);
    if (url) URL.revokeObjectURL(url);
    url = rec ? URL.createObjectURL(new Blob([rec.data], { type: rec.type || 'image/jpeg' })) : '';
    img.src = url;
    img.alt = rec ? `Photo ${i + 1}` : 'Photo missing';
  };
  const go = d => { const n = i + d; if (n >= 0 && n < ids.length) { i = n; show(); } };
  const close = () => {
    if (url) URL.revokeObjectURL(url);
    box.remove();
    window.removeEventListener('hashchange', close);
  };
  box.querySelector('.viewer-close').addEventListener('click', close);
  box.querySelector('.prev').addEventListener('click', () => go(-1));
  box.querySelector('.next').addEventListener('click', () => go(1));
  let x0 = null;
  box.addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  box.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
    x0 = null;
  });
  window.addEventListener('hashchange', close);
  show();
}

// ---------- Add / edit an entry ----------

export async function renderEntry(view, kitId, entryId) {
  const kit = await get('kits', kitId);
  if (!kit) return notFound(view);
  const isNew = entryId === 'new';
  const entry = isNew
    ? { id: newId(), kitId, date: today(), text: '', photos: [] }
    : await get('buildlog', entryId);
  const back = `#/log/${encodeURIComponent(kitId)}`;
  if (!entry || entry.kitId !== kitId) {
    view.innerHTML = `<div class="empty"><h2>Entry not found</h2><p><a href="${back}">Back to build log</a></p></div>`;
    return { title: 'Build log' };
  }

  // Photos on the form: ones already saved ({ id, thumb }) and new ones
  // ({ id, thumb, full }) that are written when the entry is saved.
  let photos = (entry.photos || []).map(p => ({ ...p }));
  let busy = 0;

  view.innerHTML = `
    <a class="link-btn back" href="${back}">‹ ${esc(kit.name || 'Kit')} build log</a>
    <form class="form" id="entry-form" autocomplete="off">
      <label>Date<input type="date" name="date" required value="${esc(entry.date)}"></label>
      <label>Notes<textarea name="text" rows="5" placeholder="What did you do today? Paints, problems, next steps…">${esc(entry.text)}</textarea></label>
      <section class="parts">
        <div class="parts-head"><span>Photos</span><span id="photo-count"></span></div>
        <div class="log-photos edit" id="entry-photos"></div>
        <label class="btn ghost wide add-photos">
          <input type="file" accept="image/*" multiple id="photo-input" hidden>+ Add photos
        </label>
        <p class="hint" id="photo-status" hidden></p>
      </section>
      <button class="btn wide" type="submit" id="save-entry">${isNew ? 'Add entry' : 'Save changes'}</button>
      ${isNew ? '' : `<button type="button" class="btn danger wide" id="delete-entry">Delete entry</button>`}
      <a class="link-btn center" href="${back}">Cancel</a>
    </form>`;

  const form = view.querySelector('#entry-form');
  const grid = view.querySelector('#entry-photos');
  const status = view.querySelector('#photo-status');
  const saveBtn = view.querySelector('#save-entry');

  const draw = () => {
    grid.innerHTML = photos.map((p, i) => `
      <div class="log-thumb">
        <img src="${photoUrl(p.thumb)}" alt="Photo ${i + 1}">
        <button type="button" class="photo-x" data-i="${i}" aria-label="Remove photo">✕</button>
      </div>`).join('');
    view.querySelector('#photo-count').textContent = photos.length ? photoWord(photos.length) : '';
    grid.querySelectorAll('.photo-x').forEach(b => b.addEventListener('click', () => {
      photos.splice(+b.dataset.i, 1);
      draw();
    }));
  };
  draw();

  // Photos are shrunk one at a time, so a big batch doesn't run the phone out of memory.
  view.querySelector('#photo-input').addEventListener('change', async e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    busy++;
    saveBtn.disabled = true;
    status.hidden = false;
    let failed = 0;
    for (let n = 0; n < files.length; n++) {
      status.textContent = `Preparing photo ${n + 1} of ${files.length}…`;
      try {
        const { full, thumb } = await shrinkLogPhoto(files[n]);
        photos.push({ id: newId(), thumb, full });
        draw();
      } catch { failed++; }
    }
    busy--;
    saveBtn.disabled = busy > 0;
    status.textContent = failed ? `${failed} photo${failed === 1 ? '' : 's'} couldn't be read.` : '';
    status.hidden = !failed;
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const now = Date.now();
    const keep = new Set(photos.map(p => p.id));
    const removed = (entry.photos || []).filter(p => !keep.has(p.id)).map(p => p.id);
    const record = {
      ...entry,
      date: form.elements.date.value || today(),
      text: form.elements.text.value.trim(),
      photos: photos.map(p => ({ id: p.id, thumb: p.thumb })),
      created: entry.created || now,
      updated: now,
    };
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      await writeAll(['buildlog', 'logphotos'], s => {
        s.buildlog.put(record);
        for (const p of photos) if (p.full) {
          s.logphotos.put({ id: p.id, kitId, entryId: entry.id, type: p.full.type, data: p.full.data });
        }
        for (const id of removed) s.logphotos.delete(id);
      });
      location.hash = back;
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = isNew ? 'Add entry' : 'Save changes';
      status.hidden = false;
      status.textContent = `Not saved: ${err && err.name === 'QuotaExceededError' ? 'the phone is out of space for the app' : (err && err.message) || err}`;
    }
  });

  const del = view.querySelector('#delete-entry');
  if (del) del.addEventListener('click', async () => {
    if (!confirm(`Delete this entry${(entry.photos || []).length ? ` and its ${photoWord(entry.photos.length)}` : ''}? This can't be undone.`)) return;
    await writeAll(['buildlog', 'logphotos'], s => {
      s.buildlog.delete(entry.id);
      for (const p of entry.photos || []) s.logphotos.delete(p.id);
    });
    location.hash = back;
  });

  return { title: isNew ? 'New entry' : 'Edit entry' };
}
