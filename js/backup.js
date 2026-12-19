// Backup and restore (step 1g).
// Saves every IndexedDB store, photos included, into one .json file that
// can be kept in iCloud Drive (share sheet > Save to Files), and reads it back.
// It walks whatever stores the database has, so stores added later (e.g. a
// build log) are covered without changing this file.

import { openDb } from './db.js';

const FORMAT = 'kitlapse-backup';
const FORMAT_VERSION = 1;
// Settings kept in localStorage (intro on/off, list filters) travel too.
// Sync settings (token, repo, sync state) stay on the device: keys 'sync…'.
const SKIP_LOCAL = ['lastBackup'];
const skipLocal = k => SKIP_LOCAL.includes(k) || k.startsWith('sync');

// ---------- Turning stored values into JSON and back ----------

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function b64ToBuf(b64) {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes.buffer;
}

// Photos are ArrayBuffers (older ones may still be Blobs); JSON can't hold
// either, so they become { $bytes: base64 } markers.
async function encode(v) {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof ArrayBuffer) return { $bytes: bufToB64(v) };
  if (ArrayBuffer.isView(v)) return { $bytes: bufToB64(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)) };
  if (typeof Blob !== 'undefined' && v instanceof Blob) {
    try {
      const data = await new Response(v).arrayBuffer();
      // Saved back as the newer { type, data } photo shape.
      return { type: v.type || 'image/jpeg', data: { $bytes: bufToB64(data) } };
    } catch {
      return null; // photo already broken on the phone
    }
  }
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return Promise.all(v.map(encode));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = await encode(x);
  return out;
}

function decode(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(decode);
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === '$bytes') return b64ToBuf(v.$bytes);
  if (keys.length === 1 && keys[0] === '$date') return new Date(v.$date);
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = decode(x);
  return out;
}

// ---------- Reading and writing the database ----------

function readStore(db, name) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readonly');
    const s = tx.objectStore(name);
    const keysReq = s.keyPath === null ? s.getAllKeys() : null;
    const valsReq = s.getAll();
    tx.oncomplete = () => resolve({
      keys: keysReq ? keysReq.result : null,
      values: valsReq.result,
    });
    tx.onerror = () => reject(tx.error);
  });
}

export async function createBackup(appVersion) {
  const db = await openDb();
  const stores = {};
  let photos = 0;
  for (const name of Array.from(db.objectStoreNames)) {
    const { keys, values } = await readStore(db, name);
    const records = [];
    for (let i = 0; i < values.length; i++) {
      if (keys && typeof keys[i] === 'string' && keys[i].startsWith('sync')) continue; // sync state stays on the device
      const value = await encode(values[i]);
      records.push(keys ? { key: await encode(keys[i]), value } : { value });
    }
    stores[name] = records;
  }
  const local = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!skipLocal(k)) local[k] = localStorage.getItem(k);
  }
  const created = new Date();
  const text = JSON.stringify({
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    appVersion,
    created: created.toISOString(),
    stores,
    localStorage: local,
  });
  photos = (text.match(/"\$bytes"/g) || []).length;
  const counts = Object.fromEntries(Object.entries(stores).map(([n, r]) => [n, r.length]));
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())}-${pad(created.getHours())}${pad(created.getMinutes())}`;
  const fileName = `kitlapse-backup-${stamp}.json`;
  return { text, fileName, counts, photos, bytes: text.length };
}

// Reads and checks a backup file without changing anything.
export async function readBackupFile(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('This file isn\'t a Kitlapse backup (it couldn\'t be read).');
  }
  if (!data || data.format !== FORMAT || typeof data.stores !== 'object') {
    throw new Error('This file isn\'t a Kitlapse backup.');
  }
  if (data.formatVersion > FORMAT_VERSION) {
    throw new Error('This backup was made by a newer version of Kitlapse. Update the app first.');
  }
  const counts = Object.fromEntries(Object.entries(data.stores).map(([n, r]) => [n, r.length]));
  return { data, counts };
}

// Replaces everything on the phone with the backup's contents, in one
// transaction: if anything fails, nothing is changed.
export async function restoreBackup(data) {
  const db = await openDb();
  const have = Array.from(db.objectStoreNames);
  const names = have.filter(n => n in data.stores);
  const skipped = Object.keys(data.stores).filter(n => !have.includes(n));
  await new Promise((resolve, reject) => {
    const tx = db.transaction(have, 'readwrite');
    for (const name of have) {
      const s = tx.objectStore(name);
      s.clear();
      if (!names.includes(name)) continue;
      for (const rec of data.stores[name]) {
        const value = decode(rec.value);
        if (s.keyPath === null) s.put(value, decode(rec.key));
        else s.put(value);
      }
    }
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restore was cancelled'));
  });
  if (data.localStorage) {
    for (const [k, v] of Object.entries(data.localStorage)) {
      if (!skipLocal(k)) localStorage.setItem(k, v);
    }
  }
  return { skipped };
}

// ---------- Saving the file on the phone ----------

// On iPhone this opens the share sheet, where "Save to Files" lets you pick
// iCloud Drive. Must be called straight from a tap. Falls back to a download.
export async function saveFile(text, fileName) {
  const file = new File([text], fileName, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // otherwise fall through to a download
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
