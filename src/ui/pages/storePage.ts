import type { StoreConfig } from '../../types';
import { clearAll, exportAll, repository } from '../../core/db';
import { buildBuiltinVehicles } from '../../core/vehicles';
import { buildEconomyRig, buildStandardRig } from '../../core/rigs';
import { buildExpressProgram, buildStandardProgram } from '../../core/programs';
import { getState, update } from '../../store';
import { clear, download, h } from '../dom';
import { toast } from '../toast';
import { navigate, registerPage } from '../router';

interface StoreSettings {
  name: string;
  chainBrand: string;
  tunnelLength: number;
  conveyorSpeedDefault: number;
  waterPricePerTon: number;
}

const DEFAULT_SETTINGS: StoreSettings = {
  name: '示例门店 · 城东隧道店',
  chainBrand: '连锁洗车品牌',
  tunnelLength: 18,
  conveyorSpeedDefault: 0.18,
  waterPricePerTon: 8.5,
};

export function registerStorePage(): void {
  registerPage({ id: 'store', label: '门店配置', icon: '🏪', mount });
}

async function mount(container: HTMLElement): Promise<void> {
  const settings = await repository.settings.get<StoreSettings>('store', DEFAULT_SETTINGS);
  const state = getState();

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h2', { class: 'page-title' }, '门店配置'),
      h('p', { class: 'page-desc' }, '门店参数与全部车型/喷嘴架/程序数据均保存在浏览器 IndexedDB，可导出 JSON 交付设备厂或跨店同步'),
    ),
  );

  const inputs: Record<keyof StoreSettings, HTMLInputElement> = {} as Record<keyof StoreSettings, HTMLInputElement>;
  const defs: [keyof StoreSettings, string, string][] = [
    ['name', '门店名称', 'text'],
    ['chainBrand', '连锁品牌', 'text'],
    ['tunnelLength', '隧道长度 (m)', 'number'],
    ['conveyorSpeedDefault', '默认链速 (m/s)', 'number'],
    ['waterPricePerTon', '水价 (元/吨)', 'number'],
  ];

  const settingsCard = h('div', { class: 'card' },
    h('h3', {}, '门店信息'),
    ...defs.map(([key, label, type]) => {
      const inp = h('input', { type, value: String(settings[key]), style: 'width:100%' }) as HTMLInputElement;
      inputs[key] = inp;
      return h('label', { class: 'field', style: 'margin-bottom:12px' }, label, inp);
    }),
    h('button', {
      class: 'btn primary',
      onclick: async () => {
        const next: StoreSettings = {
          name: inputs.name.value,
          chainBrand: inputs.chainBrand.value,
          tunnelLength: parseFloat(inputs.tunnelLength.value) || DEFAULT_SETTINGS.tunnelLength,
          conveyorSpeedDefault: parseFloat(inputs.conveyorSpeedDefault.value) || DEFAULT_SETTINGS.conveyorSpeedDefault,
          waterPricePerTon: parseFloat(inputs.waterPricePerTon.value) || DEFAULT_SETTINGS.waterPricePerTon,
        };
        await repository.settings.set('store', next);
        toast('门店配置已保存到 IndexedDB', 'ok');
      },
    }, '保存门店信息'),
  );

  const dataCard = h('div', { class: 'card' },
    h('h3', {}, '本地数据（IndexedDB）'),
    h('div', { class: 'row', style: 'margin-bottom:14px' },
      stat('车型', state.vehicles.length),
      stat('喷嘴架', state.rigs.length),
      stat('洗车程序', state.programs.length),
    ),
    h('div', { class: 'row', style: 'flex-direction:column;align-items:stretch;gap:10px' },
      h('button', { class: 'btn primary', onclick: () => doExport(settings) }, '⬇ 导出门店配置（JSON）'),
      h('button', { class: 'btn', onclick: () => triggerImport() }, '⬆ 导入配置文件（合并/覆盖）'),
      h('button', { class: 'btn danger', onclick: () => resetBuiltin() }, '恢复内置数据（清空自定义）'),
    ),
    h('input', { type: 'file', accept: '.json,application/json', id: 'import-file', style: 'display:none', onchange: (e: Event) => doImport(e) }),
  );

  const previewCard = h('div', { class: 'card' },
    h('h3', {}, '导出内容预览'),
    h('textarea', { readonly: true, id: 'export-preview' }, '点击「导出门店配置」生成…'),
  );

  clear(container);
  container.append(
    head,
    h('div', { class: 'grid cols-2' }, settingsCard, dataCard),
    h('div', { style: 'margin-top:16px' }, previewCard),
  );

  // 预填预览
  const all = await exportAll();
  const preview: StoreConfig = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    store: settings,
    vehicles: all.vehicles,
    rigs: all.rigs,
    programs: all.programs,
  };
  (document.getElementById('export-preview') as HTMLTextAreaElement).value = JSON.stringify(preview, null, 2);
}

function stat(label: string, value: number): HTMLElement {
  return h('div', { class: 'stat', style: 'flex:1' },
    h('div', { class: 'k' }, label), h('div', { class: 'v' }, String(value)));
}

async function doExport(settings: StoreSettings): Promise<void> {
  const all = await exportAll();
  const payload: StoreConfig = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    store: settings,
    vehicles: all.vehicles,
    rigs: all.rigs,
    programs: all.programs,
  };
  const json = JSON.stringify(payload, null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  download(`门店洗车配置_${settings.name}_${stamp}.json`, json);
  const ta = document.getElementById('export-preview') as HTMLTextAreaElement | null;
  if (ta) ta.value = json;
  toast(`已导出 ${all.vehicles.length} 车型 / ${all.rigs.length} 喷嘴架 / ${all.programs.length} 程序`, 'ok', 3600);
}

function triggerImport(): void {
  (document.getElementById('import-file') as HTMLInputElement).click();
}

async function doImport(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text) as Partial<StoreConfig>;
    if (!data.vehicles || !data.rigs || !data.programs) throw new Error('文件缺少 vehicles/rigs/programs 字段');
    await repository.vehicles.saveAll(data.vehicles);
    await repository.rigs.saveAll(data.rigs);
    await repository.programs.saveAll(data.programs);
    if (data.store) await repository.settings.set('store', data.store);
    const [vehicles, rigs, programs] = await Promise.all([
      repository.vehicles.list(), repository.rigs.list(), repository.programs.list(),
    ]);
    update({ vehicles, rigs, programs });
    toast(`导入成功：${vehicles.length} 车型 / ${rigs.length} 喷嘴架 / ${programs.length} 程序`, 'ok', 3800);
    navigate('store');
  } catch (err) {
    toast(`导入失败：${String(err)}`, 'err', 5000);
  } finally {
    input.value = '';
  }
}

async function resetBuiltin(): Promise<void> {
  if (!window.confirm('确认清空全部自定义车型/喷嘴架/程序并恢复内置数据？此操作不可撤销。')) return;
  await clearAll();
  const vehicles = buildBuiltinVehicles();
  const rigs = [buildStandardRig(), buildEconomyRig()];
  const programs = [buildStandardProgram(), buildExpressProgram()];
  await Promise.all([
    repository.vehicles.saveAll(vehicles),
    repository.rigs.saveAll(rigs),
    repository.programs.saveAll(programs),
  ]);
  update({
    vehicles, rigs, programs,
    sim: { ...getState().sim, vehicleId: vehicles[0]!.id, rigId: rigs[0]!.id, programId: programs[0]!.id },
  });
  toast('已恢复内置数据', 'ok');
  navigate('store');
}
