import type { AppState } from '../app/store';
import { store } from '../app/store';
import { h, mount, pct, toast } from '../app/dom';
import { Simulator } from '../sim/simulator';
import { surfaceName } from '../sim/vehicle';
import { waterUsageLiters } from '../sim/program';
import type { BlindComponent } from '../sim/coverage';
import type { VehicleSpec } from '../sim/types';

interface EvalResult {
  vehicle: VehicleSpec;
  coverage: number;
  bySurface: number[];
  blind: BlindComponent[];
  water: number;
  rays: number;
  ms: number;
}

let lastResults: EvalResult[] = [];
let evaluating = false;

export function renderCoveragePage(root: HTMLElement, s: AppState): void {
  const runAll = h('button', { class: 'primary', text: '评估全部 10 款车型' }) as HTMLButtonElement;
  const runOne = h('button', { text: '仅评估当前车型' });
  const saveBtn = h('button', {
    text: '把结果存进当前方案',
    disabled: '',
    onClick: async () => {
      const cur = lastResults.find((r) => r.vehicle.id === s.selectedVehicleId);
      if (!cur) return toast('请先运行评估');
      const name = prompt('保存为方案名称', `覆盖优化-${new Date().toLocaleString('zh-CN', { hour12: false })}`);
      if (!name) return;
      await store.persistScheme(name, `覆盖率 ${pct(cur.coverage)},盲区 ${cur.blind.length} 处`, {
        vehicleId: cur.vehicle.id,
        coverage: cur.coverage,
        waterLiters: cur.water,
        blindCount: cur.blind.length,
      });
      toast('方案与评估摘要已存入 IndexedDB');
    },
  });

  const resultHost = h('div', {});
  const compareHost = h('div', {});

  const left = h('div', { class: 'panel' }, [
    h('h2', { text: '覆盖检查' }),
    h('p', { class: 'muted', text: '离线快速推完整洗车程序(无渲染,固定 1/60s 步长),逐喷嘴锥角射线经同一 DDA 求交器沉积覆盖网格,再做 4 邻接连通域分析输出盲区 AABB。' }),
    h('div', { class: 'row wrap', style: 'margin-bottom:12px' }, [runAll, runOne, saveBtn]),
    h('div', { id: 'eval-status', class: 'muted', text: '尚未运行' }),
    resultHost,
  ]);

  const right = h('div', { class: 'panel' }, [
    h('h2', { text: '喷嘴角度方案用水量对比' }),
    h('p', { class: 'muted', text: '对比当前编辑中的方案与 IndexedDB 中已存方案:同一洗车程序下,喷孔流量 × 阶段时长决定用水量;覆盖率来自最近一次评估缓存。' }),
    compareHost,
  ]);

  mount(root, h('div', { class: 'grid-2 equal' }, [left, right]));

  const evaluate = async (vehicles: VehicleSpec[]) => {
    if (evaluating) return;
    evaluating = true;
    runAll.disabled = true;
    runOne.disabled = true;
    const status = document.getElementById('eval-status')!;
    const results: EvalResult[] = [];
    const t0All = performance.now();
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      status.textContent = `评估中 ${i + 1}/${vehicles.length}:${v.name}`;
      await new Promise((r) => setTimeout(r, 0)); // 让出主线程,UI 可刷新
      const t0 = performance.now();
      const sim = new Simulator(
        v,
        JSON.parse(JSON.stringify(store.get().rack)),
        JSON.parse(JSON.stringify(store.get().program)),
      );
      sim.fastForward();
      const ms = performance.now() - t0;
      results.push({
        vehicle: v,
        coverage: sim.coverage.overallCoverage(),
        bySurface: [0, 1, 2, 3, 4, 5].map((k) => sim.coverage.surfaceCoverage(k)),
        blind: sim.blindComponents(),
        water: sim.waterUsedLiters,
        rays: sim.raysCast,
        ms,
      });
    }
    lastResults = results;
    evaluating = false;
    runAll.disabled = false;
    runOne.disabled = false;
    saveBtn.disabled = false;
    status.textContent = `完成 ${results.length} 款,总耗时 ${(performance.now() - t0All).toFixed(0)} ms`;
    renderResults(resultHost, results);
    renderCompare(compareHost, s);
  };

  runAll.addEventListener('click', () => evaluate(store.get().vehicles));
  runOne.addEventListener('click', () => {
    const v = store.get().vehicles.find((q) => q.id === store.get().selectedVehicleId)!;
    evaluate([v]);
  });

  if (lastResults.length) renderResults(resultHost, lastResults);
  renderCompare(compareHost, s);
}

function renderResults(host: HTMLElement, results: EvalResult[]): void {
  const blocks = results.map((r) => {
    const worstSurface = r.bySurface.indexOf(Math.min(...r.bySurface));
    return h('div', { class: 'card', style: 'cursor:default;margin-bottom:10px' }, [
      h('div', { class: 'row' }, [
        h('div', { class: 'name', text: `${r.vehicle.bodyClass} · ${r.vehicle.name}` }),
        h('span', { class: 'spacer' }),
        h('span', { class: `tag ${r.coverage >= 0.95 ? 'sedan' : 'suv'}` , text: `总覆盖 ${pct(r.coverage)}` }),
        h('span', { class: r.blind.length ? 'tag suv' : 'tag sedan', text: `盲区 ${r.blind.length}` }),
      ]),
      h('div', { class: 'row wrap', style: 'margin:' + '8px 0;gap:14px;font-size:12px' }, [
        h('span', { class: 'muted', text: `用水 ${r.water.toFixed(1)} L` }),
        h('span', { class: 'muted', text: `射线 ${r.rays}` }),
        h('span', { class: 'muted', text: `求解 ${r.ms.toFixed(0)} ms` }),
        h('span', { class: worstSurface === 5 ? 'warn-text' : 'muted', text: `最弱面:${surfaceName(worstSurface)} ${pct(r.bySurface[worstSurface])}` }),
      ]),
      h('div', {},
        r.bySurface.map((c, i) =>
          h('div', { style: 'margin-bottom:4px' }, [
            h('div', { class: 'row', style: 'font-size:11px;justify-content:space-between' }, [
              h('span', { text: surfaceName(i) }),
              h('span', { class: c < 0.85 ? 'warn-text' : 'good-text', text: pct(c) }),
            ]),
            h('div', { class: `bar ${c < 0.85 ? 'warn' : ''}` }, h('i', { style: `width:${pct(c, 1)}` })),
          ]),
        ),
      ),
      r.blind.length
        ? h('details', {}, [
          h('summary', { class: 'warn-text', style: 'cursor:pointer;margin-top:6px', text: `盲区明细(${r.blind.length} 处连通域)` }),
          h('table', {}, [
            h('thead', {}, h('tr', {}, [
              h('th', { text: '所在面' }), h('th', { text: 'cell 数' }),
              h('th', { text: '占该面' }), h('th', { text: 'AABB 最小角 (m)' }), h('th', { text: 'AABB 最大角 (m)' }),
            ])),
            h('tbody', {},
              r.blind.slice(0, 15).map((b) =>
                h('tr', {}, [
                  h('td', { text: surfaceName(b.surfaceId) }),
                  h('td', { class: 'mono', text: String(b.cellCount) }),
                  h('td', { class: 'mono', text: pct(b.areaRatio) }),
                  h('td', { class: 'mono', text: b.min.map((q) => q.toFixed(2)).join(',') }),
                  h('td', { class: 'mono', text: b.max.map((q) => q.toFixed(2)).join(',') }),
                ]),
              ),
            ),
          ]),
        ])
        : h('div', { class: 'good-text', style: 'font-size:12px;margin-top:6px', text: '✓ 无显著盲区' }),
    ]);
  });
  host.replaceChildren(...blocks);
}

function renderCompare(host: HTMLElement, s: AppState): void {
  type Row = { name: string; water: number; coverage?: number; isCurrent: boolean };
  const rows: Row[] = [
    {
      name: `当前编辑中(${s.rack.name})`,
      water: waterUsageLiters(s.rack, s.program),
      coverage: lastResults[0]?.coverage,
      isCurrent: true,
    },
    ...s.schemes.map((sc) => ({
      name: sc.name,
      water: waterUsageLiters(sc.rack, s.program),
      coverage: sc.lastReport?.coverage,
      isCurrent: false,
    })),
  ];
  const maxWater = Math.max(...rows.map((r) => r.water), 1);
  host.replaceChildren(
    h('table', {}, [
      h('thead', {}, h('tr', {}, [
        h('th', { text: '方案' }), h('th', { text: '总用水 L' }), h('th', { text: '相对当前' }),
        h('th', { text: '用量条' }), h('th', { text: '缓存覆盖率' }),
      ])),
      h('tbody', {},
        rows.map((r) => {
          const cur = rows[0].water;
          const delta = r.isCurrent ? 0 : r.water - cur;
          return h('tr', { class: r.isCurrent ? 'selected' : '' }, [
            h('td', { text: r.name }),
            h('td', { class: 'mono', text: r.water.toFixed(1) }),
            h('td', { class: delta > 0.05 ? 'warn-text' : delta < -0.05 ? 'good-text' : 'muted', text: r.isCurrent ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} L` }),
            h('td', { style: 'width:180px' }, h('div', { class: 'bar' }, h('i', { style: `width:${(r.water / maxWater * 100).toFixed(1)}%` }))),
            h('td', { class: 'mono', text: r.coverage !== undefined ? pct(r.coverage) : '未评估' }),
          ]);
        }),
      ),
    ]),
    h('p', { class: 'muted', style: 'margin-top:10px', text: '注:用水量只统计液体阶段(预洗/泡沫/高压),风干段不计。调小喷孔流量或缩短高压段可直接降本,但需重新评估覆盖率与盲区。' }),
  );
}
