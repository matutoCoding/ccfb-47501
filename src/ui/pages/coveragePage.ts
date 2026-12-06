import type { CoverageResult, NozzleRig } from '../../types';
import { runCoverageEngine } from '../../core/coverage';
import { buildVehicleMesh, BODY_PARTS } from '../../core/vehicleMesh';
import { compareRigs, waterCost } from '../../core/water';
import { getState } from '../../store';
import { clear, fmt, h, pct } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage } from '../router';

export function registerCoveragePage(): void {
  registerPage({ id: 'coverage', label: '覆盖检查', icon: '🔍', mount });
}

function mount(container: HTMLElement): void {
  const state = getState();
  const vehicle = state.vehicles.find((v) => v.id === state.sim.vehicleId) ?? state.vehicles[0]!;
  const rig = state.rigs.find((r) => r.id === state.sim.rigId) ?? state.rigs[0]!;
  const program = state.programs.find((p) => p.id === state.sim.programId) ?? state.programs[0]!;

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '覆盖检查与盲区识别'),
      h('p', { class: 'page-desc' }, 'CPU 光线投射引擎与仿真粒子共用同一喷嘴几何函数；低覆盖体素自动聚类为盲区框'),
    ),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => navigate('simulation') }, '← 返回仿真'),
      h('button', { class: 'btn primary', id: 'run-btn' }, '▶ 运行覆盖检查'),
    ),
  );

  const summaryHost = h('div', {});
  const partHost = h('div', { class: 'card' }, h('h3', {}, '分部位覆盖率'), h('div', { class: 'empty' }, '尚未运行检查'));
  const blindHost = h('div', { class: 'card' }, h('h3', {}, '覆盖盲区（自动框选）'), h('div', { class: 'empty' }, '尚未运行检查'));
  const compareHost = h('div', { class: 'card' }, h('h3', {}, '不同喷嘴架方案用水量对比'), buildCompareTable(state.rigs, program));

  clear(container);
  container.append(
    head,
    h('div', { class: 'card', style: 'margin-bottom:16px' },
      h('div', { class: 'row between' },
        h('div', {},
          h('strong', {}, `${vehicle.name}`),
          h('span', { class: 'muted', style: 'margin-left:10px' }, `${rig.name} · ${program.name}`),
        ),
        h('span', { class: 'muted mono', style: 'font-size:12px' }, '确定性随机种子，结果可复算'),
      ),
    ),
    summaryHost,
    h('div', { class: 'grid cols-2', style: 'margin-top:16px' }, partHost, blindHost),
    h('div', { style: 'margin-top:16px' }, compareHost),
  );

  document.getElementById('run-btn')!.addEventListener('click', () => run());

  async function run(): Promise<void> {
    const btn = document.getElementById('run-btn') as HTMLButtonElement;
    btn.setAttribute('disabled', '');
    btn.textContent = '计算中…（光线投射扫描全车通过过程）';
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    let result: CoverageResult;
    try {
      const mesh = buildVehicleMesh(vehicle);
      result = runCoverageEngine(vehicle, mesh, rig, program, {
        raysPerNozzle: 10,
        timeStepSec: 0.12,
        cleanDose: 1.0,
        blindCellSize: 0.32,
        blindCoverageThreshold: 0.55,
      });
    } catch (err) {
      toast(`检查失败：${String(err)}`, 'err', 5000);
      btn.removeAttribute('disabled');
      btn.textContent = '▶ 运行覆盖检查';
      return;
    }
    const elapsed = (performance.now() - t0).toFixed(0);
    renderSummary(summaryHost, result, elapsed);
    renderParts(partHost, result);
    renderBlind(blindHost, result);
    btn.removeAttribute('disabled');
    btn.textContent = '▶ 重新运行检查';
    toast(`检查完成，耗时 ${elapsed}ms，识别盲区 ${result.blindBoxes.length} 处`, result.blindBoxes.length ? 'info' : 'ok', 3600);
  }
}

function renderSummary(host: HTMLElement, r: CoverageResult, elapsed: string): void {
  clear(host);
  const cov = r.overallCoverage;
  const cards = [
    ['全车覆盖率', pct(cov), cov >= 0.9 ? 'good' : cov >= 0.75 ? 'warn' : 'bad'],
    ['湿润达标面积', pct(r.wetAreaRatio), r.wetAreaRatio >= 0.85 ? 'good' : 'warn'],
    ['盲区数量', String(r.blindBoxes.length), r.blindBoxes.length === 0 ? 'good' : 'bad'],
    ['单车用水量', `${fmt(r.totalWaterLiters, 1)} L`, ''],
  ];
  host.append(
    h('div', { class: 'stat-cards' },
      ...cards.map(([k, v, cls]) =>
        h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: `v ${cls}` }, v)),
      ),
    ),
    h('div', { class: 'muted', style: 'font-size:12px;margin-top:10px' },
      `仿真通过时长 ${fmt(r.durationSec, 1)}s · 引擎耗时 ${elapsed}ms · 判定阈值：采样点覆盖率 ≥ 55% 记为达标`,
    ),
  );
}

function renderParts(host: HTMLElement, r: CoverageResult): void {
  clear(host);
  host.append(h('h3', {}, '分部位覆盖率'));
  for (const part of BODY_PARTS) {
    const c = r.byPart[part] ?? 0;
    const color = c >= 0.9 ? 'var(--ok)' : c >= 0.7 ? 'var(--warn)' : 'var(--bad)';
    host.append(
      h('div', { style: 'margin-bottom:9px' },
        h('div', { class: 'row between', style: 'margin-bottom:4px' },
          h('span', { class: 'muted' }, part),
          h('strong', { class: 'mono', style: `color:${color}` }, pct(c)),
        ),
        h('div', { style: 'height:7px;background:var(--bg-2);border-radius:4px;overflow:hidden' },
          h('div', { style: `height:100%;width:${pct(c, 1)};background:${color};border-radius:4px;transition:width .3s` }),
        ),
      ),
    );
  }
}

function renderBlind(host: HTMLElement, r: CoverageResult): void {
  clear(host);
  host.append(h('h3', {}, '覆盖盲区（自动框选）', h('span', { class: 'tag' }, `共 ${r.blindBoxes.length} 处`)));
  if (r.blindBoxes.length === 0) {
    host.append(h('div', { class: 'empty' }, '✅ 未发现低于阈值的连通盲区，覆盖良好'));
    return;
  }
  const table = h('table', { class: 'table' },
    h('thead', {}, h('tr', {},
      h('th', {}, '#'), h('th', {}, '部位'), h('th', {}, '中心位置 (m)'),
      h('th', {}, '框尺寸 (m)'), h('th', {}, '区域覆盖率'),
    )),
    h('tbody', {},
      ...r.blindBoxes.map((b, i) => h('tr', {},
        h('td', {}, String(i + 1)),
        h('td', {}, h('span', { class: 'pill bad' }, b.part)),
        h('td', { class: 'mono' }, b.center.map((v) => fmt(v, 2)).join(', ')),
        h('td', { class: 'mono' }, b.size.map((v) => fmt(v, 2)).join(' × ')),
        h('td', { class: 'mono' }, h('span', { style: 'color:var(--bad)' }, pct(b.avgCoverage))),
      )),
    ),
  );
  host.append(h('div', { class: 'list-scroll' }, table));
  host.append(h('div', { class: 'muted', style: 'font-size:12px;margin-top:8px' },
    '盲区框按 0.32m 体素聚类六邻域连通生成；仿真页面中红框与本表位置一致（同一车辆平移坐标）。'));
}

function buildCompareTable(rigs: NozzleRig[], program: ReturnType<typeof getState>['programs'][number]): HTMLElement {
  const rows = compareRigs(rigs, program);
  const minWater = Math.min(...rows.map((r) => r.totalLiters));
  const maxWater = Math.max(...rows.map((r) => r.totalLiters));
  const price = 8.5; // 与门店配置默认水价保持一致（展示用）
  return h('div', {},
    h('div', { class: 'muted', style: 'font-size:12.5px;margin-bottom:10px' },
      `同一程序「${program.name}」下各喷嘴架方案的单车用水（水价按 ${price} 元/吨估算，门店页可改）`,
    ),
    h('table', { class: 'table' },
      h('thead', {}, h('tr', {},
        h('th', {}, '喷嘴架方案'), h('th', {}, '启用喷嘴'),
        h('th', {}, '总用水 (L/车)'), h('th', {}, '水费 (元/车)'),
        h('th', {}, '相对最省方案'), h('th', {}, '分段用水 (L)'),
      )),
      h('tbody', {},
        ...rows.map((row) => {
          const delta = row.totalLiters - minWater;
          const ratio = maxWater > minWater ? (row.totalLiters - minWater) / (maxWater - minWater) : 0;
          return h('tr', {},
            h('td', {}, row.rigName),
            h('td', { class: 'mono' }, String(row.activeNozzles)),
            h('td', { class: 'mono' }, h('strong', { style: delta === 0 ? 'color:var(--ok)' : 'color:var(--warn)' }, fmt(row.totalLiters, 1))),
            h('td', { class: 'mono' }, fmt(waterCost(row.totalLiters, price), 2)),
            h('td', { class: 'mono' }, delta === 0 ? h('span', { class: 'pill ok' }, '最省') : `+${fmt(delta, 1)} L`),
            h('td', {},
              h('div', { style: 'width:120px;height:8px;border-radius:4px;background:var(--bg-2);overflow:hidden' },
                h('div', { style: `height:100%;width:${Math.round(30 + ratio * 70)}%;background:linear-gradient(90deg,#38bdf8,#22d3ee)` })),
            ),
          );
        }),
      ),
    ),
  );
}
