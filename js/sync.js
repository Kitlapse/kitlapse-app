// Sync between devices through a private GitHub repo (e.g. Kitlapse/kitlapse-data).
//
// What's in the repo:
//   data.json        - every kit, paint, tool and build log entry, with each
//                      photo replaced by { $photo: '<sha-256 of its bytes>' }
//   photos/<hash>.jpg - one file per photo, named by its contents, so a photo
//                      is only ever uploaded once and devices share it
// Each sync is one commit, so GitHub keeps every past version as a history.
//
// Rules:
//   - The token and repo name stay on this device only (localStorage). They
//     are never put in backups or in the repo.
//   - Changes are merged item by item: a kit added on the iPhone and a paint
//     added on the iPad both survive. Only when the SAME item was changed on
//     two devices between syncs does the most recent save win.
//   - Without signal the app works as normal; changes wait and are sent on
//     the next sync (app opened, brought back to the front, or back online).
//   - The 'meta' store (open count etc.) and list filters stay per device.

import { openDb, onLocalChange, getMeta, setMeta } from './db.js';

const API = 'https://api.github.com';
const FORMAT = 'kitlapse-sync';
const FORMAT_VERSION = 1;
const DATA_FILE = 'data.json';
const PHOTO_DIR = 'photos/';
const LOCAL_STORES_SKIPPED = ['meta'];
// The data as it was at the last sync (photos as hashes), kept in the meta
// store so the next sync can tell what changed on each side.
const BASE_KEY = 'syncBase';

// localStorage keys; backup.js skips every key starting with 'sync'.
const K = {
  token: 'syncToken',
  repo: 'syncRepo',
  lastCommit: 'syncLastCommit', // commit this device last sent or received
  lastSync: 'syncLastSync',     // when that happened
  lastEdit: 'syncLastEdit',     // newest change on this device not yet sent
  status: 'syncStatus',         // last result, shown in Settings
};
export const DEFAULT_REPO = 'Kitlapse/kitlapse-data';

const ls = {
  get: k => localStorage.getItem(k),
  set: (k, v) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v),
};

export const isConfigured = () => !!(ls.get(K.token) && ls.get(K.repo));
export const getRepo = () => ls.get(K.repo) || DEFAULT_REPO;
export const lastSyncTime = () => ls.get(K.lastSync);
export const hasUnsentChanges = () => !!ls.get(K.lastEdit);
export function getStatus() {
  try { return JSON.parse(ls.get(K.status)) || null; } catch { return null; }
}
function setStatus(state, message) {
  const s = { state, message, at: new Date().toISOString() };
  ls.set(K.status, JSON.stringify(s));
  window.dispatchEvent(new CustomEvent('kitlapse-sync-status', { detail: s }));
}

// ---------- Local change tracking ----------

let pushTimer = null;
// Called by db.js after any change to kits, paints, tools or the build log.
export function markLocalEdit() {
  ls.set(K.lastEdit, new Date().toISOString());
  if (!isConfigured()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow('change').catch(() => {}), 4000);
}
onLocalChange(markLocalEdit);

// ---------- GitHub API ----------

class SyncError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function gh(path, { method = 'GET', body, raw = false } = {}) {
  const token = ls.get(K.token);
  let res;
  try {
    res = await fetch(API + path, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new SyncError('offline', 0);
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch { /* not JSON */ }
    if (res.status === 401) throw new SyncError('GitHub didn\'t accept the token. It may have expired: make a new one and paste it in again.', 401);
    if (res.status === 403 && /rate limit/i.test(msg)) throw new SyncError('GitHub is limiting requests for a while. It will try again later.', 403);
    if (res.status === 403) throw new SyncError('The token isn\'t allowed to change this repo. Check it has Contents: Read and write on it.', 403);
    if (res.status === 404) throw new SyncError('Repo not found. Check the name, and that the token was given access to it.', 404);
    if (res.status === 409 && /empty/i.test(msg)) throw new SyncError('The repo is empty. Add a README to it on GitHub first.', 409);
    throw new SyncError(`GitHub error ${res.status}${msg ? `: ${msg}` : ''}`, res.status);
  }
  if (raw) return res.arrayBuffer();
  return res.status === 204 ? null : res.json();
}

const repoPath = () => `/repos/${getRepo().split('/').map(encodeURIComponent).join('/')}`;

// Checks the token and repo before saving them. Returns the default branch.
export async function testConnection(repo, token) {
  const prev = { repo: ls.get(K.repo), token: ls.get(K.token) };
  ls.set(K.repo, repo); ls.set(K.token, token);
  try {
    const info = await gh(repoPath());
    if (info.permissions && !info.permissions.push) {
      throw new SyncError('The token can read this repo but not save to it. Set Contents to Read and write.');
    }
    if (!info.private) {
      throw new SyncError('This repo is public, so anyone could see your data. Make it private on GitHub first.');
    }
    return info.default_branch || 'main';
  } finally {
    ls.set(K.repo, prev.repo); ls.set(K.token, prev.token);
  }
}

export function connect(repo, token, branch) {
  const changedRepo = repo !== ls.get(K.repo);
  ls.set(K.repo, repo);
  ls.set(K.token, token);
  ls.set('syncBranch', branch || 'main');
  if (changedRepo) { ls.set(K.lastCommit, null); ls.set(K.lastSync, null); setMeta(BASE_KEY, null).catch(() => {}); }
}

// Forget the token on this device. Data on the phone and on GitHub stays.
export function disconnect() {
  for (const k of [K.token, K.lastCommit, K.lastSync, K.status, 'syncBranch']) ls.set(k, null);
  setMeta(BASE_KEY, null).catch(() => {});
}

const branch = () => ls.get('syncBranch') || 'main';

// The latest commit on GitHub and the files in it.
async function readRemoteHead() {
  const ref = await gh(`${repoPath()}/git/ref/heads/${encodeURIComponent(branch())}`);
  const commitSha = ref.object.sha;
  const commit = await gh(`${repoPath()}/git/commits/${commitSha}`);
  const tree = await gh(`${repoPath()}/git/trees/${commit.tree.sha}?recursive=1`);
  const files = new Map();
  for (const e of tree.tree) if (e.type === 'blob') files.set(e.path, e.sha);
  return { commitSha, treeSha: commit.tree.sha, files };
}

async function readRemoteData(head) {
  const sha = head.files.get(DATA_FILE);
  if (!sha) return null;
  const buf = await gh(`${repoPath()}/git/blobs/${sha}`, { raw: true });
  const data = JSON.parse(new TextDecoder().decode(buf));
  if (!data || data.format !== FORMAT) throw new SyncError('data.json in the repo isn\'t Kitlapse sync data.');
  return data;
}

// ---------- Photos ----------

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

async function sha256(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}

function photoExt(buf) {
  const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  return 'bin';
}

const toBuffer = v => v instanceof ArrayBuffer ? v : v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);

// Replaces photo bytes with { $photo: hash } and collects the bytes.
async function encode(v, photos) {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    const buf = toBuffer(v);
    const hash = await sha256(buf);
    if (!photos.has(hash)) photos.set(hash, { buf, path: `${PHOTO_DIR}${hash}.${photoExt(buf)}` });
    return { $photo: hash };
  }
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    // Very old kit photos; sent in the newer { type, data } shape.
    try {
      const buf = await new Response(v).arrayBuffer();
      return { type: v.type || 'image/jpeg', data: await encode(buf, photos) };
    } catch { return null; }
  }
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) {
    const out = [];
    for (const x of v) out.push(await encode(x, photos));
    return out;
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = await encode(x, photos);
  return out;
}

function decode(v, photoBytes) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => decode(x, photoBytes));
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === '$photo') return photoBytes.get(v.$photo) || null;
  if (keys.length === 1 && keys[0] === '$date') return new Date(v.$date);
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = decode(x, photoBytes);
  return out;
}

function photoHashes(v, set = new Set()) {
  if (v === null || typeof v !== 'object') return set;
  if (Array.isArray(v)) { v.forEach(x => photoHashes(x, set)); return set; }
  if (typeof v.$photo === 'string' && Object.keys(v).length === 1) { set.add(v.$photo); return set; }
  Object.values(v).forEach(x => photoHashes(x, set));
  return set;
}

// Run jobs a few at a time (GitHub dislikes lots at once).
async function pool(items, n, fn) {
  let i = 0;
  const worker = async () => { while (i < items.length) { const it = items[i++]; await fn(it); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

// ---------- Local database ----------

function syncedStores(db) {
  return Array.from(db.objectStoreNames).filter(n => !LOCAL_STORES_SKIPPED.includes(n));
}

function readAll(db, names) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readonly');
    const reqs = names.map(n => tx.objectStore(n).getAll());
    tx.oncomplete = () => resolve(Object.fromEntries(names.map((n, i) => [n, reqs[i].result])));
    tx.onerror = () => reject(tx.error);
  });
}

async function localSnapshot() {
  const db = await openDb();
  const names = syncedStores(db);
  const raw = await readAll(db, names);
  const photos = new Map();
  const stores = {};
  for (const n of names) stores[n] = await encode(raw[n], photos);
  const empty = names.every(n => raw[n].length === 0);
  return { stores, photos, empty };
}

// Replace this device's data with GitHub's, in one go.
async function applyRemote(data, head, onProgress) {
  const db = await openDb();
  const names = syncedStores(db);
  const unknown = Object.keys(data.stores).filter(n => !names.includes(n));
  if (unknown.length) throw new SyncError('GitHub has data from a newer Kitlapse. Close and reopen the app to update it, then sync again.');

  // Photos this device already has don't need downloading.
  const have = (await localSnapshot()).photos;
  const photoBytes = new Map([...have].map(([h, p]) => [h, p.buf]));
  const needed = [...photoHashes(data.stores)].filter(h => !photoBytes.has(h));
  const byHash = new Map();
  for (const [path, sha] of head.files) {
    if (path.startsWith(PHOTO_DIR)) byHash.set(path.slice(PHOTO_DIR.length).replace(/\.[^.]+$/, ''), sha);
  }
  let done = 0;
  await pool(needed, 4, async h => {
    const sha = byHash.get(h);
    if (sha) photoBytes.set(h, await gh(`${repoPath()}/git/blobs/${sha}`, { raw: true }));
    onProgress && onProgress(`Downloading photos ${++done} of ${needed.length}…`);
  });

  await new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    for (const n of names) {
      const s = tx.objectStore(n);
      s.clear();
      for (const rec of data.stores[n] || []) s.put(decode(rec, photoBytes));
    }
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Not saved'));
  });
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Android/.test(ua)) return 'Android';
  return 'browser';
}

// Send this device's data to GitHub as one new commit on top of head.
async function pushLocal(head, appVersion, onProgress, savedAt) {
  const startedAt = new Date().toISOString();
  const snap = await localSnapshot();
  const data = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion,
    savedAt: savedAt || ls.get(K.lastEdit) || startedAt,
    device: deviceName(),
    stores: snap.stores,
  };

  const entries = [];
  const newPhotos = [...snap.photos.values()].filter(p => !head.files.has(p.path));
  let done = 0;
  await pool(newPhotos, 3, async p => {
    const blob = await gh(`${repoPath()}/git/blobs`, { method: 'POST', body: { content: bufToB64(p.buf), encoding: 'base64' } });
    entries.push({ path: p.path, mode: '100644', type: 'blob', sha: blob.sha });
    onProgress && onProgress(`Uploading photos ${++done} of ${newPhotos.length}…`);
  });
  // Photos no longer used come out of the current files (history keeps them).
  const used = new Set([...snap.photos.values()].map(p => p.path));
  for (const path of head.files.keys()) {
    if (path.startsWith(PHOTO_DIR) && !used.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
  }
  entries.push({ path: DATA_FILE, mode: '100644', type: 'blob', content: JSON.stringify(data, null, 1) });

  onProgress && onProgress('Saving to GitHub…');
  const tree = await gh(`${repoPath()}/git/trees`, { method: 'POST', body: { base_tree: head.treeSha, tree: entries } });
  const commit = await gh(`${repoPath()}/git/commits`, {
    method: 'POST',
    body: { message: `Sync from ${data.device} (Kitlapse ${appVersion})`, tree: tree.sha, parents: [head.commitSha] },
  });
  try {
    // Not forced: if another device saved in the meantime this fails, and
    // the sync starts again so the newer change wins.
    await gh(`${repoPath()}/git/refs/heads/${encodeURIComponent(branch())}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
  } catch (e) {
    if (e.status === 422 || e.status === 409) return { retry: true };
    throw e;
  }
  ls.set(K.lastCommit, commit.sha);
  ls.set(K.lastSync, new Date().toISOString());
  await setMeta(BASE_KEY, snap.stores);
  // Only clear "unsent" if nothing was changed while uploading.
  const edit = ls.get(K.lastEdit);
  if (edit && edit <= startedAt) ls.set(K.lastEdit, null);
  return { pushed: true };
}

// ---------- Merging ----------

// Same text for the same content, whatever order the fields are in.
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

const byId = list => new Map((list || []).map(r => [r && r.id, r]));

// Three-way merge of base (last sync), local and remote, item by item.
// localWins says who wins when the same item changed on both sides.
export function mergeStores(base, local, remote, localWins) {
  const out = {};
  for (const name of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const b = byId(base[name]), l = byId(local[name]), r = byId(remote[name]);
    const merged = [];
    for (const id of new Set([...l.keys(), ...r.keys()])) {
      const ls_ = l.has(id) ? stable(l.get(id)) : null;
      const bs = b.has(id) ? stable(b.get(id)) : null;
      const rs = r.has(id) ? stable(r.get(id)) : null;
      let pick;
      if (ls_ === bs) pick = 'r';           // only GitHub changed it (or no one)
      else if (rs === bs) pick = 'l';       // only this device changed it
      else pick = localWins ? 'l' : 'r';    // both did: newest save wins
      const rec = pick === 'l' ? l.get(id) : r.get(id);
      if (rec !== undefined) merged.push(rec); // undefined = deleted
    }
    out[name] = merged;
  }
  return out;
}

// Same items in every store, ignoring the order they're listed in.
function sameStores(a, b) {
  const norm = x => Object.keys(x).filter(n => (x[n] || []).length).sort()
    .map(n => `${n}:${x[n].map(stable).sort().join('|')}`).join('\n');
  return norm(a) === norm(b);
}

// ---------- The sync itself ----------

let running = null;
let again = false;

// reason: 'open', 'resume', 'online', 'change', 'manual'.
// choice: 'remote' or 'local', for the first sync of a device when both
// GitHub and the device already hold data.
export function syncNow(reason = 'manual', opts = {}) {
  if (!isConfigured()) return Promise.resolve({ off: true });
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      let result;
      do {
        again = false;
        result = await syncOnce(opts);
      } while (again && !result.needsChoice && !result.offline);
      return result;
    } finally {
      running = null;
    }
  })();
  return running;
}

let appVersion = '';
export function setAppVersion(v) { appVersion = v; }

async function takeRemote(remote, head, onProgress) {
  await applyRemote(remote, head, onProgress);
  ls.set(K.lastCommit, head.commitSha);
  ls.set(K.lastSync, new Date().toISOString());
  ls.set(K.lastEdit, null);
  await setMeta(BASE_KEY, remote.stores);
  setStatus('ok', `Updated from ${remote.device || 'another device'}`);
  window.dispatchEvent(new CustomEvent('kitlapse-sync-applied'));
  return { pulled: true };
}

async function syncOnce({ choice, onProgress } = {}) {
  setStatus('syncing', 'Syncing…');
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const head = await readRemoteHead();
      const lastCommit = ls.get(K.lastCommit);
      const localEdit = ls.get(K.lastEdit);

      if (lastCommit === head.commitSha) {
        // GitHub unchanged since this device last synced.
        if (!localEdit) { ls.set(K.lastSync, new Date().toISOString()); setStatus('ok', 'Up to date'); return { upToDate: true }; }
        const r = await pushLocal(head, appVersion, onProgress);
        if (r.retry) continue;
        setStatus('ok', 'Saved to GitHub');
        return { pushed: true };
      }

      // GitHub has changed (or this device has never synced).
      const remote = await readRemoteData(head);
      if (!remote) {
        // Nothing saved there yet: this device's data goes up.
        const r = await pushLocal(head, appVersion, onProgress);
        if (r.retry) continue;
        setStatus('ok', 'Saved to GitHub');
        return { pushed: true };
      }
      const known = new Set(syncedStores(await openDb()));
      if (Object.keys(remote.stores).some(n => !known.has(n))) {
        throw new SyncError('GitHub has data from a newer Kitlapse. Close and reopen the app to update it, then sync again.');
      }

      const base = lastCommit ? await getMeta(BASE_KEY) : null;
      if (!base) {
        // First sync on this device: one side's data is used as a whole.
        let useRemote;
        const local = await localSnapshot();
        if (local.empty) useRemote = true;
        else if (choice) useRemote = choice === 'remote';
        else {
          setStatus('choice', 'Choose which data to keep in Settings');
          return { needsChoice: true, remote: { savedAt: remote.savedAt, device: remote.device } };
        }
        if (useRemote) return await takeRemote(remote, head, onProgress);
        const r = await pushLocal(head, appVersion, onProgress);
        if (r.retry) continue;
        setStatus('ok', 'Saved to GitHub');
        return { pushed: true };
      }

      // Both sides may have changed since the last sync: merge item by item.
      const local = (await localSnapshot()).stores;
      const localWins = !!localEdit && localEdit > (remote.savedAt || '');
      const merged = mergeStores(base, local, remote.stores, localWins);
      if (sameStores(merged, remote.stores)) return await takeRemote(remote, head, onProgress);
      if (!sameStores(merged, local)) {
        await applyRemote({ stores: merged }, head, onProgress);
        window.dispatchEvent(new CustomEvent('kitlapse-sync-applied'));
      }
      const savedAt = [localEdit, remote.savedAt].filter(Boolean).sort().pop();
      const r = await pushLocal(head, appVersion, onProgress, savedAt);
      if (r.retry) continue;
      setStatus('ok', 'Merged and saved to GitHub');
      return { pushed: true, merged: true };
    }
    throw new SyncError('Another device kept saving at the same time. Try again in a moment.');
  } catch (e) {
    if (e instanceof SyncError && e.status === 0) {
      setStatus('offline', 'No connection. Changes will sync when you\'re back online.');
      return { offline: true };
    }
    setStatus('error', e.message || String(e));
    throw e;
  }
}
