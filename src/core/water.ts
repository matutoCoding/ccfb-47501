/**
 * 用水量模型。
 * 单喷嘴流量（升/分）× 有效喷淋时间；泡沫段叠加泡沫液稀释用水。
 * 风干段不计水。
 */
import type { NozzleRig, WashProgram, WashStage } from '../types';

export interface StageWater {
  stageId: string;
  stageName: string;
  liters: number;
}

/** 某程序全程（所有段）总用水与分段用水（升） */
export function computeWaterUsage(rig: NozzleRig, program: WashProgram): {
  total: number;
  byStage: StageWater[];
} {
  const active = rig.nozzles.filter((n) => n.enabled && n.kind !== 'dryer');
  const byStage: StageWater[] = [];
  let total = 0;

  for (const stage of program.stages) {
    if (stage.type === 'dryer') {
      byStage.push({ stageId: stage.id, stageName: stage.name, liters: 0 });
      continue;
    }
    const minutes = stage.durationSec / 60;
    let liters = 0;
    for (const n of active) {
      if (!stage.nozzleKinds.includes(n.kind)) continue;
      // 高压段按压力系数修正流量（孔口流量 ∝ √压力，以额定 8bar 归一）
      const pressureFactor = Math.sqrt(stage.pressureBar / 8);
      liters += n.flowLpm * pressureFactor * minutes;
      // 泡沫段：泡沫液按浓度比例稀释，额外计入配液水（浓度为体积百分比）
      if (stage.type === 'foam' && n.kind === 'foam') {
        liters += n.flowLpm * minutes * (stage.foamConcentration / 100);
      }
    }
    byStage.push({ stageId: stage.id, stageName: stage.name, liters: +liters.toFixed(2) });
    total += liters;
  }
  return { total: +total.toFixed(2), byStage };
}

/** 单车用水成本（元） */
export function waterCost(liters: number, pricePerTon: number): number {
  return +((liters / 1000) * pricePerTon).toFixed(3);
}

/** 方案对比行 */
export interface WaterCompareRow {
  rigId: string;
  rigName: string;
  totalLiters: number;
  perStage: Record<string, number>;
  activeNozzles: number;
}

export function compareRigs(
  rigs: NozzleRig[],
  program: WashProgram,
): WaterCompareRow[] {
  return rigs.map((rig) => {
    const u = computeWaterUsage(rig, program);
    const perStage: Record<string, number> = {};
    for (const s of u.byStage) perStage[s.stageName] = s.liters;
    return {
      rigId: rig.id,
      rigName: rig.name,
      totalLiters: u.total,
      perStage,
      activeNozzles: rig.nozzles.filter((n) => n.enabled && n.kind !== 'dryer').length,
    };
  });
}

export function totalStageDurationSec(program: WashProgram): number {
  return program.stages.reduce((a, s: WashStage) => a + s.durationSec, 0);
}
