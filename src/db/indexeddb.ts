import type { GantryRack, StoreConfig, VehicleSpec, WashProgram } from '../sim/types';
import { VEHICLE_LIBRARY } from '../sim/vehicle';
import { createDefaultRack } from '../sim/nozzle';
import { createDefaultProgram } from '../sim/program';

/**
 * IndexedDB 持久化。
 * 库:carwash-sim;对象仓库:
 *  - schemes    喷嘴方案(rack + program + 元数据),keyPath id
 *  - vehicles   车型(内置 10 款 + 导入)
 *  - config     门店配置(单条,固定 id)
 */

const DB_NAME = 'carwash-sim';
const DB_VERSION = 1;
const STORE_SCHEMES = 'schemes';
const STORE_VEHICLES = 'vehicles';
const STORE_CONFIG = 'config';
const CONFIG_ID = 'store-config';

export interface SprayScheme {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  note: string;
  rack: GantryRack;
  program: WashProgram;
  /** 保存时附带的最近一次覆盖评估摘要(可空) */
  lastReport?: {
    vehicleId: string;
    coverage: number;
    waterLiters: number;
    blindCount: number;
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCHEMES)) {
        db.createObjectStore(STORE_SCHEMES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_VEHICLES)) {
        db.createObjectStore(STORE_VEHICLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CONFIG)) {
        db.createObjectStore(STORE_CONFIG, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => {
          db.close();
          resolve(req.result);
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      }),
  );
}

export const db = {
  // ---------- 方案 ----------
  async listSchemes(): Promise<SprayScheme[]> {
    const rows = await tx<SprayScheme[]>(STORE_SCHEMES, 'readonly', (s) => s.getAll() as IDBRequest<SprayScheme[]>);
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async saveScheme(scheme: SprayScheme): Promise<void> {
    await tx(STORE_SCHEMES, 'readwrite', (s) => s.put(scheme));
  },
  async deleteScheme(id: string): Promise<void> {
    await tx(STORE_SCHEMES, 'readwrite', (s) => s.delete(id));
  },
  async getScheme(id: string): Promise<SprayScheme | undefined> {
    return tx<SprayScheme | undefined>(STORE_SCHEMES, 'readonly', (s) =>
      s.get(id) as IDBRequest<SprayScheme | undefined>,
    );
  },

  // ---------- 车型 ----------
  async listVehicles(): Promise<VehicleSpec[]> {
    return tx<VehicleSpec[]>(STORE_VEHICLES, 'readonly', (s) => s.getAll() as IDBRequest<VehicleSpec[]>);
  },
  async saveVehicle(v: VehicleSpec): Promise<void> {
    await tx(STORE_VEHICLES, 'readwrite', (s) => s.put(v));
  },

  // ---------- 门店配置 ----------
  async getConfig(): Promise<StoreConfig> {
    const row = await tx<(StoreConfig & { id: string }) | undefined>(
      STORE_CONFIG,
      'readonly',
      (s) => s.get(CONFIG_ID) as IDBRequest<(StoreConfig & { id: string }) | undefined>,
    );
    if (row) {
      const { id: _id, ...cfg } = row;
      void _id;
      return cfg;
    }
    return defaultStoreConfig();
  },
  async saveConfig(cfg: StoreConfig): Promise<void> {
    await tx(STORE_CONFIG, 'readwrite', (s) => s.put({ id: CONFIG_ID, ...cfg }));
  },

  /** 首次启动写入内置车型与一个示例方案 */
  async seedIfEmpty(): Promise<void> {
    const existing = await this.listVehicles();
    if (existing.length === 0) {
      for (const v of VEHICLE_LIBRARY) await this.saveVehicle(v);
    }
    const schemes = await this.listSchemes();
    if (schemes.length === 0) {
      const now = Date.now();
      await this.saveScheme({
        id: 'scheme-factory',
        name: '出厂标准方案',
        createdAt: now,
        updatedAt: now,
        note: '设备厂默认喷嘴角度,未针对 SUV 车顶/后视镜优化',
        rack: createDefaultRack(),
        program: createDefaultProgram(),
      });
    }
  },
};

export function defaultStoreConfig(): StoreConfig {
  return {
    storeName: '示例门店·城东旗舰店',
    address: '城东大道 88 号',
    gantryCount: 2,
    waterPricePerTon: 6.5,
    beltSpeedDefault: 0.12,
    note: '',
  };
}
