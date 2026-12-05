import type { GantryRack, NozzleSpec, WashProgram, WashStage } from './types';

export function createDefaultProgram(): WashProgram {
  const stages: WashStage[] = [
    {
      id: 'stage-prewash',
      name: '预洗',
      durationSec: 25,
      kinds: ['预洗水'],
      pressureBar: 4,
    },
    {
      id: 'stage-foam',
      name: '泡沫',
      durationSec: 30,
      kinds: ['泡沫'],
      pressureBar: 2.5,
    },
    {
      id: 'stage-high',
      name: '高压冲洗',
      durationSec: 35,
      kinds: ['高压水'],
      pressureBar: 9,
    },
    {
      id: 'stage-dry',
      name: '风干',
      durationSec: 20,
      kinds: ['风干'],
      pressureBar: 0.6,
    },
  ];
  return {
    id: 'program-standard',
    name: '标准精洗程序',
    beltSpeed: 0.12,
    stages,
  };
}

export function programTotalDuration(p: WashProgram): number {
  return p.stages.reduce((s, st) => s + st.durationSec, 0);
}

/** 当前时刻所处阶段(超出总时长返回 null) */
export function stageAt(p: WashProgram, elapsed: number): { stage: WashStage; index: number } | null {
  let acc = 0;
  for (let i = 0; i < p.stages.length; i++) {
    const st = p.stages[i];
    if (elapsed < acc + st.durationSec) return { stage: st, index: i };
    acc += st.durationSec;
  }
  return null;
}

/**
 * 阶段内实际参与喷射的喷嘴(按类型 + enabled)。
 * 风干阶段不发射液体粒子,只影响湿润衰减。
 */
export function activeNozzles(rack: GantryRack, stage: WashStage): NozzleSpec[] {
  return rack.nozzles.filter((n) => n.enabled && stage.kinds.includes(n.kind));
}

/**
 * 用水量累计(升)。
 * 按启用喷嘴的标定流量 × 该类型被激活的阶段时长求和,
 * 与粒子数解耦:粒子只是可视化采样,计费以喷孔流量为准。
 */
export function waterUsageLiters(rack: GantryRack, program: WashProgram): number {
  let total = 0;
  for (const stage of program.stages) {
    if (stage.kinds.includes('风干')) continue;
    for (const n of activeNozzles(rack, stage)) {
      total += (n.flowLpm / 60) * stage.durationSec;
    }
  }
  return total;
}

/** 单阶段用水量明细,供方案对比页使用 */
export function waterUsageByStage(
  rack: GantryRack,
  program: WashProgram,
): { stageId: string; stageName: string; liters: number }[] {
  return program.stages
    .filter((s) => !s.kinds.includes('风干'))
    .map((stage) => {
      const liters = activeNozzles(rack, stage).reduce(
        (sum, n) => sum + (n.flowLpm / 60) * stage.durationSec,
        0,
      );
      return { stageId: stage.id, stageName: stage.name, liters };
    });
}
