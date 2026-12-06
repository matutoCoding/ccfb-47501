import type { WashStage } from '../../types';
import { buildVehicleMesh } from '../../core/vehicleMesh';
import { getState, updateSim } from '../../store';
import { clear, fmt, h } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage } from '../router';
import { Renderer } from '../../webgl/renderer';

let renderer: Renderer | null = null;

export function registerSimulationPage(): void {
  registerPage({ id: 'simulation', label: '喷淋仿真', icon: '💧', mount });
}

function mount(container: HTMLElement): void {
  const state = getState();
  const vehicle = state.vehicles.find((v) => v.id === state.sim.vehicleId) ?? state.vehicles[0]!;
  const rig = state.rigs.find((r) => r.id === state.sim.rigId) ?? state.rigs[0]!;
  const program = state.programs.find((p) => p.id === state.sim.programId) ?? state.programs[0]!;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '喷淋仿真（车辆匀速通过）'),
      h('p', { class: 'page-desc' }, '水柱与泡沫粒子自喷嘴锥角发射，命中车身实时写入湿润贴图；鼠标拖动旋转，滚轮缩放'),
    ),
  );

  // ---- 选择器 ----
  const selVehicle = selectEl(state.vehicles.map((v) => [v.id, v.name]), vehicle.id, (id) => { updateSim({ vehicleId: id }); remount(); });
  const selRig = selectEl(state.rigs.map((r) => [r.id, r.name]), rig.id, (id) => { updateSim({ rigId: id }); remount(); });
  const selProgram = selectEl(state.programs.map((p) => [p.id, p.name]), program.id, (id) => { updateSim({ programId: id }); remount(); });

  const canvas = h('canvas', { style: 'width:100%;height:560px;display:block;touch-action:none' }) as HTMLCanvasElement;
  const stageChip = h('div', { class: 'hud-chip' }, '阶段：待机');
  const timeChip = h('div', { class: 'hud-chip mono' }, '时间 0.0s');
  const glMsg = h('div', { class: 'gl-overlay-msg', hidden: true }, 'WebGL2 初始化中…');
  const glWrap = h('div', { class: 'gl-wrap', style: 'height:560px' },
    canvas,
    h('div', { class: 'gl-hud' }, stageChip, timeChip),
    glMsg,
  );

  // ---- 控制条 ----
  const btnStart = h('button', { class: 'btn primary' }, '▶ 开始通过');
  const btnPause = h('button', { class: 'btn', disabled: true }, '⏸ 暂停');
  const btnReset = h('button', { class: 'btn' }, '↺ 重置');
  const btnCoverage = h('button', { class: 'btn' }, '查看覆盖检查 →');

  const particleVal = h('span', { class: 'val mono' }, String(state.sim.particleCount));
  const particleRange = h('input', { type: 'range', min: 600, max: 4800, step: 200, value: String(state.sim.particleCount) }) as HTMLInputElement;
  particleRange.addEventListener('input', () => {
    particleVal.textContent = particleRange.value;
    updateSim({ particleCount: parseInt(particleRange.value, 10) });
    renderer?.setParticleCount(state.sim.particleCount);
  });

  const wetVal = h('span', { class: 'val mono' }, `${state.sim.wetnessResolution}px`);
  const wetRange = h('input', { type: 'range', min: 256, max: 1024, step: 128, value: String(state.sim.wetnessResolution) }) as HTMLInputElement;
  wetRange.addEventListener('change', () => {
    wetVal.textContent = `${wetRange.value}px`;
    updateSim({ wetnessResolution: parseInt(wetRange.value, 10) });
    toast('湿润贴图分辨率将在下次重置时生效', 'info');
  });

  const blindCb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: state.sim.showBlindSpots });
  blindCb.addEventListener('change', () => {
    updateSim({ showBlindSpots: blindCb.checked });
    if (renderer) renderer.showBlind = blindCb.checked;
  });
  const guideCb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true });
  guideCb.addEventListener('change', () => { if (renderer) renderer.showSprayGuide = guideCb.checked; });

  const controlCard = h('div', { class: 'card' },
    h('h3', {}, '仿真控制'),
    h('div', { class: 'row', style: 'margin-bottom:14px' }, btnStart, btnPause, btnReset, btnCoverage),
    h('div', { class: 'slider-row', style: 'grid-template-columns:130px 1fr 70px' }, h('span', { class: 'muted' }, '粒子上限'), particleRange, particleVal),
    h('div', { class: 'slider-row', style: 'grid-template-columns:130px 1fr 70px' }, h('span', { class: 'muted' }, '湿润贴图'), wetRange, wetVal),
    h('div', { class: 'row', style: 'margin-top:6px' },
      h('label', { class: 'checkline' }, blindCb, '显示覆盖盲区框'),
      h('label', { class: 'checkline' }, guideCb, '显示喷束指示线'),
    ),
  );

  const infoCard = h('div', { class: 'card' },
    h('h3', {}, '当前方案'),
    infoRows([
      ['车型', `${vehicle.name}（${fmt(vehicle.length)}×${fmt(vehicle.width)}×${fmt(vehicle.height)}m）`],
      ['喷嘴架', `${rig.name} · ${rig.nozzles.filter((n) => n.enabled).length} 只启用`],
      ['程序', `${program.name} · 链速 ${program.conveyorSpeed}m/s`],
      ['通过时长', '—'],
    ]),
  );
  const durationRow = infoCard.querySelectorAll('.row')[3]!;

  clear(container);
  container.append(
    head,
    h('div', { class: 'grid cols-3', style: 'margin-bottom:16px' },
      h('label', { class: 'field' }, '车型', selVehicle),
      h('label', { class: 'field' }, '喷嘴架', selRig),
      h('label', { class: 'field' }, '洗车程序', selProgram),
    ),
    glWrap,
    h('div', { class: 'grid cols-2', style: 'margin-top:16px' }, controlCard, infoCard),
  );

  // ---- 初始化渲染器 ----
  let disposed = false;
  try {
    renderer = new Renderer(canvas, {
      onFps: (fps) => updateFpsBadge(fps),
      onStageChange: (stage: WashStage | null) => {
        stageChip.textContent = stage ? `阶段：${stage.name}（${stage.type}）` : '阶段：待机';
        stageChip.style.color = stage?.color ?? 'var(--fg-dim)';
      },
    });
    const mesh = buildVehicleMesh(vehicle);
    renderer.setScene(vehicle, mesh, rig, program);
    renderer.showBlind = state.sim.showBlindSpots;
    renderer.setParticleCount(state.sim.particleCount);
    renderer.renderOnce();
    durationRow.children[1]!.textContent = `${fmt(renderer.duration, 1)} 秒`;

    // 时间 chip 轮询
    const timer = window.setInterval(() => {
      if (disposed || !renderer) return;
      timeChip.textContent = `时间 ${fmt(renderer.time, 1)}s / ${fmt(renderer.duration, 1)}s`;
    }, 120);

    btnStart.addEventListener('click', () => {
      renderer?.start(() => {
        btnPause.setAttribute('disabled', '');
        btnStart.removeAttribute('disabled');
        toast('车辆已完成通过，请在「覆盖检查」查看盲区报告', 'ok', 3800);
      });
      btnStart.setAttribute('disabled', '');
      btnPause.removeAttribute('disabled');
    });
    btnPause.addEventListener('click', () => {
      if (btnPause.textContent?.includes('暂停')) {
        renderer?.pause();
        btnPause.textContent = '▶ 继续';
      } else {
        renderer?.resume();
        btnPause.textContent = '⏸ 暂停';
      }
    });
    btnReset.addEventListener('click', () => {
      renderer?.reset();
      btnStart.removeAttribute('disabled');
      btnPause.setAttribute('disabled', '');
      btnPause.textContent = '⏸ 暂停';
    });
    btnCoverage.addEventListener('click', () => navigate('coverage'));

    // 离开页面销毁 WebGL 上下文
    const observer = new MutationObserver(() => {
      if (!document.body.contains(canvas) && !disposed) {
        disposed = true;
        window.clearInterval(timer);
        renderer?.dispose();
        renderer = null;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  } catch (err) {
    glMsg.hidden = false;
    glMsg.textContent = `WebGL2 初始化失败：${String(err)}`;
    toast(`WebGL2 初始化失败：${String(err)}`, 'err', 5000);
  }

  function remount() {
    renderer?.dispose();
    renderer = null;
    navigate('simulation');
  }
}

function selectEl(options: [string, string][], selected: string, onChange: (id: string) => void): HTMLSelectElement {
  const sel = h('select', {}, ...options.map(([id, label]) => {
    const o = h('option', { value: id }, label) as HTMLOptionElement;
    if (id === selected) o.selected = true;
    return o;
  })) as HTMLSelectElement;
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

function infoRows(rows: [string, string][]): HTMLElement {
  const wrap = h('div', {});
  for (const [k, v] of rows) {
    wrap.append(h('div', { class: 'row between', style: 'padding:7px 0;border-bottom:1px solid var(--line)' },
      h('span', { class: 'muted' }, k), h('strong', { style: 'text-align:right' }, v)));
  }
  return wrap;
}

function updateFpsBadge(fps: number): void {
  const badge = document.getElementById('fps-badge');
  if (!badge) return;
  badge.textContent = `${fps} FPS`;
  badge.className = `fps-badge ${fps >= 45 ? 'good' : fps >= 30 ? 'mid' : 'low'}`;
}
