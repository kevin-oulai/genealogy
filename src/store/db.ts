/**
 * Minimal promise wrapper around IndexedDB. Storage is behind a tiny
 * repository interface so a Supabase-backed implementation can be dropped
 * in later (a `trees` table with a JSONB `data` column maps 1:1).
 */
import type { TreeData, TreeMeta } from '../model/types';

export interface TreeRepository {
  list(): Promise<TreeMeta[]>;
  load(id: string): Promise<TreeData | undefined>;
  save(meta: TreeMeta, data: TreeData): Promise<void>;
  remove(id: string): Promise<void>;
}

const DB = 'roots-genealogy';
let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('meta', { keyPath: 'id' });
      db.createObjectStore('data');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
const p = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const idbRepository: TreeRepository = {
  async list() {
    const db = await open();
    const all = await p(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<TreeMeta[]>);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async load(id) {
    const db = await open();
    return p(db.transaction('data').objectStore('data').get(id) as IDBRequest<TreeData | undefined>);
  },
  async save(meta, data) {
    const db = await open();
    const tx = db.transaction(['meta', 'data'], 'readwrite');
    tx.objectStore('meta').put(meta);
    tx.objectStore('data').put(data, meta.id);
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  },
  async remove(id) {
    const db = await open();
    const tx = db.transaction(['meta', 'data'], 'readwrite');
    tx.objectStore('meta').delete(id);
    tx.objectStore('data').delete(id);
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
  },
};

/** Fallback for private-mode browsers where IndexedDB is unavailable. */
export const memoryRepository = (): TreeRepository => {
  const meta = new Map<string, TreeMeta>(), data = new Map<string, TreeData>();
  return {
    async list() { return [...meta.values()].sort((a, b) => b.updatedAt - a.updatedAt); },
    async load(id) { return data.get(id); },
    async save(m, d) { meta.set(m.id, m); data.set(m.id, d); },
    async remove(id) { meta.delete(id); data.delete(id); },
  };
};
