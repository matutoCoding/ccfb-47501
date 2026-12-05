import type { GantryRack, NozzleSpec } from './types';
import type { Vec3 } from './math3';
import { deg2rad, normalize, rotateX, rotateY, Rng } from './math3';

/**
 * 喷嘴在世界坐标中的安装点与喷射方向。
 * 约定:车辆沿 +x 方向匀速行驶,龙门固定;z 为车宽方向,车辆左侧 +z。
 */
export function nozzleWorldPosition(rack: GantryRack, n: NozzleSpec): Vec3 {
  if (n.rail === 'top') {
    return [n.xOffset, rack.topY, n.railPos];
  }
  if (n.rail === 'left') {
    return [n.xOffset, n.railPos, rack.sideZ];
  }
  return [n.xOffset, n.railPos, -rack.sideZ];
}

/** 喷嘴中性指向(角度全 0 时):顶架垂直向下,侧架水平指向车体 */
function neutralDirection(n: NozzleSpec): Vec3 {
  if (n.rail === 'top') return [0, -1, 0];
  if (n.rail === 'left') return [0, 0, -1];
  return [0, 0, 1];
}

export function nozzleDirection(n: NozzleSpec): Vec3 {
  // 先按安装面给的中性轴,再施加 tilt(俯仰,绕 z)与 skew(偏摆,绕 y)
  let d = neutralDirection(n);
  // 侧架的俯仰旋转轴是 z,顶架的俯仰也用绕 z(在 x-y 平面内前后摆)
  d = rotateX(d, deg2rad(n.tiltDeg));
  d = rotateY(d, deg2rad(n.skewDeg));
  return normalize(d);
}

export interface SampledRay {
  origin: Vec3;
  dir: Vec3;
}

/**
 * 在喷嘴锥角内确定性采样一条射线(同一 seed 序列可复现)。
 * 圆盘均匀采样后取锥角方向,保证截面上落点均匀而非只聚在中心。
 */
export function sampleConeRay(n: NozzleSpec, pos: Vec3, rng: Rng): SampledRay {
  const base = nozzleDirection(n);
  const halfAngle = deg2rad(n.coneDeg) / 2;
  // 构造以 base 为法向的局部基
  const helper: Vec3 = Math.abs(base[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t1 = normalize([
    helper[1] * base[2] - helper[2] * base[1],
    helper[2] * base[0] - helper[0] * base[2],
    helper[0] * base[1] - helper[1] * base[0],
  ]);
  const t2 = [
    base[1] * t1[2] - base[2] * t1[1],
    base[2] * t1[0] - base[0] * t1[2],
    base[0] * t1[1] - base[1] * t1[0],
  ] as Vec3;
  const r = Math.sqrt(rng.next());
  const theta = 2 * Math.PI * rng.next();
  const ang = r * halfAngle;
  const s = Math.sin(ang);
  const dir = normalize([
    base[0] * Math.cos(ang) + (t1[0] * Math.cos(theta) + t2[0] * Math.sin(theta)) * s,
    base[1] * Math.cos(ang) + (t1[1] * Math.cos(theta) + t2[1] * Math.sin(theta)) * s,
    base[2] * Math.cos(ang) + (t1[2] * Math.cos(theta) + t2[2] * Math.sin(theta)) * s,
  ]);
  return { origin: pos, dir };
}

/** 压力(bar)换算水柱初速 m/s:v = sqrt(2P/ρ),取 0.92 喷孔效率系数 */
export function jetSpeed(pressureBar: number): number {
  const pPa = pressureBar * 1e5;
  return 0.92 * Math.sqrt((2 * pPa) / 1000);
}

// ---------- 默认龙门喷嘴架(顶架 + 左右侧架) ----------

let seq = 0;
const nz = (
  rail: NozzleSpec['rail'],
  xOffset: number,
  railPos: number,
  kind: NozzleSpec['kind'],
  flowLpm: number,
  coneDeg: number,
  tiltDeg = 0,
  skewDeg = 0,
): NozzleSpec => ({
  id: `nz-${(seq++).toString(36)}`,
  rail,
  xOffset,
  railPos,
  tiltDeg,
  skewDeg,
  flowLpm,
  coneDeg,
  kind,
  enabled: true,
});

export function createDefaultRack(): GantryRack {
  const nozzles: NozzleSpec[] = [];
  // 顶架:沿车长方向 5 排,每排 3 个横向喷孔,默认略带前后倾角覆盖车顶
  const topRows = [-0.6, -0.3, 0, 0.3, 0.6];
  topRows.forEach((x, ri) => {
    [-0.55, 0, 0.55].forEach((z) => {
      nozzles.push(
        nz(
          'top',
          x,
          z,
          ri === 0 ? '预洗水' : ri === 2 ? '泡沫' : ri === 4 ? '高压水' : '高压水',
          ri === 2 ? 2.4 : 3.2,
          ri === 2 ? 42 : 25,
          ri < 2 ? -12 : ri > 2 ? 12 : 0,
        ),
      );
    });
  });
  // 侧架:每侧 6 只,高度分层,默认向车体水平喷射,上方两只俯角照顾后视镜背面
  const heights = [0.45, 0.75, 1.05, 1.3, 1.55, 1.75];
  (['left', 'right'] as const).forEach((rail) => {
    heights.forEach((y, hi) => {
      const topPair = hi >= 4;
      nozzles.push(
        nz(
          rail,
          hi % 2 === 0 ? -0.15 : 0.15,
          y,
          hi === 2 ? '泡沫' : hi === 5 ? '高压水' : '预洗水',
          hi === 2 ? 2.0 : 2.8,
          hi === 2 ? 45 : 30,
          topPair ? -18 : 0, // 上部喷嘴俯角,尝试扫到后视镜背面
          0,
        ),
      );
    });
  });
  return {
    id: 'rack-default',
    name: '标准三段龙门架',
    topY: 2.35,
    sideZ: 1.35,
    sideTopY: 1.95,
    nozzles,
  };
}

/** 克隆喷嘴架(编辑时避免直接改库内对象) */
export function cloneRack(rack: GantryRack): GantryRack {
  return JSON.parse(JSON.stringify(rack)) as GantryRack;
}
