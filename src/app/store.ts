import type { GantryRack, StoreConfig, VehicleSpec, WashProgram } from '../sim/types';
import { VEHICLE_LIBRARY } from '../sim/vehicle';
import { createDefaultRack } from '../sim/nozzle';
import { createDefaultProgram } from '../sim/program';
import { db, defaultStoreConfig, type SprayScheme } from '../db/indexeddb';

/**
 * 全局应用状态(发布订阅)。页面只读快照、通过动作修改,
 * 持久化对象(车型/方案/配置)走 IndexedDB。
 */

export interface AppState {
  vehicles: VehicleSpec[];
  rack: GantryRack;
  program: WashProgram;
  selectedVehicleId: string;
  store: StoreConfig;
  schemes: SprayScheme[];
  ready: boolean;
}

type Listener = (s: AppState) => void;

const initial: AppState = {
  vehicles: [...VEHICLE_LIBRARY],
  rack: createDefaultRack(),
  program: createDefaultProgram(),
  selectedVehicleId: VEHICLE_LIBRARY[4].id, // 默认选 CR-V 型 SUV(投诉高发车型)
  store: defaultStoreConfig(),
  schemes: [],
  ready: false,
};

class Store {
  private state: AppState = initial;
  private listeners = new Set<Listener>();

  get(): AppState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  mutate(fn: (draft: AppState) => void): void {
    const draft: AppState = {
      ...this.state,
      rack: JSON.parse(JSON.stringify(this.state.rack)),
      program: JSON.parse(JSON.stringify(this.state.program)),
    };
    fn(draft);
    this.state = draft;
    this.emit();
  }

  async init(): Promise<void> {
    await db.seedIfEmpty();
    const [vehicles, schemes, store] = await Promise.all([
      db.listVehicles(),
      db.listSchemes(),
      db.getConfig(),
    ]);
    const first = schemes[0];
    this.set({
      vehicles: vehicles.length ? vehicles : [...VEHICLE_LIBRARY],
      schemes,
      store,
      rack: first ? JSON.parse(JSON.stringify(first.rack)) : createDefaultRack(),
      program: first ? JSON.parse(JSON.stringify(first.program)) : createDefaultProgram(),
      ready: true,
    });
  }

  async persistScheme(name: string, note: string, report?: SprayScheme['lastReport']): Promise<SprayScheme> {
    const now = Date.now();
    const scheme: SprayScheme = {
      id: `scheme-${now.toString(36)}`,
      name,
      createdAt: now,
      updatedAt: now,
      note,
      rack: JSON.parse(JSON.stringify(this.state.rack)),
      program: JSON.parse(JSON.stringify(this.state.program)),
      lastReport: report,
    };
    await db.saveScheme(scheme);
    this.set({ schemes: await db.listSchemes() });
    return scheme;
  }

  loadScheme(scheme: SprayScheme): void {
    this.set({
      rack: JSON.parse(JSON.stringify(scheme.rack)),
      program: JSON.parse(JSON.stringify(scheme.program)),
    });
  }

  async deleteScheme(id: string): Promise<void> {
    await db.deleteScheme(id);
    this.set({ schemes: await db.listSchemes() });
  }

  async saveStoreConfig(cfg: StoreConfig): Promise<void> {
    await db.saveConfig(cfg);
    this.set({ store: cfg });
  }

  async addVehicle(v: VehicleSpec): Promise<void> {
    await db.saveVehicle(v);
    this.set({ vehicles: await db.listVehicles() });
  }
}

export const store = new Store();
