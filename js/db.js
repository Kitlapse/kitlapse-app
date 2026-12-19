// Local storage on the phone, using IndexedDB.
// Each section of the app gets its own store; "meta" holds app settings.
//
// Build log (version 2):
//   buildlog  - one record per dated entry: { id, kitId, date 'YYYY-MM-DD',
//               text, photos: [{ id, thumb: { type, data } }], created, updated }
//   logphotos - the full-size photos, kept apart so the log loads quickly:
//               { id, kitId, entryId, type, data }
// Both have a 'kitId' index. Photos are always plain bytes (ArrayBuffer).

const DB_NAME = 'kitlapse';
const DB_VERSION = 2;
const STORES = ['kits', 'paints', 'parts', 'tools', 'buildlog', 'logphotos'];
const INDEXES = { buildlog: ['kitId'], logphotos: ['kitId', 'entryId'] };

let dbPromise;

export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of STORES) {
          const store = db.objectStoreNames.contains(name)
            ? req.transaction.objectStore(name)
            : db.createObjectStore(name, { keyPath: 'id' });
          for (const ix of INDEXES[name] || []) {
            if (!store.indexNames.contains(ix)) store.createIndex(ix, ix);
          }
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // A newer version opened in another window: let it upgrade.
        db.onversionchange = () => { db.close(); location.reload(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const getAll = store => run(store, 'readonly', s => s.getAll());
export const get = (store, id) => run(store, 'readonly', s => s.get(id));
// Sync (sync.js) listens for saved changes so it can send them to GitHub.
const changeListeners = [];
export const onLocalChange = fn => changeListeners.push(fn);
const changed = result => { changeListeners.forEach(fn => { try { fn(); } catch { /* ignore */ } }); return result; };

export const put = (store, item) => run(store, 'readwrite', s => s.put(item)).then(changed);
export const remove = (store, id) => run(store, 'readwrite', s => s.delete(id)).then(changed);
export const count = store => run(store, 'readonly', s => s.count());

// All records in a store with a given index value, e.g. a kit's log entries.
export const getAllBy = (store, index, value) =>
  run(store, 'readonly', s => s.index(index).getAll(value));
export const countBy = (store, index, value) =>
  run(store, 'readonly', s => s.index(index).count(value));

// Several changes across stores that must all happen or none do.
// fn gets { storeName: objectStore } and should only queue requests.
export function writeAll(stores, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    fn(Object.fromEntries(stores.map(n => [n, tx.objectStore(n)])));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Not saved'));
  })).then(changed);
}

// Delete everything in the build log for one kit (when the kit is deleted).
export function removeKitLog(kitId) {
  return writeAll(['buildlog', 'logphotos'], s => {
    for (const name of ['buildlog', 'logphotos']) {
      const req = s[name].index('kitId').openKeyCursor(IDBKeyRange.only(kitId));
      req.onsuccess = () => {
        const c = req.result;
        if (c) { s[name].delete(c.primaryKey); c.continue(); }
      };
    }
  });
}

export const getMeta = key => run('meta', 'readonly', s => s.get(key));
export const setMeta = (key, value) => run('meta', 'readwrite', s => s.put(value, key));

export function newId() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// Ask the browser not to clear our data when the phone is low on space.
export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
