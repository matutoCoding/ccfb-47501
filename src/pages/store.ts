import type { AppState } from '../app/store';
import { store } from '../app/store';
import { download, h, mount, readFileAsText, toast } from '../app/dom';
import type { StoreConfig } from '../sim/types';
import { waterUsageLiters } from '../sim/program';

export function renderStorePage(root: HTMLElement, s: AppState): void {
  const cfg = { ...s.store };

  const bind = (key: keyof StoreConfig, input: HTMLInputElement, numeric = false) => {
    input.addEventListener('change', () => {
      const value = numeric ? Number(input.value) : input.value;
      (cfg[key] as string | number) = value as never;
      void store.saveStoreConfig({ ...cfg });
      toast('门店配置已保存到 IndexedDB');
    });
  };

  const nameInput = h('input', { value: cfg.storeName }) as HTMLInputElement;
  const addrInput = h('input', { value: cfg.address }) as HTMLInputElement;
  const gantryInput = h('input', { type: 'number', min: '1', max: '20', value: String(cfg.gantryCount) }) as HTMLInputElement;
  const priceInput = h('input', { type: 'number', min: '0', step: '0.1', value: String(cfg.waterPricePerTon) }) as HTMLInputElement;
  const beltInput = h('input', { type: 'number', min: '0.05', max: '0.3', step: '0.01', value: String(cfg.beltSpeedDefault) }) as HTMLInputElement;
  const noteInput = h('textarea', { rows: 4, text: cfg.note }) as HTMLTextAreaElement;

  bind('storeName', nameInput);
  bind('address', addrInput);
  bind('gantryCount', gantryInput, true);
  bind('waterPricePerTon', priceInput, true);
  bind('beltSpeedDefault', beltInput, true);
  noteInput.addEventListener('change', () => {
    cfg.note = noteInput.value;
    void store.saveStoreConfig({ ...cfg });
  });

  const perCycleWater = waterUsageLiters(s.rack, s.program);
  const costPerCycle = (perCycleWater / 1000) * cfg.waterPricePerTon;
  const dailyCars = 180;
  const dailyWater = perCycleWater * dailyCars;
  const dailyCost = (dailyWater / 1000) * cfg.waterPricePerTon;

  const importInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    style: 'display:none',
    onChange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const pack = JSON.parse(await readFileAsText(file)) as StorePackage;
        if (!pack.version || !pack.store || !pack.rack || !pack.program) {
          throw new Error('文件不是有效的门店配置包');
        }
        await store.saveStoreConfig(pack.store);
        store.set({
          store: pack.store,
          rack: pack.rack,
          program: pack.program,
        });
        if (Array.isArray(pack.vehicles)) {
          for (const v of pack.vehicles) await store.addVehicle(v);
        }
        toast('门店配置包已导入并应用');
      } catch (err) {
        toast(`导入失败:${String((err as Error).message)}`);
      }
      (e.target as HTMLInputElement).value = '';
    },
  }) as HTMLInputElement;

  const left = h('div', { class: 'panel' }, [
    h('h2', { text: '门店配置' }),
    h('label', { class: 'field' }, [h('span', { text: '门店名称' }), nameInput]),
    h('label', { class: 'field' }, [h('span', { text: '地址' }), addrInput]),
    h('div', { class: 'row' }, [
      h('label', { class: 'field', style: 'flex:1' }, [h('span', { text: '龙门数量(台)' }), gantryInput]),
      h('label', { class: 'field', style: 'flex:1' }, [h('span', { text: '水价(元/吨)' }), priceInput]),
    ]),
    h('label', { class: 'field' }, [h('span', { text: '默认输送带速度 (m/s)' }), beltInput]),
    h('label', { class: 'field' }, [h('span', { text: '备注' }), noteInput]),
    h('h3', { text: '配置导出 / 导入' }),
    h('div', { class: 'row wrap' }, [
      h('button', {
        class: 'primary',
        text: '导出门店整包 JSON',
        onClick: () => {
          const pack: StorePackage = {
            version: 1,
            exportedAt: new Date().toISOString(),
            store: store.get().store,
            rack: store.get().rack,
            program: store.get().program,
            vehicles: store.get().vehicles,
            schemes: store.get().schemes,
          };
          const fname = `${store.get().store.storeName.replace(/[\\/:*?"<>|\s]+/g, '_')}-配置包.json`;
          download(fname, JSON.stringify(pack, null, 2));
          toast('配置包已导出');
        },
      }),
      h('button', { text: '导入配置包', onClick: () => importInput.click() }),
      importInput,
    ]),
  ]);

  const right = h('div', { class: 'panel' }, [
    h('h2', { text: '用水成本测算(按当前喷嘴架 + 程序)' }),
    h('div', { class: 'stat-grid' }, [
      stat('单循环用水', `${perCycleWater.toFixed(1)} L`),
      stat('单循环水费', `¥ ${costPerCycle.toFixed(3)}`),
      stat(`日洗 ${dailyCars} 台用水`, `${(dailyWater / 1000).toFixed(2)} 吨`),
      stat('日水费估算', `¥ ${dailyCost.toFixed(1)}`),
    ]),
    h('h3', { text: '导出包内容' }),
    h('pre', { class: 'json', text: JSON.stringify({
      version: 1,
      store: '门店参数',
      rack: `${s.rack.nozzles.length} 只喷嘴的角度/流量/锥角`,
      program: `${s.program.stages.length} 个洗车阶段`,
      vehicles: `${s.vehicles.length} 款车型`,
      schemes: `${s.schemes.length} 个已存方案`,
    }, null, 2) }),
    h('p', { class: 'muted', text: '配置包为纯 JSON,可发给设备厂核对喷嘴角度,或在新门店浏览器中直接导入恢复全部参数。所有数据本地 IndexedDB 持久化,不上传服务器。' }),
  ]);

  mount(root, h('div', { class: 'grid-2' }, [left, right]));
}

interface StorePackage {
  version: number;
  exportedAt: string;
  store: StoreConfig;
  rack: AppState['rack'];
  program: AppState['program'];
  vehicles: AppState['vehicles'];
  schemes: AppState['schemes'];
}

function stat(label: string, value: string): HTMLElement {
  return h('div', { class: 'stat' }, [
    h('div', { class: 'num', text: value }),
    h('div', { class: 'lbl', text: label }),
  ]);
}
