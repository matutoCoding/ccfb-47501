import type { AppState } from '../app/store';
import { store } from '../app/store';
import { h, mount, slider, toast } from '../app/dom';
import type { NozzleSpec } from '../sim/types';
import { createDefaultRack, nozzleDirection, nozzleWorldPosition } from '../sim/nozzle';
import { createPreviewCanvas, drawRackPreview } from '../app/preview';

export function renderRackPage(root: HTMLElement, s: AppState): void {
  const rack = s.rack;

  const updateNozzle = (id: string, patch: Partial<NozzleSpec>) => {
    store.mutate((d) => {
      const n = d.rack.nozzles.find((q) => q.id === id);
      if (n) Object.assign(n, patch);
    });
  };

  const railLabel = { top: '顶架', left: '左侧架', right: '右侧架' } as const;
  const kindColor: Record<string, string> = {
    高压水: '#7db4ff',
    泡沫: '#f2f6ef',
    预洗水: '#7fe0b8',
    风干: '#ffb86b',
  };

  const rows = rack.nozzles.map((n) =>
    h('tr', {}, [
      h('td', { text: railLabel[n.rail] }),
      h('td', { class: 'mono', text: n.railPos.toFixed(2) }),
      h('td', { class: 'mono', text: n.xOffset.toFixed(2) }),
      h('td', {}, h('span', { style: `color:${kindColor[n.kind]}`, text: n.kind })),
      angleCell(n.tiltDeg, (v) => updateNozzle(n.id, { tiltDeg: v })),
      angleCell(n.skewDeg, (v) => updateNozzle(n.id, { skewDeg: v })),
      h('td', { class: 'mono' },
        h('input', {
          type: 'number',
          min: '0.2',
          max: '12',
          step: '0.1',
          value: String(n.flowLpm),
          onChange: (e: Event) => updateNozzle(n.id, { flowLpm: Number((e.target as HTMLInputElement).value) }),
        }),
      ),
      h('td', { class: 'mono' },
        h('input', {
          type: 'number',
          min: '5',
          max: '90',
          step: '1',
          value: String(n.coneDeg),
          onChange: (e: Event) => updateNozzle(n.id, { coneDeg: Number((e.target as HTMLInputElement).value) }),
        }),
      ),
      h('td', {},
        h('input', {
          type: 'checkbox',
          checked: n.enabled,
          onChange: (e: Event) => updateNozzle(n.id, { enabled: (e.target as HTMLInputElement).checked }),
        }),
      ),
    ]),
  );

  const table = h('table', {}, [
    h('thead', {}, h('tr', {}, [
      h('th', { text: '架体' }),
      h('th', { text: '架位(m)' }),
      h('th', { text: '纵向偏移' }),
      h('th', { text: '类型' }),
      h('th', { text: '俯仰角°' }),
      h('th', { text: '偏摆角°' }),
      h('th', { text: '流量 L/min' }),
      h('th', { text: '锥角°' }),
      h('th', { text: '启用' }),
    ])),
    h('tbody', {}, rows),
  ]);

  const setAll = (patch: Partial<NozzleSpec>) => {
    store.mutate((d) => {
      for (const n of d.rack.nozzles) Object.assign(n, patch);
    });
  };
  const tiltGroup = (rail: NozzleSpec['rail'], deg: number) => {
    store.mutate((d) => {
      for (const n of d.rack.nozzles) if (n.rail === rail) n.tiltDeg = deg;
    });
  };

  const schemePanel = h('div', { class: 'panel' }, [
    h('h2', { text: '喷嘴方案(IndexedDB)' }),
    h('div', { class: 'row wrap' }, [
      h('button', {
        class: 'primary',
        text: '保存当前为新方案',
        onClick: async () => {
          const name = prompt('方案名称', `方案-${new Date().toLocaleString('zh-CN', { hour12: false })}`);
          if (!name) return;
          await store.persistScheme(name, '手工调参保存');
          toast('方案已保存到 IndexedDB');
        },
      }),
      h('button', {
        text: '恢复出厂默认',
        onClick: () => {
          store.set({ rack: createDefaultRack() });
          toast('已恢复出厂喷嘴架');
        },
      }),
    ]),
    h('h3', { text: '已存方案' }),
    h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
      s.schemes.map((sc) =>
        h('div', { class: 'card', style: 'cursor:default' }, [
          h('div', { class: 'row' }, [
            h('div', { class: 'name', text: sc.name }),
            h('span', { class: 'spacer' }),
            h('button', {
              text: '载入',
              onClick: () => {
                store.loadScheme(sc);
                toast(`已载入方案:${sc.name}`);
              },
            }),
            h('button', {
              class: 'danger',
              text: '删除',
              onClick: async () => {
                if (confirm(`删除方案 ${sc.name}?`)) {
                  await store.deleteScheme(sc.id);
                  toast('方案已删除');
                }
              },
            }),
          ]),
          h('div', { class: 'meta', text: sc.note || '无备注' }),
          sc.lastReport
            ? h('div', { class: 'meta', text: `最近评估:覆盖 ${(sc.lastReport.coverage * 100).toFixed(1)}% · 用水 ${sc.lastReport.waterLiters.toFixed(0)} L · 盲区 ${sc.lastReport.blindCount} 处` })
            : h('div', { class: 'meta muted', text: '尚未在覆盖检查页评估' }),
        ]),
      ),
    ),
    h('h3', { text: '批量动作' }),
    h('div', { class: 'row wrap' }, [
      h('button', { text: '全部启用', onClick: () => setAll({ enabled: true }) }),
      h('button', { text: '全部停用', onClick: () => setAll({ enabled: false }) }),
      h('button', { text: '顶架俯仰 0°', onClick: () => tiltGroup('top', 0) }),
      h('button', { text: '顶架前倾 15°', onClick: () => tiltGroup('top', 15) }),
      h('button', { text: '侧架俯角 25°', onClick: () => {
        store.mutate((d) => {
          for (const n of d.rack.nozzles) if (n.rail !== 'top') n.tiltDeg = -25;
        });
      } }),
    ]),
    h('h3', { text: '架体几何' }),
    field('顶架高度 (m)', rack.topY, 1.8, 2.8, 0.01, (v) => store.mutate((d) => { d.rack.topY = v; })),
    field('侧架半宽 (m)', rack.sideZ, 1.0, 1.8, 0.01, (v) => store.mutate((d) => { d.rack.sideZ = v; })),
    field('侧架顶高 (m)', rack.sideTopY, 1.4, 2.4, 0.01, (v) => store.mutate((d) => { d.rack.sideTopY = v; })),
  ]);

  const previewHost = h('div', { class: 'panel', style: 'display:flex;flex-direction:column' }, [
    h('h2', { text: '喷嘴几何预览(侧视/正视)' }),
    h('p', { class: 'muted', text: '线条为每只喷嘴的中性喷射方向(不含锥角展开);角度修改即时生效,与仿真射线同一函数 nozzleDirection 计算。' }),
    h('div', { id: 'rack-preview', style: 'height:360px' }),
    h('div', { id: 'rack-preview2', style: 'height:300px' }),
  ]);

  mount(root, h('div', { class: 'grid-2', style: 'grid-template-columns: 420px minmax(0,1fr)' }, [
    schemePanel,
    h('div', { style: 'display:flex;flex-direction:column;gap:14px;min-height:0' }, [
      h('div', { class: 'panel' }, [h('h2', { text: `喷嘴明细(共 ${rack.nozzles.length} 只)` }), table]),
      previewHost,
    ]),
  ]));

  // 挂载两个 2D 预览;尺寸变化(ResizeObserver)或数据变化都触发重画
  const c1 = createPreviewCanvas(document.getElementById('rack-preview')!);
  const c2 = createPreviewCanvas(document.getElementById('rack-preview2')!);
  const redraw = () => drawRackPreview(c1, c2, store.get().rack, store.get().selectedVehicleId, store.get().vehicles);
  c1.onResize(redraw);
  c2.onResize(redraw);
  redraw();
  store.subscribe(redraw);

  // 方向向量自检提示
  const sample = rack.nozzles[0];
  if (sample) {
    const d = nozzleDirection(sample);
    const p = nozzleWorldPosition(rack, sample);
    console.debug('[rack] sample nozzle', sample.id, 'pos=', p, 'dir=', d);
  }
}

function angleCell(value: number, onChange: (v: number) => void): HTMLElement {
  return h('td', {},
    h('input', {
      type: 'number',
      min: '-89',
      max: '89',
      step: '1',
      value: String(value),
      onChange: (e: Event) => onChange(Number((e.target as HTMLInputElement).value)),
    }),
  );
}

function field(label: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLElement {
  return h('label', { class: 'field' }, [
    h('span', { text: label }),
    slider(value, min, max, step, '', onChange),
  ]);
}
