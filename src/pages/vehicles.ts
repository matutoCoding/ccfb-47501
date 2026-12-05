import type { AppState } from '../app/store';
import { store } from '../app/store';
import { download, h, mount, pct, readFileAsText, toast } from '../app/dom';
import type { VehicleSpec } from '../sim/types';
import { buildVehicleMesh, VEHICLE_LIBRARY } from '../sim/vehicle';

export function renderVehiclesPage(root: HTMLElement, s: AppState): void {
  const select = (id: string) => store.set({ selectedVehicleId: id });

  const cards = s.vehicles.map((v) => {
    const mesh = buildVehicleMesh(v);
    const cls = v.bodyClass === 'SUV' ? 'suv' : v.bodyClass === 'MPV' ? 'mpv' : 'sedan';
    return h(
      'div',
      {
        class: `card ${v.id === s.selectedVehicleId ? 'selected' : ''}`,
        onClick: () => select(v.id),
      },
      [
        h('div', { class: 'row' }, [
          h('div', { class: 'name', text: v.name }),
          h('span', { class: 'spacer' }),
          h('span', { class: `tag ${cls}`, text: v.bodyClass }),
        ]),
        h('div', { class: 'meta' }, [
          h('div', { text: `长×宽×高:${v.length.toFixed(2)} × ${v.width.toFixed(2)} × ${v.height.toFixed(2)} m` }),
          h('div', { text: `轴距:${v.wheelbase.toFixed(2)} m · 网格 ${mesh.indices.length / 3} 三角面` }),
          h('div', { text: `后视镜 ${v.mirrors.length} 只 · 控制截面 ${v.profile.length} 个` }),
        ]),
      ],
    );
  });

  const importInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    style: 'display:none',
    onChange: async (e: Event) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await readFileAsText(file)) as VehicleSpec | VehicleSpec[];
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const v of list) validateVehicle(v);
        for (const v of list) {
          v.id = `custom-${v.id}`;
          await store.addVehicle(v);
        }
        toast(`已导入 ${list.length} 款车型`);
      } catch (err) {
        toast(`导入失败:${String((err as Error).message)}`);
      }
      input.value = '';
    },
  }) as HTMLInputElement;

  const panel = h('div', { class: 'panel' }, [
    h('h2', { text: '车型库' }),
    h('p', { class: 'muted', text: `内置 ${VEHICLE_LIBRARY.length} 款测试车型(轿车/SUV/MPV),点击卡片选为当前仿真车型。车身由轮廓控制站参数化生成,渲染网格与碰撞/覆盖求交共用同一份网格。` }),
    h('div', { class: 'row', style: 'margin:10px 0' }, [
      h('button', {
        class: 'primary',
        text: '导入车型 JSON',
        onClick: () => importInput.click(),
      }),
      h('button', {
        text: '导出全部车型',
        onClick: () => download('vehicles.json', JSON.stringify(s.vehicles, null, 2)),
      }),
      importInput,
    ]),
    h('div', { class: 'card-list' }, cards),
  ]);

  const current = s.vehicles.find((v) => v.id === s.selectedVehicleId) ?? s.vehicles[0];
  const detail = h('div', { class: 'panel' }, [
    h('h2', { text: `截面参数 · ${current.name}` }),
    h('table', {}, [
      h('thead', {}, h('tr', {}, [
        h('th', { text: '纵向 x (m)' }),
        h('th', { text: '半宽 (m)' }),
        h('th', { text: '顶高 (m)' }),
        h('th', { text: '离地 (m)' }),
        h('th', { text: '圆角 (m)' }),
      ])),
      h('tbody', {},
        current.profile.map((p) =>
          h('tr', {}, [
            h('td', { class: 'mono', text: p.x.toFixed(2) }),
            h('td', { class: 'mono', text: p.halfWidth.toFixed(3) }),
            h('td', { class: 'mono', text: p.topY.toFixed(3) }),
            h('td', { class: 'mono', text: p.bottomY.toFixed(3) }),
            h('td', { class: 'mono', text: p.shoulderR.toFixed(3) }),
          ]),
        ),
      ),
    ]),
    h('h3', { text: '后视镜(背面为投诉高发盲区)' }),
    h('table', {}, [
      h('thead', {}, h('tr', {}, [
        h('th', { text: '中心 x/y/z (m)' }),
        h('th', { text: '半尺寸' }),
        h('th', { text: '镜面朝向' }),
      ])),
      h('tbody', {},
        current.mirrors.map((m) =>
          h('tr', {}, [
            h('td', { class: 'mono', text: m.center.map((q) => q.toFixed(2)).join(' / ') }),
            h('td', { class: 'mono', text: m.half.map((q) => q.toFixed(3)).join(' / ') }),
            h('td', { class: 'mono', text: m.normal.map((q) => q.toFixed(2)).join(' / ') }),
          ]),
        ),
      ),
    ]),
    h('p', { class: 'muted', style: 'margin-top:12px', text: `当前选中车型将用于喷淋仿真与覆盖检查:覆盖率基准 100% = 全部逻辑面 cell 湿润度 ≥ 0.25。` }),
  ]);

  mount(root, h('div', { class: 'grid-2', style: 'grid-template-columns: 1fr 460px' }, [panel, detail]));
  void pct;
}

function validateVehicle(v: VehicleSpec): void {
  const need = ['id', 'name', 'bodyClass', 'length', 'width', 'height', 'profile', 'mirrors'];
  for (const key of need) {
    if (!(key in v)) throw new Error(`缺少字段 ${key}`);
  }
  if (!Array.isArray(v.profile) || v.profile.length < 3) throw new Error('profile 至少需要 3 个控制截面');
  if (!Array.isArray(v.mirrors) || v.mirrors.length === 0) throw new Error('至少需要 1 只后视镜');
}
