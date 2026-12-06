import './styles.css';
import { buildBuiltinVehicles } from './core/vehicles';
import { buildEconomyRig, buildStandardRig } from './core/rigs';
import { buildExpressProgram, buildStandardProgram } from './core/programs';
import { onDbStatus, repository } from './core/db';
import { getState, update } from './store';
import { startRouter } from './ui/router';
import { registerVehiclesPage } from './ui/pages/vehiclesPage';
import { registerRigsPage } from './ui/pages/rigsPage';
import { registerProgramsPage } from './ui/pages/programsPage';
import { registerSimulationPage } from './ui/pages/simulationPage';
import { registerCoveragePage } from './ui/pages/coveragePage';
import { registerStorePage } from './ui/pages/storePage';

async function bootstrap(): Promise<void> {
  // 导航
  registerVehiclesPage();
  registerRigsPage();
  registerProgramsPage();
  registerSimulationPage();
  registerCoveragePage();
  registerStorePage();

  // DB 状态指示
  const dot = document.getElementById('db-dot')!;
  const text = document.getElementById('db-text')!;
  onDbStatus((s, msg) => {
    dot.className = `dot ${s === 'ready' ? 'ok' : s === 'error' ? 'err' : ''}`;
    text.textContent = s === 'ready' ? 'IndexedDB 已连接' : s === 'error' ? `IndexedDB 异常${msg ? `: ${msg}` : ''}` : 'IndexedDB 初始化中…';
  });

  // 载入或初始化内置数据
  let vehicles = await repository.vehicles.list();
  let rigs = await repository.rigs.list();
  let programs = await repository.programs.list();
  if (vehicles.length === 0) {
    vehicles = buildBuiltinVehicles();
    await repository.vehicles.saveAll(vehicles);
  }
  if (rigs.length === 0) {
    rigs = [buildStandardRig(), buildEconomyRig()];
    await repository.rigs.saveAll(rigs);
  }
  if (programs.length === 0) {
    programs = [buildStandardProgram(), buildExpressProgram()];
    await repository.programs.saveAll(programs);
  }

  const sim = getState().sim;
  update({
    vehicles,
    rigs,
    programs,
    sim: {
      ...sim,
      vehicleId: sim.vehicleId || vehicles[0]!.id,
      rigId: sim.rigId || rigs[0]!.id,
      programId: sim.programId || programs[0]!.id,
    },
    selectedRigId: rigs[0]!.id,
    selectedVehicleId: vehicles[0]!.id,
    selectedProgramId: programs[0]!.id,
  });

  startRouter('simulation');
}

bootstrap().catch((err) => {
  const view = document.getElementById('view')!;
  view.innerHTML = `<div class="empty">初始化失败：${String(err)}</div>`;
  console.error(err);
});
