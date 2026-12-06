/** 轻量响应式 store：发布订阅 + 局部更新，框架无关 */
import type { NozzleRig, SimConfig, VehicleModel, WashProgram } from './types';

export interface AppState {
  vehicles: VehicleModel[];
  rigs: NozzleRig[];
  programs: WashProgram[];
  sim: SimConfig;
  selectedRigId: string | null;
  selectedVehicleId: string | null;
  selectedProgramId: string | null;
}

type Listener = (s: AppState) => void;

const state: AppState = {
  vehicles: [],
  rigs: [],
  programs: [],
  sim: {
    vehicleId: '',
    rigId: '',
    programId: '',
    particleCount: 2400,
    wetnessResolution: 512,
    showBlindSpots: true,
  },
  selectedRigId: null,
  selectedVehicleId: null,
  selectedProgramId: null,
};

const listeners = new Set<Listener>();

export function getState(): AppState {
  return state;
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function update(patch: Partial<AppState>): void {
  Object.assign(state, patch);
  for (const l of listeners) l(state);
}

export function updateSim(patch: Partial<SimConfig>): void {
  state.sim = { ...state.sim, ...patch };
  for (const l of listeners) l(state);
}
