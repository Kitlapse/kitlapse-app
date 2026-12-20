import { getMeta, setMeta, requestPersistence, count } from './db.js';
import { esc, releasePhotoUrls } from './util.js';
import { createBackup, readBackupFile, restoreBackup, saveFile, formatSize } from './backup.js';
import * as sync from './sync.js';
import * as kits from './views/kits.js';
import * as paints from './views/paints.js';
import * as costs from './views/costs.js';
import * as tools from './views/tools.js';
import * as buildlog from './views/buildlog.js';
import * as links from './views/links.js';

export const APP_VERSION = '0.9.7';

const view = document.getElementById('view');
const title = document.getElementById('page-title');
const logo = document.getElementById('brand-logo');

// Each route: tab it belongs to, title, and a render(view, param) function.
// render may return { title } to override the title (e.g. "Edit kit").
const routes = {
  kits:   { title: 'Kits', render: (v, id) => id ? kits.renderForm(v, id) : kits.renderList(v) },
  paints: { title: 'Paints', render: (v, id) => id ? paints.renderForm(v, id) : paints.renderList(v) },
  tools:  { title: 'Tools', render: (v, id) => id ? tools.renderForm(v, id) : tools.renderList(v) },
  costs:  { title: 'Costs', render: (v, key) => costs.render(v, key) },
  links:  { title: 'Links', render: v => links.render(v) },
  // Build log belongs to a kit, so the Kits tab stays highlighted.
  log:    { tab: 'kits', title: 'Build log', render: (v, kitId, entryId) => entryId ? buildlog.renderEntry(v, kitId, entryId) : buildlog.renderLog(v, kitId) },
  settings: { title: 'Settings', render: renderSettings },
};

async function renderSettings(v) {
  const opens = (await getMeta('openCount')) || 0;
  const firstOpened = await getMeta('firstOpened');
  const persisted = navigator.storage && navigator.storage.persisted
    ? await navigator.storage.persisted() : null;
  const standalone = window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const kitCount = await count('kits');
  const paintCount = await count('paints');
  const toolCount = await count('tools');
  const logCount = await count('buildlog');
  const logPhotoCount = await count('logphotos');
  const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  const mb = b => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`;

  const yesNo = (val, yes, no) => val ? `<span class="ok">${yes}</span>` : `<span class="bad">${no}</span>`;

  v.innerHTML = `
    <section class="card">
      <h2>Storage check</h2>
      <div class="row"><span class="label">Times opened</span><span>${opens}</span></div>
      <div class="row"><span class="label">First opened</span><span>${firstOpened ? new Date(firstOpened).toLocaleString('en-GB') : '-'}</span></div>
      <div class="row"><span class="label">Kits stored</span><span>${kitCount}</span></div>
      <div class="row"><span class="label">Paints stored</span><span>${paintCount}</span></div>
      <div class="row"><span class="label">Tools stored</span><span>${toolCount}</span></div>
      <div class="row"><span class="label">Build log entries</span><span>${logCount} (${logPhotoCount} photo${logPhotoCount === 1 ? '' : 's'})</span></div>
      ${est && est.usage != null ? `<div class="row"><span class="label">Space used</span><span>${mb(est.usage)}${est.quota ? ` of ${mb(est.quota)}` : ''}</span></div>` : ''}
      <div class="row"><span class="label">Protected storage</span><span>${persisted === null ? 'Not supported' : yesNo(persisted, 'Yes', 'No')}</span></div>
      <p class="small">"Times opened" should go up by one each time you close and reopen the app. If it does, data is being saved on your phone.</p>
    </section>
    <section class="card">
      <h2>App</h2>
      <div class="row"><span class="label">Running from home screen</span><span>${yesNo(standalone, 'Yes', 'No, in browser')}</span></div>
      <div class="row"><span class="label">Version</span><span>${APP_VERSION}</span></div>
    </section>
    <section class="card" id="sync-card"></section>
    <section class="card">
      <h2>Intro</h2>
      <label class="switch-row"><span>Play KITLAPSE intro when the app opens</span>
        <input type="checkbox" id="intro-toggle" ${localStorage.getItem('introOff') === '1' ? '' : 'checked'}></label>
    </section>
    <section class="card" id="backup-card">
      <h2>Backup</h2>
      <div class="row"><span class="label">Last backup</span><span id="backup-last">${lastBackupText()}</span></div>
      <p class="small">Saves everything, photos included, as one file. On iPhone choose <b>Save to Files</b> and pick iCloud Drive, so it's safe if the phone or app is lost.</p>
      <button class="btn wide" id="backup-make">Create backup</button>
      <div id="backup-ready" hidden>
        <p class="small" id="backup-info"></p>
        <button class="btn wide" id="backup-save">Save backup file</button>
      </div>
    </section>
    <section class="card">
      <h2>Restore</h2>
      <p class="small">Replaces everything in the app with a backup file. Anything added since that backup will be lost.</p>
      <label class="btn wide danger">Restore from backup…
        <input type="file" id="restore-file" accept=".json,application/json" hidden></label>
      <p class="small" id="restore-info"></p>
    </section>`;
  v.querySelector('#intro-toggle').addEventListener('change', e => {
    if (e.target.checked) localStorage.removeItem('introOff');
    else localStorage.setItem('introOff', '1');
  });
  wireBackup(v);
  renderSyncCard(v.querySelector('#sync-card'));
}

// ---------- Sync with GitHub (Settings card) ----------

function when(iso) {
  return iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
}

function syncStatusHtml() {
  const st = sync.getStatus();
  const cls = !st ? '' : st.state === 'error' ? 'bad' : st.state === 'ok' ? 'ok' : '';
  return `
    <div class="row"><span class="label">Status</span><span class="${cls}" id="sync-state">${esc(st ? st.message : 'Not synced yet')}</span></div>
    <div class="row"><span class="label">Last synced</span><span>${esc(when(sync.lastSyncTime()))}</span></div>
    <div class="row"><span class="label">Changes waiting</span><span>${sync.hasUnsentChanges() ? 'Yes' : 'None'}</span></div>`;
}

function renderSyncCard(card, note = '') {
  if (!card || !card.isConnected) return;
  if (!sync.isConfigured()) {
    card.innerHTML = `
      <h2>Sync with GitHub</h2>
      <p class="small">Keeps your data the same on iPhone, iPad and in a browser, using your private GitHub repo. Paste the access token on each device once. It stays on this device only.</p>
      <form class="form" id="sync-form" autocomplete="off">
        <label>Repo<input id="sync-repo" value="${esc(sync.getRepo())}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
        <label>Access token<input id="sync-token" type="password" placeholder="github_pat_…" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
        <button class="btn wide" id="sync-connect">Connect</button>
      </form>
      <p class="small" id="sync-note">${esc(note)}</p>`;
    const form = card.querySelector('#sync-form');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const repo = card.querySelector('#sync-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
      const token = card.querySelector('#sync-token').value.trim();
      const noteEl = card.querySelector('#sync-note');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { noteEl.textContent = 'Enter the repo as owner/name, e.g. Kitlapse/kitlapse-data.'; return; }
      if (!token) { noteEl.textContent = 'Paste the access token first.'; return; }
      const btn = card.querySelector('#sync-connect');
      btn.disabled = true; btn.textContent = 'Checking…';
      try {
        const branch = await sync.testConnection(repo, token);
        sync.connect(repo, token, branch);
        renderSyncCard(card);
        runSync(card, 'manual');
      } catch (err) {
        noteEl.textContent = err.message === 'offline' ? 'No connection. Try again when you have signal.' : (err.message || String(err));
        btn.disabled = false; btn.textContent = 'Connect';
      }
    });
    return;
  }
  card.innerHTML = `
    <h2>Sync with GitHub</h2>
    <div class="row"><span class="label">Repo</span><span>${esc(sync.getRepo())}</span></div>
    ${syncStatusHtml()}
    <div id="sync-choice" hidden></div>
    <button class="btn wide" id="sync-now">Sync now</button>
    <p class="small" id="sync-note">${esc(note)}</p>
    <p class="small">Syncs when the app opens, when you come back to it, and a few seconds after each change. Changes from different devices are combined; if the same item was changed on two devices, the most recent change wins. GitHub keeps every past version.</p>
    <button class="link-btn" id="sync-off">Disconnect this device</button>`;
  card.querySelector('#sync-now').addEventListener('click', () => runSync(card, 'manual'));
  card.querySelector('#sync-off').addEventListener('click', () => {
    if (!confirm('Stop syncing on this device and forget the token?\n\nYour data stays on this device and on GitHub.')) return;
    sync.disconnect();
    renderSyncCard(card, 'Disconnected. Paste the token again to reconnect.');
  });
  const st = sync.getStatus();
  if (st && st.state === 'choice') runSync(card, 'manual');
}

async function runSync(card, reason, choice) {
  const btn = card.querySelector('#sync-now');
  const noteEl = card.querySelector('#sync-note');
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }
  try {
    const r = await sync.syncNow(reason, { choice, onProgress: t => { if (noteEl) noteEl.textContent = t; } });
    if (r.needsChoice) { showSyncChoice(card, r.remote); return; }
    renderSyncCard(card, r.pulled ? 'This device now has the latest data from GitHub.' : '');
  } catch (e) {
    renderSyncCard(card);
  }
}

// First sync on a device that already has data, when GitHub has data too.
function showSyncChoice(card, remote) {
  const box = card.querySelector('#sync-choice');
  const btn = card.querySelector('#sync-now');
  if (btn) btn.hidden = true;
  box.hidden = false;
  box.innerHTML = `
    <p class="small"><b>GitHub already has Kitlapse data</b>, saved ${esc(when(remote.savedAt))} from ${esc(remote.device || 'another device')}. This device has data too. Which should be kept?</p>
    <button class="btn wide" id="sync-use-remote">Use GitHub's data on this device</button>
    <p class="small">Replaces what's on this device with the data from GitHub.</p>
    <button class="btn wide danger" id="sync-use-local">Replace GitHub's data with this device's</button>
    <p class="small">GitHub keeps the old version in its history.</p>`;
  box.querySelector('#sync-use-remote').addEventListener('click', () => {
    if (confirm('Replace everything on this device with the data from GitHub?')) runSync(card, 'manual', 'remote');
  });
  box.querySelector('#sync-use-local').addEventListener('click', () => {
    if (confirm('Replace the data on GitHub with this device\'s data?')) runSync(card, 'manual', 'local');
  });
}

const STORE_LABELS = { kits: ['kit', 'kits'], paints: ['paint', 'paints'], tools: ['tool', 'tools'], buildlog: ['build log entry', 'build log entries'], logphotos: ['build log photo', 'build log photos'] };
const HIDDEN_STORES = ['meta', 'parts'];

function countsText(counts) {
  return Object.entries(counts)
    .filter(([n]) => !HIDDEN_STORES.includes(n))
    .map(([n, c]) => `${c} ${(STORE_LABELS[n] || [n, n])[c === 1 ? 0 : 1]}`).join(', ');
}

function lastBackupText() {
  const t = localStorage.getItem('lastBackup');
  if (!t) return '<span class="bad">Never</span>';
  return new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

function wireBackup(v) {
  let backup = null;
  const makeBtn = v.querySelector('#backup-make');
  const ready = v.querySelector('#backup-ready');
  const info = v.querySelector('#backup-info');

  // Step 1 builds the file; step 2 is a separate tap so iPhone allows the share sheet.
  makeBtn.addEventListener('click', async () => {
    makeBtn.disabled = true;
    makeBtn.textContent = 'Preparing…';
    try {
      backup = await createBackup(APP_VERSION);
      info.innerHTML = `Ready: ${esc(countsText(backup.counts))}, ${backup.photos} photo${backup.photos === 1 ? '' : 's'} (${formatSize(backup.bytes)}).`;
      ready.hidden = false;
      makeBtn.hidden = true;
    } catch (e) {
      alert('Backup failed: ' + (e.message || e));
      makeBtn.disabled = false;
      makeBtn.textContent = 'Create backup';
    }
  });

  v.querySelector('#backup-save').addEventListener('click', async () => {
    if (!backup) return;
    const how = await saveFile(backup.text, backup.fileName);
    if (how === 'cancelled') return;
    localStorage.setItem('lastBackup', new Date().toISOString());
    v.querySelector('#backup-last').innerHTML = lastBackupText();
    info.innerHTML = how === 'shared'
      ? `Saved as ${esc(backup.fileName)}. Check it's in iCloud Drive in the Files app.`
      : `Downloaded as ${esc(backup.fileName)}.`;
  });

  const fileInput = v.querySelector('#restore-file');
  const rInfo = v.querySelector('#restore-info');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const { data, counts } = await readBackupFile(file);
      const when = data.created ? new Date(data.created).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown date';
      const ok = confirm(`Restore backup from ${when}?\n\nIt holds ${countsText(counts)}.\n\nEverything currently in the app will be replaced.`);
      if (!ok) return;
      rInfo.textContent = 'Restoring…';
      const { skipped } = await restoreBackup(data);
      sync.markLocalEdit(); // the restored data is the newest save
      alert('Restore complete.' + (skipped.length ? `\n\nSkipped (needs a newer app): ${skipped.join(', ')}` : ''));
      location.hash = '#/kits';
      location.reload();
    } catch (e) {
      rInfo.textContent = '';
      alert(e.message || String(e));
    }
  });
}

async function render() {
  const [key, param, param2] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const route = routes[key] || routes.kits;
  const tab = route.tab || (routes[key] ? key : 'kits');

  releasePhotoUrls();
  document.querySelectorAll('.tabbar a').forEach(a =>
    a.classList.toggle('active', a.dataset.tab === tab));

  const result = await route.render(view, param, param2);
  const pageTitle = (result && result.title) || route.title;
  title.textContent = pageTitle;
  // The KITLAPSE logo shows top left on every page (Paul, 2026-12-18);
  // the page name stays in the browser tab title only.
  logo.hidden = false;
  title.hidden = true;
  document.title = `${pageTitle} · Kitlapse`;
  view.scrollTop = 0;
}

document.getElementById('settings-btn').addEventListener('click', () => {
  location.hash = location.hash === '#/settings' ? '#/kits' : '#/settings';
});
window.addEventListener('hashchange', () => render().catch(showError));

function showError(err) {
  view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(err.message || err)}</p></div>`;
}

// Intro video shown over the app while it loads. It goes away when the video
// ends, when tapped, or after 7 seconds if the video can't play (e.g. offline).
function setupSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return;
  const video = splash.querySelector('video');
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 450);
  };
  // Play the 6 s animation at double speed, so it lasts about 3 s.
  const SPEED = 2;
  const setSpeed = () => { video.defaultPlaybackRate = SPEED; video.playbackRate = SPEED; };
  setSpeed();
  video.addEventListener('loadedmetadata', setSpeed);
  video.addEventListener('play', setSpeed);

  // Tagline follows the video's own clock (in seconds of the original video),
  // so it only shows while the logo is on screen, however late playback starts.
  const tagline = splash.querySelector('.intro-tagline');
  const fade = t => t < 2.9 || t > 5.9 ? 0
    : t < 3.5 ? (t - 2.9) / 0.6
    : t < 5.2 ? 1
    : (5.9 - t) / 0.7;
  const tick = () => {
    if (gone) return;
    if (tagline) tagline.style.opacity = (0.75 * fade(video.currentTime)).toFixed(3);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  splash.addEventListener('click', close);
  video.addEventListener('ended', close);
  video.addEventListener('error', close);
  setTimeout(close, 5000);
  const p = video.play();
  if (p && p.catch) p.catch(close);
}

// ---- Black strip under the tab bar (iOS 26/27 home-screen apps) ----
// iOS reports the full screen height, but a page sized to 100% still stops
// short, leaving a black strip under the tab bar. As a home-screen app, size
// the page to the full screen height instead (confirmed on Paul's iPhone,
// iOS 27.2, 2026-12-17). In a normal browser tab nothing changes.
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
// screen.width/height don't swap when an iPad (or iPhone) is turned sideways,
// so work out the screen's height for the way it's held now. Only size the page
// to the screen when the app fills the screen's width; in iPad Split View,
// Slide Over or Stage Manager the window is smaller, so leave it to the browser.
function applyViewportFix() {
  const root = document.documentElement;
  const landscape = window.innerWidth > window.innerHeight;
  const long = Math.max(screen.width, screen.height), short = Math.min(screen.width, screen.height);
  const fullW = landscape ? long : short, fullH = landscape ? short : long;
  const on = isStandalone() && Math.abs(window.innerWidth - fullW) <= 2;
  root.classList.toggle('vp-fix', on);
  if (on) root.style.setProperty('--full-h', `${fullH}px`);
  else root.style.removeProperty('--full-h');
  localStorage.removeItem('fullFix'); // old Settings switch, no longer used
}

// iPhone: when the keyboard opens, iOS shifts the whole page up to keep the
// box you're typing in visible, and doesn't always shift it back when the
// keyboard closes, leaving the tab bar stranded with a gap under it. When
// typing ends (and no other box has taken over), put the page back.
function fixKeyboardShift() {
  const reset = () => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return; // moved to another box
    if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  };
  document.addEventListener('focusout', () => setTimeout(reset, 120));
  if (window.visualViewport) {
    let lastHeight = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => {
      const h = window.visualViewport.height;
      if (h > lastHeight) setTimeout(reset, 120); // keyboard went away
      lastHeight = h;
    });
  }
}

// Sync on open, on coming back to the app, and when the signal returns.
// After data arrives from another device, redraw the page unless a form is
// open (so nothing being typed is lost).
function startSync() {
  sync.setAppVersion(APP_VERSION);
  const quiet = reason => sync.syncNow(reason).catch(() => {});
  window.addEventListener('kitlapse-sync-applied', () => {
    const [key, param] = location.hash.replace(/^#\/?/, '').split('/');
    const editing = param && ['kits', 'paints', 'tools'].includes(key) || (key === 'log' && location.hash.split('/').length > 3);
    if (key !== 'settings' && !editing) render().catch(showError);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') quiet('resume');
    else if (sync.hasUnsentChanges()) quiet('hide'); // send before iOS pauses the app
  });
  window.addEventListener('online', () => quiet('online'));
  quiet('open');
}

async function start() {
  applyViewportFix();
  window.addEventListener('resize', applyViewportFix);
  window.addEventListener('orientationchange', () => setTimeout(applyViewportFix, 300));
  fixKeyboardShift();
  setupSplash();
  // Count app opens, so we can confirm storage survives closing the app.
  await setMeta('openCount', ((await getMeta('openCount')) || 0) + 1);
  if (!(await getMeta('firstOpened'))) await setMeta('firstOpened', Date.now());
  requestPersistence().catch(() => {});
  await render();
  startSync();

  if ('serviceWorker' in navigator) {
    // When a new version has been installed, reload once so it shows straight away.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .catch(err => { console.warn('Offline support unavailable', err); return null; });
    // iPhone keeps home screen apps paused in the background, so also look for
    // updates whenever the app is brought back to the front.
    if (reg) document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }
}

start().catch(showError);
