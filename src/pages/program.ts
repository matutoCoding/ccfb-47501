import type { AppState } from '../app/store';
import { store } from '../app/store';
import { h, mount, pct, slider, toast } from '../app/dom';
import type { NozzleKind, WashStage } from '../sim/types';
import { programTotalDuration, waterUsageByStage } from '../sim/program';

const KINDS: NozzleKind[] = ['预洗水', '泡沫', '高压水', '风干'];
const KIND_COLOR: Record<NozzleKind, string> = {
  预洗水: '#7fe0b8',
  泡沫: '#f2f6ef',
  高压水: '#7db4ff',
  风干: '#ffb86b',
};

export function renderProgramPage(root: HTMLElement, s: AppState): void {
  const program = s.program;
  const total = programTotalDuration(program);
  const usage = waterUsageByStage(s.rack, program);
  const totalWater = usage.reduce((a, b) => a + b.liters, 0);

  const updateStage = (id: string, patch: Partial<WashStage>) => {
    store.mutate((d) => {
      const st = d.program.stages.find((q) => q.id === id);
      if (st) Object.assign(st, patch);
    });
  };

  const addStage = () => {
    store.mutate((d) => {
      d.program.stages.push({
        id: `stage-${Date.now()}`,
        name: '自定义段',
        durationSec: 15,
        kinds: ['高压水'],
        pressureBar: 6,
      });
    });
  };

  const removeStage = (id: string) => {
    store.mutate((d) => {
      d.program.stages = d.program.stages.filter((q) => q.id !== id);
    });
  };

  const moveStage = (index: number, delta: number) => {
    store.mutate((d) => {
      const arr = d.program.stages;
      const j = index + delta;
      if (j < 0 || j >= arr.length) return;
      [arr[index], arr[j]] = [arr[j], arr[index]];
    });
  };

  const timeline = h('div', { class: 'row', style: 'height:46px;border-radius:8px;overflow:hidden;border:1px solid var(--border)' },
    program.stages.map((st) =>
      h('div', {
        style: `flex:${st.durationSec};background:${KIND_COLOR[st.kinds[0]]}22;border-right:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:12px;color:${KIND_COLOR[st.kinds[0]]}`,
        text: `${st.name} ${st.durationSec}s`,
        title: `${st.name} ${st.durationSec}s`,
      }),
    ),
  );

  const stageCards = program.stages.map((st, i) => {
    const liters = usage.find((u) => u.stageId === st.id)?.liters ?? 0;
    return h('div', { class: 'panel', style: 'padding:14px' }, [
      h('div', { class: 'row' }, [
        h('input', {
          value: st.name,
          onChange: (e: Event) => updateStage(st.id, { name: (e.target as HTMLInputElement).value }),
          style: 'font-weight:600',
        }),
        h('span', { class: 'spacer' }),
        h('button', { text: '↑', disabled: i === 0 ? '' : null, onClick: () => moveStage(i, -1) }),
        h('button', { text: '↓', disabled: i === program.stages.length - 1 ? '' : null, onClick: () => moveStage(i, 1) }),
        h('button', { class: 'danger', text: '删除', onClick: () => removeStage(st.id) }),
      ]),
      h('label', { class: 'field' }, [
        h('span', { text: `持续时长 ${st.durationSec} s` }),
        slider(st.durationSec, 5, 120, 1, '秒', (v) => updateStage(st.id, { durationSec: v })),
      ]),
      h('label', { class: 'field' }, [
        h('span', { text: `喷射压力 ${st.pressureBar} bar(决定水柱初速)` }),
        slider(st.pressureBar, 0.5, 15, 0.1, 'bar', (v) => updateStage(st.id, { pressureBar: v })),
      ]),
      h('label', { class: 'field' }, [
        h('span', { text: '启用喷嘴类型(可多选)' }),
        h('div', { class: 'row wrap' },
          KINDS.map((k) =>
            h('label', { class: 'row', style: 'gap:4px;font-size:12px' }, [
              h('input', {
                type: 'checkbox',
                checked: st.kinds.includes(k),
                onChange: (e: Event) => {
                  const on = (e.target as HTMLInputElement).checked;
                  const next = on ? [...st.kinds, k] : st.kinds.filter((q) => q !== k);
                  if (next.length === 0) return toast('每段至少保留一种类型');
                  updateStage(st.id, { kinds: next });
                },
              }),
              h('span', { style: `color:${KIND_COLOR[k]}`, text: k }),
            ]),
          ),
        ),
      ]),
      h('div', { class: 'muted', text: st.kinds.includes('风干') ? '风干段不计用水,加速车身水分蒸发' : `本段用水 ${liters.toFixed(1)} L(按喷孔标定流量)` }),
    ]);
  });

  const left = h('div', { class: 'panel' }, [
    h('h2', { text: '洗车程序' }),
    h('label', { class: 'field' }, [
      h('span', { text: '程序名称' }),
      h('input', { value: program.name, onChange: (e: Event) => store.mutate((d) => { d.program.name = (e.target as HTMLInputElement).value; }) }),
    ]),
    h('label', { class: 'field' }, [
      h('span', { text: `输送带速度 ${program.beltSpeed.toFixed(2)} m/s(车辆匀速通过)` }),
      slider(program.beltSpeed, 0.05, 0.3, 0.01, 'm/s', (v) => store.mutate((d) => { d.program.beltSpeed = v; })),
    ]),
    h('div', { class: 'stat-grid' }, [
      stat('总时长', `${total.toFixed(0)} s`),
      stat('车辆行程', `${(program.beltSpeed * total).toFixed(2)} m`),
      stat('总用水(理论)', `${totalWater.toFixed(1)} L`),
      stat('分段数', `${program.stages.length}`),
    ]),
    h('h3', { text: '阶段时间线' }),
    timeline,
    h('div', { style: 'margin-top:12px' }, h('button', { class: 'primary', text: '添加自定义段', onClick: addStage })),
    h('h3', { text: '分段用水量' }),
    h('table', {}, [
      h('thead', {}, h('tr', {}, [h('th', { text: '阶段' }), h('th', { text: '类型' }), h('th', { text: '时长' }), h('th', { text: '用水 L' }), h('th', { text: '占比' })])),
      h('tbody', {},
        usage.map((u) =>
          h('tr', {}, [
            h('td', { text: u.stageName }),
            h('td', { text: program.stages.find((q) => q.id === u.stageId)?.kinds.join('/') ?? '' }),
            h('td', { class: 'mono', text: `${program.stages.find((q) => q.id === u.stageId)?.durationSec ?? 0}s` }),
            h('td', { class: 'mono', text: u.liters.toFixed(1) }),
            h('td', { class: 'mono', text: pct(totalWater ? u.liters / totalWater : 0) }),
          ]),
        ),
      ),
    ]),
  ]);

  mount(root, h('div', { class: 'grid-2', style: 'grid-template-columns: 440px 1fr' }, [
    left,
    h('div', { style: 'display:flex;flex-direction:column;gap:12px;overflow:auto' }, stageCards),
  ]));
}

function stat(label: string, value: string): HTMLElement {
  return h('div', { class: 'stat' }, [
    h('div', { class: 'num', text: value }),
    h('div', { class: 'lbl', text: label }),
  ]);
}
