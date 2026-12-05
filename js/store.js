// Almacenamiento local: recetas en IndexedDB, imágenes en Cache Storage (para uso sin conexión).
const DB_NAME = 'chefe';
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('recipes')) d.createObjectStore('recipes', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  }));
}
export const recipesDb = {
  all: () => tx('recipes', 'readonly', s => s.getAll()),
  put: r => tx('recipes', 'readwrite', s => s.put(r)),
  del: id => tx('recipes', 'readwrite', s => s.delete(id)),
};
export const meta = {
  get: k => tx('meta', 'readonly', s => s.get(k)),
  set: (k, v) => tx('meta', 'readwrite', s => s.put(v, k)),
};

const IMG_CACHE = 'chefe-img-v1';
const key = id => new Request(`/__chefe_img__/${encodeURIComponent(id)}`);
export async function cachedImage(id) {
  try {
    const c = await caches.open(IMG_CACHE);
    const r = await c.match(key(id));
    return r ? await r.blob() : null;
  } catch { return null; }
}
export async function storeImage(id, blob) {
  try {
    const c = await caches.open(IMG_CACHE);
    await c.put(key(id), new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } }));
  } catch { /* sin Cache Storage: se mostrará cuando haya red */ }
}

export const prefs = {
  get(k, d) { try { const v = localStorage.getItem('chefe.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('chefe.' + k, JSON.stringify(v)); } catch {} },
};
