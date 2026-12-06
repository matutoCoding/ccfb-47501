import type { Nozzle, NozzleKind, NozzleRig, Vec3 } from '../../types';
import { nozzleDirection } from '../../core/geometry';
import { repository } from '../../core/db';
import { getState, update } from '../../store';
import { uid } from '../../core/math';
import { clear, fmt, h } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage } from '../router';

const KIND_LABEL: Record<NozzleKind, string> = {
  highPressure: '高压水',
  foam: '泡沫',
  prewash: '预洗',
  dryer: '风干',
};
const KIND_COLOR: Record<NozzleKind, string> = {
  highPressure: '#22d3ee',
  foam: '#d8f3ff',
  prewash: '#38bdf8',
  dryer: '#fbbf24',
};

export function registerRigsPage(): void {
  registerPage({ id: 'rigs', label: '喷嘴架', icon: '🔧', mount });
}

function mount(container: HTMLElement): void {
  const state = getState();
  const selectedId = state.selectedRigId ?? state.rigs[0]?.id;
  const rig = state.rigs.find((r) => r.id === selectedId) ?? state.rigs[0]!;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '喷嘴架方案'),
      h('p', { class: 'page-desc' }, '调整每只喷嘴的倾角/方位角与流量；方向向量与仿真、覆盖引擎实时一致'),
    ),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => cloneRig(rig.id) }, '复制当前架'),
      h('button', { class: 'btn primary', onclick: () => createRig() }, '＋ 新建喷嘴架'),
    ),
  );

  const rigTabs = h('div', { class: 'row', style: 'margin-bottom:16px' },
    ...state.rigs.map((r) =>
      h('button', {
        class: `btn sm ${r.id === rig.id ? 'primary' : ''}`,
        onclick: () => selectRig(r.id),
      }, r.name),
    ),
  );

  // 左侧：喷嘴列表与编辑
  const listCard = h('div', { class: 'card' },
    h('h3', {}, `喷嘴清单（${rig.nozzles.length}）`,
      h('span', { class: 'tag' }, `跨宽 ${rig.span}m · 梁高 ${rig.gantryHeight}m`),
    ),
    h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('button', { class: 'btn sm', onclick: () => addNozzle(rig.id) }, '＋ 添加喷嘴'),
    ),
    h('div', { class: 'nozzle-list', id: 'nozzle-list' }),
  );

  // 右侧：俯视/正视角度示意 + 架体参数
  const schematic = h('div', { id: 'rig-schematic-host' }, buildSchematic(rig));
  const paramCard = h('div', { class: 'card' },
    h('h3', {}, '架体参数'),
    slider(rig, 'span', '跨宽 (m)', 1.8, 3.2, 0.05, () => refresh()),
    slider(rig, 'gantryHeight', '顶梁高度 (m)', 1.8, 2.8, 0.05, () => refresh()),
    h('div', { class: 'muted', style: 'font-size:12px;margin-top:8px;line-height:1.7' },
      '角度约定：pitch 为偏离垂直向下的倾角（0° 垂直向下，90° 水平）；yaw 为水平方位角（0° 朝 +X 车头方向，90° 朝车身右侧 +Z）。',
    ),
    h('button', {
      class: 'btn danger sm',
      style: 'margin-top:14px',
      onclick: () => deleteRig(rig.id),
      ...(rig.builtin ? { disabled: true } : {}),
    }, '删除该喷嘴架'),
  );

  clear(container);
  container.append(head, rigTabs, h('div', { class: 'grid cols-2' }, listCard, h('div', {}, schematic, paramCard)));
  renderNozzleList(rig);
}

function buildSchematic(rig: NozzleRig): HTMLElement {
  // SVG 正视示意（沿 X 看）：顶喷在梁上，侧喷在两侧立柱，线段按 pitch/yaw 投影
  const W = 460, H = 320, pad = 40;
  const scale = (H - pad * 2) / rig.gantryHeight;
  const toX = (z: number) => W / 2 + z * scale;
  const toY = (y: number) => H - pad - y * scale;
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.style.background = '#0a1220';
  svg.style.borderRadius = '8px';

  const line = (x1: number, y1: number, x2: number, y2: number, color: string, width = 2, dash = '') => {
    const el = document.createElementNS(svgNs, 'line');
    el.setAttribute('x1', String(x1)); el.setAttribute('y1', String(y1));
    el.setAttribute('x2', String(x2)); el.setAttribute('y2', String(y2));
    el.setAttribute('stroke', color); el.setAttribute('stroke-width', String(width));
    if (dash) el.setAttribute('stroke-dasharray', dash);
    svg.append(el);
  };
  // 龙门架
  line(toX(-rig.span / 2), toY(0), toX(-rig.span / 2), toY(rig.gantryHeight), '#4b6285', 3);
  line(toX(rig.span / 2), toY(0), toX(rig.span / 2), toY(rig.gantryHeight), '#4b6285', 3);
  line(toX(-rig.span / 2), toY(rig.gantryHeight), toX(rig.span / 2), toY(rig.gantryHeight), '#4b6285', 3);
  // 车辆轮廓（1.8m 宽示意 SUV）
  line(toX(-0.9), toY(0), toX(-0.9), toY(1.45), '#2c4060', 2, '5 4');
  line(toX(0.9), toY(0), toX(0.9), toY(1.45), '#2c4060', 2, '5 4');
  line(toX(-0.9), toY(1.45), toX(0.9), toY(1.45), '#2c4060', 2, '5 4');

  for (const n of rig.nozzles) {
    if (!n.enabled) continue;
    const dir = nozzleDirection(n.yawDeg, n.pitchDeg);
    const len = 0.85;
    // 正视投影：Z 横、Y 纵；X 分量在正视图中不可见，用透明度提示
    const x1 = toX(n.position[2]);
    const y1 = toY(n.position[1]);
    const x2 = toX(n.position[2] + dir[2] * len);
    const y2 = toY(n.position[1] + dir[1] * len);
    line(x1, y1, x2, y2, KIND_COLOR[n.kind], 1.6);
    const c = document.createElementNS(svgNs, 'circle');
    c.setAttribute('cx', String(x1)); c.setAttribute('cy', String(y1)); c.setAttribute('r', '4');
    c.setAttribute('fill', KIND_COLOR[n.kind]);
    svg.append(c);
  }
  return h('div', { class: 'card' }, h('h3', {}, '正视喷束示意（沿车长方向看）'), svg);
}

function renderNozzleList(rig: NozzleRig): void {
  const wrap = document.getElementById('nozzle-list');
  if (!wrap) return;
  clear(wrap);
  rig.nozzles.forEach((n, idx) => {
    const dir = nozzleDirection(n.yawDeg, n.pitchDeg);
    const item = h('div', { class: `nozzle-item ${n.enabled ? '' : ''}`, style: n.enabled ? '' : 'opacity:.5' },
      h('div', { class: 'nozzle-head' },
        h('div', { class: 'row' },
          h('strong', {}, `${idx + 1}. ${n.label}`),
          h('span', { class: 'pill', style: `color:${KIND_COLOR[n.kind]};border-color:${KIND_COLOR[n.kind]}55` }, KIND_LABEL[n.kind]),
        ),
        h('div', { class: 'row' },
          h('label', { class: 'checkline' },
            Object.assign(document.createElement('input'), { type: 'checkbox', checked: n.enabled, onchange: (e: Event) => {
              n.enabled = (e.target as HTMLInputElement).checked;
              void persist(rig);
            } }),
            '启用',
          ),
          h('button', { class: 'btn sm danger', onclick: () => removeNozzle(rig.id, n.id) }, '×'),
        ),
      ),
      h('div', { class: 'muted mono', style: 'font-size:11.5px;margin-bottom:8px' },
        `位置 (${n.position.map((v) => fmt(v, 2)).join(', ')})  方向 [${dir.map((v) => fmt(v, 3)).join(', ')}]`,
      ),
      nozzleSlider(n, 'pitchDeg', 'pitch 倾角°', 0, 90, 1, rig),
      nozzleSlider(n, 'yawDeg', 'yaw 方位°', -180, 180, 1, rig),
      nozzleSlider(n, 'flowLpm', '流量 L/min', 0.5, 8, 0.1, rig),
      nozzleSlider(n, 'coneDeg', '锥角°', 5, 60, 1, rig),
      nozzleSlider(n, 'reach', '射程 m', 0.8, 3.2, 0.05, rig),
    );
    wrap.append(item);
  });
}

function nozzleSlider(n: Nozzle, key: keyof Nozzle, label: string, min: number, max: number, step: number, rig: NozzleRig): HTMLElement {
  const val = h('span', { class: 'val' }, String(n[key]));
  const input = h('input', { type: 'range', min, max, step, value: String(n[key] as number) }) as HTMLInputElement;
  input.addEventListener('input', () => {
    (n[key] as number) = parseFloat(input.value);
    val.textContent = input.value;
  });
  input.addEventListener('change', () => void persist(rig));
  return h('div', { class: 'slider-row' }, h('span', { class: 'muted' }, label), input, val);
}

function slider(rig: NozzleRig, key: keyof NozzleRig, label: string, min: number, max: number, step: number, onChange: () => void): HTMLElement {
  const val = h('span', { class: 'val' }, String(rig[key]));
  const input = h('input', { type: 'range', min, max, step, value: String(rig[key] as number) }) as HTMLInputElement;
  input.addEventListener('input', () => {
    (rig[key] as number) = parseFloat(input.value);
    val.textContent = input.value;
  });
  input.addEventListener('change', () => { void persist(rig); onChange(); });
  return h('div', { class: 'slider-row', style: 'grid-template-columns:120px 1fr 60px' }, h('span', { class: 'muted' }, label), input, val);
}

async function persist(rig: NozzleRig): Promise<void> {
  await repository.rigs.save(rig);
  const rigs = await repository.rigs.list();
  update({ rigs });
  // 局部刷新喷嘴清单与正视示意（保留页面滚动与展开状态）
  renderNozzleList(rig);
  const svgHost = document.getElementById('rig-schematic-host');
  if (svgHost) {
    clear(svgHost);
    svgHost.append(buildSchematic(rig));
  }
}

function refresh(): void {
  navigate('rigs');
}

function selectRig(id: string): void {
  update({ selectedRigId: id });
  navigate('rigs');
}

async function cloneRig(id: string): Promise<void> {
  const src = getState().rigs.find((r) => r.id === id)!;
  const clone: NozzleRig = {
    ...JSON.parse(JSON.stringify(src)),
    id: uid('rig'),
    name: `${src.name}（副本）`,
    builtin: false,
    updatedAt: Date.now(),
  };
  await repository.rigs.save(clone);
  const rigs = await repository.rigs.list();
  update({ rigs, selectedRigId: clone.id });
  toast('喷嘴架已复制', 'ok');
  navigate('rigs');
}

async function createRig(): Promise<void> {
  const rig: NozzleRig = {
    id: uid('rig'),
    name: `自定义喷嘴架 ${getState().rigs.length + 1}`,
    span: 2.6,
    gantryHeight: 2.35,
    nozzles: [],
    builtin: false,
    updatedAt: Date.now(),
  };
  await repository.rigs.save(rig);
  const rigs = await repository.rigs.list();
  update({ rigs, selectedRigId: rig.id });
  toast('已新建空喷嘴架，请添加喷嘴', 'ok');
  navigate('rigs');
}

async function addNozzle(rigId: string): Promise<void> {
  const rig = getState().rigs.find((r) => r.id === rigId)!;
  const n: Nozzle = {
    id: uid('nz'),
    label: `自定义喷 ${rig.nozzles.length + 1}`,
    kind: 'highPressure',
    position: [0, rig.gantryHeight, 0] as Vec3,
    yawDeg: 0,
    pitchDeg: 0,
    flowLpm: 3,
    coneDeg: 25,
    reach: 2.2,
    enabled: true,
  };
  rig.nozzles.push(n);
  await persist(rig);
}

async function removeNozzle(rigId: string, nozzleId: string): Promise<void> {
  const rig = getState().rigs.find((r) => r.id === rigId)!;
  rig.nozzles = rig.nozzles.filter((n) => n.id !== nozzleId);
  await persist(rig);
}

async function deleteRig(id: string): Promise<void> {
  await repository.rigs.remove(id);
  const rigs = await repository.rigs.list();
  update({ rigs, selectedRigId: rigs[0]?.id ?? null });
  toast('喷嘴架已删除', 'info');
  navigate('rigs');
}
