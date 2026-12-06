import type { VehicleClass, VehicleModel } from '../../types';
import { buildVehicleMesh, BODY_PARTS } from '../../core/vehicleMesh';
import { repository } from '../../core/db';
import { getState, update } from '../../store';
import { uid } from '../../core/math';
import { clear, fmt, h, pct } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage, type PageId } from '../router';

const CLASS_LABEL: Record<VehicleClass, string> = { sedan: '轿车', suv: 'SUV', mpv: 'MPV' };

export function registerVehiclesPage(): void {
  const page: PageId = 'vehicles';
  registerPage({ id: page, label: '车型', icon: '🚗', mount });
}

function mount(container: HTMLElement): void {
  const state = getState();
  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '车型库'),
      h('p', { class: 'page-desc' }, '十款内置测试车型（参数化轮廓生成网格），可复制后自定义尺寸与轮廓站'),
    ),
    h('div', { class: 'row' },
      h('button', {
        class: 'btn primary',
        onclick: () => createVehicle(),
      }, '＋ 新建车型'),
    ),
  );

  const grid = h('div', { class: 'grid cols-3' });
  for (const v of state.vehicles) {
    const mesh = buildVehicleMesh(v);
    const mirrorNote = v.note.includes('后视镜') ? h('span', { class: 'pill bad' }, '后视镜风险') : null;
    const card = h('div', { class: 'card' },
      h('h3', {}, v.name, h('span', { class: 'tag' }, CLASS_LABEL[v.vehicleClass])),
      h('div', { class: 'row', style: 'margin-bottom:10px' },
        h('span', { class: 'pill' }, `${fmt(v.length)}×${fmt(v.width)}×${fmt(v.height)} m`),
        v.builtin ? h('span', { class: 'pill ok' }, '内置') : h('span', { class: 'pill warn' }, '自定义'),
        mirrorNote,
      ),
      h('p', { class: 'muted', style: 'font-size:12.5px;min-height:48px;margin:4px 0 12px' }, v.note),
      h('div', { class: 'muted', style: 'font-size:12px;margin-bottom:10px' },
        `网格 ${mesh.positions.length / 3} 顶点 / ${mesh.triangles.length} 三角面 · ${BODY_PARTS.length} 个部位`,
      ),
      h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: () => editVehicle(v.id) }, '编辑轮廓'),
        h('button', { class: 'btn sm', onclick: () => cloneVehicle(v.id) }, '复制'),
        h('button', {
          class: 'btn sm danger',
          onclick: () => deleteVehicle(v.id),
          ...(v.builtin ? { disabled: true } : {}),
        }, '删除'),
      ),
    );
    grid.append(card);
  }

  clear(container);
  container.append(head, grid);
}

async function createVehicle(): Promise<void> {
  const base = getState().vehicles[0]!;
  const clone: VehicleModel = JSON.parse(JSON.stringify(base));
  clone.id = uid('veh');
  clone.name = '自定义车型';
  clone.builtin = false;
  clone.note = '用户自定义车型';
  await repository.vehicles.save(clone);
  refresh();
  toast('已创建自定义车型', 'ok');
  editVehicle(clone.id);
}

async function cloneVehicle(id: string): Promise<void> {
  const src = getState().vehicles.find((v) => v.id === id)!;
  const clone: VehicleModel = { ...JSON.parse(JSON.stringify(src)), id: uid('veh'), name: `${src.name}（副本）`, builtin: false };
  await repository.vehicles.save(clone);
  refresh();
  toast('车型已复制', 'ok');
}

async function deleteVehicle(id: string): Promise<void> {
  await repository.vehicles.remove(id);
  refresh();
  toast('车型已删除', 'info');
}

function refresh(): void {
  void repository.vehicles.list().then((vehicles) => {
    update({ vehicles });
    navigate('vehicles');
  });
}

// ---------- 编辑抽屉 ----------
async function editVehicle(id: string): Promise<void> {
  const state = getState();
  const original = state.vehicles.find((v) => v.id === id);
  if (!original) return;
  const draft: VehicleModel = JSON.parse(JSON.stringify(original));

  const overlay = h('div', {
    style: 'position:fixed;inset:0;background:rgba(4,9,18,.6);z-index:80;display:flex;justify-content:flex-end',
    onclick: (e: Event) => { if (e.target === overlay) overlay.remove(); },
  });
  const panel = h('div', {
    style: 'width:480px;max-width:94vw;height:100%;background:var(--panel);border-left:1px solid var(--line);padding:22px;overflow:auto',
  });
  overlay.append(panel);
  document.body.append(overlay);

  const nameInput = h('input', { type: 'text', value: draft.name }) as HTMLInputElement;
  const dims: { key: keyof VehicleModel; label: string; step: number }[] = [
    { key: 'length', label: '车长 (m)', step: 0.01 },
    { key: 'width', label: '车宽 (m)', step: 0.01 },
    { key: 'height', label: '车高 (m)', step: 0.01 },
    { key: 'groundClearance', label: '离地间隙 (m)', step: 0.005 },
  ];
  const dimInputs = new Map<string, HTMLInputElement>();

  panel.append(
    h('h2', { class: 'page-title', style: 'margin-bottom:16px' }, '编辑车型'),
    h('label', { class: 'field', style: 'margin-bottom:14px' }, '车型名称', nameInput),
    h('h3', { style: 'margin:8px 0 10px;font-size:14px' }, '整体尺寸'),
    ...dims.map((d) => {
      const inp = h('input', { type: 'number', step: d.step, value: String(draft[d.key] as number) }) as HTMLInputElement;
      dimInputs.set(d.key, inp);
      return h('div', { class: 'slider-row', style: 'grid-template-columns:130px 1fr 80px' }, h('span', { class: 'muted' }, d.label), inp, h('span', {}));
    }),
  );

  // 轮廓站编辑
  const stationWrap = h('div', { style: 'margin-top:16px' });
  panel.append(h('h3', { style: 'margin:14px 0 8px;font-size:14px' }, '轮廓站（x / 顶高 / 半宽，米）'), stationWrap);
  function renderStations() {
    clear(stationWrap);
    draft.stations.forEach((st, idx) => {
      stationWrap.append(h('div', { class: 'row', style: 'margin-bottom:6px' },
        h('span', { class: 'muted', style: 'width:34px' }, `#${idx + 1}`),
        numInput(st.x, (v) => (st.x = v), 0.01),
        numInput(st.topY, (v) => (st.topY = v), 0.01),
        numInput(st.halfWidth, (v) => (st.halfWidth = v), 0.01),
      ));
    });
  }
  renderStations();

  const noteInput = h('input', { type: 'text', value: draft.note }) as HTMLInputElement;
  panel.append(
    h('label', { class: 'field', style: 'margin:16px 0' }, '备注 / 投诉特征', noteInput),
    h('div', { class: 'row between' },
      h('button', { class: 'btn', onclick: () => overlay.remove() }, '取消'),
      h('button', {
        class: 'btn primary',
        onclick: () => {
          draft.name = nameInput.value || draft.name;
          draft.note = noteInput.value;
          for (const d of dims) {
            const v = parseFloat(dimInputs.get(d.key)!.value);
            if (Number.isFinite(v)) (draft[d.key] as number) = v;
          }
          void save();
        },
      }, '保存'),
    ),
  );

  async function save() {
    await repository.vehicles.save(draft);
    const vehicles = await repository.vehicles.list();
    update({ vehicles });
    overlay.remove();
    toast('车型已保存到 IndexedDB', 'ok');
    navigate('vehicles');
  }
}

function numInput(value: number, onChange: (v: number) => void, step: number): HTMLInputElement {
  const inp = h('input', { type: 'number', step, value: String(value), style: 'width:110px' }) as HTMLInputElement;
  inp.addEventListener('change', () => {
    const v = parseFloat(inp.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return inp;
}

// 供覆盖率页复用的标签
export { CLASS_LABEL, pct };
