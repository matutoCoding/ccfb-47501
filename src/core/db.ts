/**
 * IndexedDB 持久化。
 * 库名 tunnel-wash-sim，单库多对象仓：vehicles / rigs / programs / settings。
 * 所有写操作走防抖队列，批量事务提交。
 */
import type { NozzleRig, VehicleModel, WashProgram } from '../types';

const DB_NAME = 'tunnel-wash-sim';
const DB_VERSION = 1;
const STORES = ['vehicles', 'rigs', 'programs', 'settings'] as const;
type StoreName = (typeof STORES)[number];

export type DbStatus = 'connecting' | 'ready' | 'error';

let dbPromise: Promise<IDBDatabase> | null = null;
const statusListeners = new Set<(s: DbStatus, msg?: string) => void>();
let currentStatus: DbStatus = 'connecting';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      currentStatus = 'ready';
      emit('ready');
      resolve(req.result);
    };
    req.onerror = () => {
      currentStatus = 'error';
      emit('error', req.error?.message);
      reject(req.error);
    };
  });
}

function db(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = openDb();
  return dbPromise;
}

function emit(s: DbStatus, msg?: string) {
  for (const l of statusListeners) l(s, msg);
}

export function onDbStatus(l: (s: DbStatus, msg?: string) => void): () => void {
  statusListeners.add(l);
  l(currentStatus);
  return () => statusListeners.delete(l);
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export interface Envelope<T> {
  key: string;
  value: T;
  updatedAt: number;
}

async function putAll<T extends { id: string }>(store: StoreName, items: T[]): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, 'readwrite');
    const os = t.objectStore(store);
    const now = Date.now();
    for (const item of items) os.put({ key: item.id, value: item, updatedAt: now } satisfies Envelope<T>);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function getAll<T>(store: StoreName): Promise<T[]> {
  const rows = await tx<Envelope<T>[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<Envelope<T>[]>);
  return rows.map((r) => r.value);
}

async function remove(store: StoreName, key: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key));
}

// ---------- 领域仓储 ----------
export const repository = {
  vehicles: {
    list: () => getAll<VehicleModel>('vehicles'),
    save: (v: VehicleModel) => putAll('vehicles', [v]),
    saveAll: (vs: VehicleModel[]) => putAll('vehicles', vs),
    remove: (id: string) => remove('vehicles', id),
  },
  rigs: {
    list: () => getAll<NozzleRig>('rigs'),
    save: (r: NozzleRig) => putAll('rigs', [{ ...r, updatedAt: Date.now() }]),
    saveAll: (rs: NozzleRig[]) => putAll('rigs', rs),
    remove: (id: string) => remove('rigs', id),
  },
  programs: {
    list: () => getAll<WashProgram>('programs'),
    save: (p: WashProgram) => putAll('programs', [{ ...p, updatedAt: Date.now() }]),
    saveAll: (ps: WashProgram[]) => putAll('programs', ps),
    remove: (id: string) => remove('programs', id),
  },
  settings: {
    async get<T>(key: string, fallback: T): Promise<T> {
      const row = await tx<Envelope<T> | undefined>('settings', 'readonly', (s) =>
        s.get(key) as IDBRequest<Envelope<T> | undefined>,
      );
      return row ? row.value : fallback;
    },
    async set<T>(key: string, value: T): Promise<void> {
      const d = await db();
      return new Promise((resolve, reject) => {
        const t = d.transaction('settings', 'readwrite');
        t.objectStore('settings').put({ key, value, updatedAt: Date.now() } satisfies Envelope<T>);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
    },
  },
};

/** 导出全库（门店配置导出用） */
export async function exportAll(): Promise<{
  vehicles: VehicleModel[];
  rigs: NozzleRig[];
  programs: WashProgram[];
}> {
  const [vehicles, rigs, programs] = await Promise.all([
    repository.vehicles.list(),
    repository.rigs.list(),
    repository.programs.list(),
  ]);
  return { vehicles, rigs, programs };
}

/** 清空全部业务数据（恢复内置） */
export async function clearAll(): Promise<void> {
  const d = await db();
  await Promise.all(
    STORES.filter((s) => s !== 'settings').map(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const t = d.transaction(name, 'readwrite');
          t.objectStore(name).clear();
          t.oncomplete = () => resolve();
          t.onerror = () => reject(t.error);
        }),
    ),
  );
}
