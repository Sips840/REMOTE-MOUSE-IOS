// Worlds live in this browser's IndexedDB. If that is refused, they live in memory and the page says so.
{
const T = globalThis.T;
let db = null; const mem = new Map();
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, f) => { const t = db.transaction(['meta', 'data'], mode), out = f(t.objectStore('meta'), t.objectStore('data')); await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error || Error('The save was interrupted.')); }); return out; };
T.store = {
  durable: false,
  async open() {
    try {
      const r = indexedDB.open('holy-thumb', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('data'); };
      db = await Promise.race([wrap(r), new Promise((_, no) => setTimeout(() => no(Error('slow')), 5000))]);
      db.onversionchange = () => db.close();
      this.durable = true;
      navigator.storage?.persist?.().catch(() => {});
    } catch { db = null; }
    return this.durable;
  },
  async list() { const a = db ? await wrap(db.transaction('meta').objectStore('meta').getAll()) : [...mem.values()].map(x => x.meta); return a.sort((a, b) => b.updated - a.updated); },
  async put(meta, text) { if (!db) { mem.set(meta.id, { meta, text }); return; } await tx('readwrite', (m, d) => { m.put(meta); d.put(text, meta.id); }); },
  async meta(meta) { if (!db) { const x = mem.get(meta.id); if (x) x.meta = meta; return; } await tx('readwrite', m => { m.put(meta); }); },
  async get(id) { if (!db) return mem.get(id)?.text; return wrap(db.transaction('data').objectStore('data').get(id)); },
  async del(id) { if (!db) { mem.delete(id); return; } await tx('readwrite', (m, d) => { m.delete(id); d.delete(id); }); },
  pref(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem('thumb.' + k)); localStorage.setItem('thumb.' + k, JSON.stringify(v)); } catch { return null; } }
};
}
