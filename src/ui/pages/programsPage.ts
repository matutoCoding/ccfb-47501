import type { NozzleKind, WashProgram, WashStage, WashStageType } from '../../types';
import { repository } from '../../core/db';
import { getState, update } from '../../store';
import { uid } from '../../core/math';
import { clear, h } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage } from '../router';

const STAGE_META: Record<WashStageType, { label: string; color: string; kinds: NozzleKind[] }> = {
  prewash: { label: '预洗', color: '#38bdf8', kinds: ['prewash', 'highPressure'] },
  foam: { label: '泡沫', color: '#d8f3ff', kinds: ['foam', 'prewash'] },
  highPressure: { label: '高压', color: '#22d3ee', kinds: ['highPressure'] },
  dryer: { label: '风干', color: '#fbbf24', kinds: ['dryer'] },
};
const KIND_LABEL: Record<NozzleKind, string> = {
  highPressure: '高压水', foam: '泡沫', prewash: '预洗', dryer: '风干',
};

export function registerProgramsPage(): void {
  registerPage({ id: 'programs', label: '洗车程序', icon: '📋', mount });
}

function mount(container: HTMLElement): void {
  const state = getState();
  const selectedId = state.selectedProgramId ?? state.programs[0]?.id;
  const program = state.programs.find((p) => p.id === selectedId) ?? state.programs[0]!;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '洗车程序'),
      h('p', { class: 'page-desc' }, '按预洗 → 泡沫 → 高压 → 风干分段，控制时长、压力、泡沫浓度与输送链速度'),
    ),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => cloneProgram(program.id) }, '复制程序'),
      h('button', { class: 'btn primary', onclick: () => createProgram() }, '＋ 新建程序'),
    ),
  );

  const tabs = h('div', { class: 'row', style: 'margin-bottom:16px' },
    ...state.programs.map((p) =>
      h('button', {
        class: `btn sm ${p.id === program.id ? 'primary' : ''}`,
        onclick: () => select(p.id),
      }, p.name),
    ),
  );

  const totalSec = program.stages.reduce((a, s) => a + s.durationSec, 0);
  const speedVal = h('span', { class: 'val mono' }, `${program.conveyorSpeed} m/s`);
  const speedInput = h('input', {
    type: 'range', min: 0.1, max: 0.35, step: 0.01, value: String(program.conveyorSpeed),
  }) as HTMLInputElement;
  speedInput.addEventListener('input', () => {
    program.conveyorSpeed = parseFloat(speedInput.value);
    speedVal.textContent = `${program.conveyorSpeed} m/s`;
  });
  speedInput.addEventListener('change', () => void persist(program));

  const left = h('div', { class: 'card' },
    h('h3', {}, '程序分段', h('span', { class: 'tag' }, `总时长 ${totalSec}s`)),
    ...program.stages.map((stage, idx) => stageCard(program, stage, idx, totalSec)),
    h('button', {
      class: 'btn sm',
      onclick: () => addStage(program),
      ...(program.stages.length >= 6 ? { disabled: true } : {}),
    }, '＋ 添加分段'),
  );

  const right = h('div', {},
    h('div', { class: 'card', style: 'margin-bottom:16px' },
      h('h3', {}, '输送链速度（车辆匀速通过）'),
      h('div', { class: 'slider-row', style: 'grid-template-columns:120px 1fr 90px' },
        h('span', { class: 'muted' }, '链速 m/s'), speedInput, speedVal),
      h('div', { class: 'muted', style: 'font-size:12px;line-height:1.7' },
        `链速 ${program.conveyorSpeed} m/s 下，5m 长车身通过架体约需 ${(5 / program.conveyorSpeed).toFixed(1)} 秒；链速越快，同一部位受喷时间越短。`,
      ),
    ),
    timelineCard(program),
    h('div', { class: 'card', style: 'margin-top:16px' },
      h('h3', {}, '程序管理'),
      h('input', {
        type: 'text', value: program.name, style: 'width:100%;margin-bottom:12px',
        onchange: (e: Event) => {
          program.name = (e.target as HTMLInputElement).value;
          void persist(program);
        },
      }),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn danger sm',
          onclick: () => deleteProgram(program.id),
          ...(program.builtin ? { disabled: true } : {}),
        }, '删除程序'),
        program.builtin ? h('span', { class: 'muted', style: 'font-size:12px' }, '内置程序不可删除，可复制后修改') : null,
      ),
    ),
  );

  clear(container);
  container.append(head, tabs, h('div', { class: 'grid cols-2' }, left, right));
}

function stageCard(program: WashProgram, stage: WashStage, idx: number, totalSec: number): HTMLElement {
  const meta = STAGE_META[stage.type];
  const kindChecks = h('div', { class: 'row' },
    ...meta.kinds.map((k) => {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = stage.nozzleKinds.includes(k);
      cb.addEventListener('change', () => {
        if (cb.checked && !stage.nozzleKinds.includes(k)) stage.nozzleKinds.push(k);
        if (!cb.checked) stage.nozzleKinds = stage.nozzleKinds.filter((x) => x !== k);
        void persist(program);
      });
      return h('label', { class: 'checkline' }, cb, KIND_LABEL[k]);
    }),
  );

  return h('div', { class: 'prog-seg' },
    h('h4', {},
      h('span', { class: 'dot-stage', style: `background:${stage.color}` }),
      `${idx + 1}. ${stage.name}`,
      h('span', { class: 'pill', style: `color:${meta.color};border-color:${meta.color}55` }, meta.label),
      h('span', { class: 'muted mono', style: 'font-size:12px;margin-left:auto' }, `${Math.round((stage.durationSec / totalSec) * 100)}%`),
    ),
    rangeRow('时长 (秒)', stage.durationSec, 5, 90, 1, (v) => (stage.durationSec = v), () => persist(program)),
    rangeRow('工作压力 (bar)', stage.pressureBar, 0.5, 12, 0.1, (v) => (stage.pressureBar = v), () => persist(program)),
    stage.type === 'foam'
      ? rangeRow('泡沫浓度 (%)', stage.foamConcentration, 0.5, 8, 0.1, (v) => (stage.foamConcentration = v), () => persist(program))
      : null,
    h('div', { style: 'margin-top:6px' }, h('span', { class: 'muted', style: 'font-size:12px;display:block;margin-bottom:5px' }, '启用喷嘴类别'), kindChecks),
  );
}

function rangeRow(label: string, value: number, min: number, max: number, step: number, onInput: (v: number) => void, onCommit: () => void): HTMLElement {
  const val = h('span', { class: 'val mono' }, String(value));
  const input = h('input', { type: 'range', min, max, step, value: String(value) }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    onInput(v);
    val.textContent = input.value;
  });
  input.addEventListener('change', onCommit);
  return h('div', { class: 'slider-row' }, h('span', { class: 'muted' }, label), input, val);
}

function timelineCard(program: WashProgram): HTMLElement {
  const total = program.stages.reduce((a, s) => a + s.durationSec, 0);
  const bar = h('div', { style: 'display:flex;height:34px;border-radius:8px;overflow:hidden;border:1px solid var(--line)' });
  for (const s of program.stages) {
    bar.append(h('div', {
      style: `flex:${s.durationSec};background:${s.color}22;border-right:1px solid ${s.color};display:flex;align-items:center;justify-content:center;font-size:12px;color:${s.color}`,
      title: `${s.name} ${s.durationSec}s`,
    }, s.name));
  }
  return h('div', { class: 'card' },
    h('h3', {}, '分段时间线'),
    bar,
    h('div', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, `全程 ${total} 秒（不含车辆进出架体的输送时间）`),
  );
}

async function persist(program: WashProgram): Promise<void> {
  await repository.programs.save(program);
  const programs = await repository.programs.list();
  update({ programs });
  navigate('programs');
}

function select(id: string): void {
  update({ selectedProgramId: id });
  navigate('programs');
}

async function cloneProgram(id: string): Promise<void> {
  const src = getState().programs.find((p) => p.id === id)!;
  const clone: WashProgram = {
    ...JSON.parse(JSON.stringify(src)),
    id: uid('prg'),
    name: `${src.name}（副本）`,
    stages: src.stages.map((s) => ({ ...s, id: uid('stg') })),
    builtin: false,
    updatedAt: Date.now(),
  };
  await repository.programs.save(clone);
  const programs = await repository.programs.list();
  update({ programs, selectedProgramId: clone.id });
  toast('程序已复制', 'ok');
  navigate('programs');
}

async function createProgram(): Promise<void> {
  const program: WashProgram = {
    id: uid('prg'),
    name: `自定义程序 ${getState().programs.length + 1}`,
    conveyorSpeed: 0.18,
    stages: [
      { id: uid('stg'), type: 'prewash', name: '预洗', durationSec: 20, nozzleKinds: ['prewash'], pressureBar: 3, foamConcentration: 0, color: '#38bdf8' },
      { id: uid('stg'), type: 'highPressure', name: '高压冲洗', durationSec: 24, nozzleKinds: ['highPressure'], pressureBar: 8, foamConcentration: 0, color: '#22d3ee' },
    ],
    builtin: false,
    updatedAt: Date.now(),
  };
  await repository.programs.save(program);
  const programs = await repository.programs.list();
  update({ programs, selectedProgramId: program.id });
  toast('已创建新程序', 'ok');
  navigate('programs');
}

async function addStage(program: WashProgram): Promise<void> {
  const type: WashStageType = 'foam';
  program.stages.splice(program.stages.length - 1, 0, {
    id: uid('stg'), type, name: '泡沫包覆', durationSec: 24,
    nozzleKinds: [...STAGE_META[type].kinds], pressureBar: 2.5, foamConcentration: 3,
    color: STAGE_META[type].color,
  });
  await persist(program);
}

async function deleteProgram(id: string): Promise<void> {
  await repository.programs.remove(id);
  const programs = await repository.programs.list();
  update({ programs, selectedProgramId: programs[0]?.id ?? null });
  toast('程序已删除', 'info');
  navigate('programs');
}
