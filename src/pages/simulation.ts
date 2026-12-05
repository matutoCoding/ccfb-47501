import type { AppState } from '../app/store';
import { store } from '../app/store';
import { h, mount, pct } from '../app/dom';
import { Renderer } from '../gl/renderer';
import { Simulator } from '../sim/simulator';
import { buildVehicleMesh } from '../sim/vehicle';
import { stageAt } from '../sim/program';
import { navigate } from '../app/router';

interface PageCtx {
  renderer: Renderer;
  sim: Simulator;
  raf: number;
  running: boolean;
  speed: number;
  showBlind: boolean;
  last: number;
  disposed: boolean;
}

let ctx: PageCtx | null = null;

export function renderSimulationPage(root: HTMLElement, s: AppState): void {
  // 离开页面时旧 ctx 由 dispose 处理;首次进入构建渲染器
  const host = h('div', { class: 'canvas-wrap' }, [h('canvas', {})]);
  const canvas = host.querySelector('canvas')!;

  const hud = h('div', { class: 'hud' }, [
    h('span', { class: 'chip', id: 'hud-fps', text: 'FPS --' }),
    h('span', { class: 'chip', id: 'hud-stage', text: '阶段 --' }),
    h('span', { class: 'chip', id: 'hud-progress', text: '进度 0%' }),
    h('span', { class: 'chip', id: 'hud-cover', text: '覆盖 0%' }),
    h('span', { class: 'chip', id: 'hud-water', text: '用水 0 L' }),
    h('span', { class: 'chip', id: 'hud-particles', text: '粒子 0' }),
  ]);
  host.append(hud);

  const playBtn = h('button', { class: 'primary', text: '暂停' }) as HTMLButtonElement;
  const resetBtn = h('button', { text: '重置' });
  const blindBtn = h('button', { text: '显示盲区框' });
  const speedSel = h('select', {}, [
    h('option', { value: '0.5', text: '0.5× 慢速' }),
    h('option', { value: '1', text: '1× 实时', selected: true }),
    h('option', { value: '2', text: '2× 加速' }),
    h('option', { value: '4', text: '4× 快进' }),
  ]) as HTMLSelectElement;
  const vehicleSel = h('select', {},
    s.vehicles.map((v) =>
      h('option', { value: v.id, text: `${v.bodyClass} · ${v.name}`, selected: v.id === s.selectedVehicleId }),
    ),
  ) as HTMLSelectElement;

  const controls = h('div', { class: 'controls-panel' }, [
    h('div', { class: 'row wrap' }, [playBtn, resetBtn, blindBtn]),
    h('label', { class: 'field' }, [
      h('span', { text: '播放速度' }),
      speedSel,
    ]),
    h('label', { class: 'field' }, [
      h('span', { text: '仿真车型' }),
      vehicleSel,
    ]),
    h('button', { text: '去覆盖检查 →', onClick: () => navigate('coverage') }),
  ]);

  const side = h('div', { class: 'panel', style: 'width:320px' }, [
    h('h2', { text: '仿真控制' }),
    controls,
    h('h2', { style: 'margin-top:18px', text: '实时数据' }),
    sideStats(),
    h('h3', { text: '各逻辑面覆盖率' }),
    h('div', { id: 'surface-bars' }),
    h('h3', { text: '性能' }),
    h('div', { id: 'perf-box', class: 'muted' }, [
      h('div', { id: 'perf-frame', text: '帧时 -- ms' }),
      h('div', { id: 'perf-voxel', text: '体素 --' }),
      h('div', { style: 'margin-top:6px', text: '目标:通过过程 ≥ 45 FPS' }),
    ]),
    h('h3', { text: '说明' }),
    h('div', { class: 'muted', style: 'line-height:1.7;font-size:12px' }, [
      h('div', { text: '· 水柱/泡沫粒子与覆盖积分射线共用 VoxelField DDA 求交器' }),
      h('div', { text: '· 车身颜色实时反映湿润贴图(深=湿,白=泡沫)' }),
      h('div', { text: '· 红框为未覆盖连通域,详细报告见覆盖检查页' }),
      h('div', { text: '· 鼠标左键旋转视角,滚轮缩放' }),
    ]),
  ]);

  mount(root, h('div', { class: 'grid-2', style: 'grid-template-columns: 1fr 320px' }, [host, side]));

  // ---- 构建仿真上下文 ----
  disposeCtx();
  const renderer = new Renderer(canvas);
  const vehicle = s.vehicles.find((v) => v.id === s.selectedVehicleId) ?? s.vehicles[0];
  const sim = new Simulator(
    vehicle,
    JSON.parse(JSON.stringify(s.rack)),
    JSON.parse(JSON.stringify(s.program)),
  );
  renderer.setVehicle(vehicle, buildVehicleMesh(vehicle));
  renderer.rebuildRackLines(sim.rack);

  const page: PageCtx = {
    renderer,
    sim,
    raf: 0,
    running: true,
    speed: 1,
    showBlind: false,
    last: performance.now(),
    disposed: false,
  };
  ctx = page;

  playBtn.addEventListener('click', () => {
    page.running = !page.running;
    playBtn.textContent = page.running ? '暂停' : '播放';
    page.last = performance.now();
  });
  resetBtn.addEventListener('click', () => {
    sim.reset();
    renderer.rebuildBlindLines([]);
    page.running = true;
    playBtn.textContent = '暂停';
  });
  blindBtn.addEventListener('click', () => {
    page.showBlind = !page.showBlind;
    blindBtn.textContent = page.showBlind ? '隐藏盲区框' : '显示盲区框';
  });
  speedSel.addEventListener('change', () => {
    page.speed = Number(speedSel.value);
  });
  vehicleSel.addEventListener('change', () => {
    store.set({ selectedVehicleId: vehicleSel.value });
  });

  // 架体/程序在其他页面被修改后,通过 store 变化热更新(保留当前进度)
  const unsub = store.subscribe((st) => {
    if (page.disposed) return;
    if (JSON.stringify(st.rack) !== JSON.stringify(sim.rack)) {
      sim.rack = JSON.parse(JSON.stringify(st.rack));
      renderer.rebuildRackLines(sim.rack);
    }
    if (JSON.stringify(st.program) !== JSON.stringify(sim.program)) {
      sim.program = JSON.parse(JSON.stringify(st.program));
    }
  });

  const loop = (now: number) => {
    if (page.disposed) return;
    const realDt = Math.min(0.1, (now - page.last) / 1000);
    page.last = now;
    if (page.running && !sim.finished) {
      sim.step(realDt * page.speed);
    }
    // 相机目标跟随车辆几何中心(局部原点是前保险杠,车身中心在 length/2),
    // 只跟随纵向 x,高度取车身视觉中心,使车辆匀速通过时始终居中
    renderer.camera.target = [sim.vehicleX + sim.vehicle.length / 2, 0.7, 0];
    const comps = sim.blindComponents();
    if (page.showBlind) renderer.rebuildBlindLines(comps);
    renderer.render(sim.coverage.wetness, sim.particles, sim.vehicleX, page.showBlind);
    updateHud(page, comps);
    page.raf = requestAnimationFrame(loop);
  };
  page.raf = requestAnimationFrame(loop);

  // 页面销毁检测:通过路由切换后根节点被替换
  const observer = new MutationObserver(() => {
    if (!document.body.contains(canvas)) {
      unsub();
      disposeCtx();
      observer.disconnect();
    }
  });
  observer.observe(root, { childList: true, subtree: false });
}

function sideStats(): HTMLElement {
  return h('div', { class: 'stat-grid', id: 'side-stats' });
}

function updateHud(page: PageCtx, comps: ReturnType<Simulator['blindComponents']>): void {
  const { sim, renderer } = page;
  const set = (id: string, text: string, cls?: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = text;
      if (cls) el.className = `chip ${cls}`;
      else el.className = 'chip';
    }
  };
  set('hud-fps', `FPS ${renderer.fpsWindow.fps.toFixed(0)}`, renderer.fpsWindow.fps >= 45 ? 'good' : 'bad');
  const here = stageAt(sim.program, sim.elapsed);
  set('hud-stage', here ? `阶段 ${here.index + 1}/${sim.program.stages.length} · ${here.stage.name}` : '已完成');
  set('hud-progress', `进度 ${pct(sim.progress)}`);
  set('hud-cover', `覆盖 ${pct(sim.coverage.overallCoverage())}`);
  set('hud-water', `用水 ${sim.waterUsedLiters.toFixed(1)} L`);
  set('hud-particles', `粒子 ${sim.particles.filter((p) => p.alive).length}`);

  // 侧面统计
  const stats = document.getElementById('side-stats');
  if (stats) {
    const items: [string, string][] = [
      ['累计射线', `${sim.raysCast}`],
      ['盲区连通域', `${comps.length}`],
      ['车辆位移', `${sim.vehicleX.toFixed(2)} m`],
      ['理论用水', `${sim.theoreticalWaterLiters().toFixed(1)} L`],
    ];
    stats.replaceChildren(
      ...items.map(([lbl, num]) =>
        h('div', { class: 'stat' }, [h('div', { class: 'num', style: 'font-size:17px', text: num }), h('div', { class: 'lbl', text: lbl })]),
      ),
    );
  }
  const bars = document.getElementById('surface-bars');
  if (bars) {
    const names = ['车顶', '引擎盖', '尾门', '侧面', '端立面', '后视镜'];
    bars.replaceChildren(
      ...names.map((name, i) => {
        const c = sim.coverage.surfaceCoverage(i);
        return h('div', { style: 'margin-bottom:8px' }, [
          h('div', { class: 'row', style: 'justify-content:space-between;font-size:12px' }, [
            h('span', { text: name }),
            h('span', { class: c < 0.85 ? 'warn-text' : 'good-text', text: pct(c) }),
          ]),
          h('div', { class: `bar ${c < 0.85 ? 'warn' : ''}` }, h('i', { style: `width:${pct(c, 1)}` })),
        ]);
      }),
    );
  }
  const voxel = document.getElementById('perf-voxel');
  if (voxel) {
    voxel.textContent = `体素网格 ${sim.field.dims.join('×')} · 占用 ${sim.field.occupiedVoxelCount} 格 · ${sim.field.triangleCount} 三角面`;
  }
  const frame = document.getElementById('perf-frame');
  if (frame) frame.textContent = `渲染帧时 ${renderer.fpsWindow.ms.toFixed(1)} ms(500ms 窗口实测)`;
}

function disposeCtx(): void {
  if (!ctx) return;
  ctx.disposed = true;
  cancelAnimationFrame(ctx.raf);
  ctx.renderer.dispose();
  ctx = null;
}
