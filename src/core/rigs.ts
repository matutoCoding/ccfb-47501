/** 默认喷嘴架方案：顶喷排、双侧侧喷排、后视镜专用斜喷 */
import type { Nozzle, NozzleKind, NozzleRig, Vec3 } from '../types';
import { uid } from './math.ts';

let seq = 0;
function nozzle(
  label: string,
  kind: NozzleKind,
  position: Vec3,
  yawDeg: number,
  pitchDeg: number,
  flowLpm: number,
  coneDeg = 25,
  reach = 2.2,
): Nozzle {
  seq += 1;
  return {
    id: uid('nz'),
    label,
    kind,
    position,
    yawDeg,
    pitchDeg,
    flowLpm,
    coneDeg,
    reach,
    enabled: true,
  };
}

/**
 * 标准隧道龙门架（x=0 截面，车辆沿 +X 通过）。
 * 顶喷沿 Z 均布在顶梁；侧喷分上下两排，朝车身内侧；
 * 后视镜专用喷嘴装在侧柱上方、带朝 +X 的斜角，专门打镜面背面。
 */
export function buildStandardRig(): NozzleRig {
  const nozzles: Nozzle[] = [];
  const span = 2.6;
  const gantryHeight = 2.35;

  // 顶喷 ×5：高壓扇形喷嘴，垂直向下、略带前后扫掠角
  const topCount = 5;
  for (let i = 0; i < topCount; i++) {
    const z = -span / 2 + (span * i) / (topCount - 1);
    const sweep = i % 2 === 0 ? -8 : 8; // 交替前后偏角，减少条状盲区
    nozzles.push(nozzle(`顶喷 T${i + 1}`, 'highPressure', [0, gantryHeight, z], sweep, 0, 3.2, 28, 2.4));
  }

  // 两侧侧喷：每侧 4 只（上、中、下 + 一只大倾角轮眉喷），喷嘴朝内（左 +Z / 右 -Z）
  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'L' : 'R';
    const z = side * span / 2;
    const inwardYaw = side < 0 ? 90 : -90; // 水平分量指向车身
    const levels: [string, number, number, number][] = [
      ['上', 1.7, 12, 2.6],
      ['中', 1.25, 6, 2.8],
      ['下', 0.75, 0, 2.4],
      ['轮眉', 0.45, 22, 2.2],
    ];
    for (const [name, y, tilt, flow] of levels) {
      nozzles.push(
        nozzle(`侧喷 ${tag}-${name}`, 'highPressure', [0, y, z], inwardYaw, 78 + tilt, flow, 30, 2.3),
      );
    }

    // 后视镜专用斜喷 ×2/侧：高位安装，射流带 -X（来车方向）分量打镜面背面，
    // 同时保留朝车身的 +Z/-Z 分量覆盖 A 柱夹角。镜面背面朝 -X，纯侧喷打不到。
    for (let k = 0; k < 2; k++) {
      // 左側 inwardYaw=90（朝 +Z），右側 = -90（朝 -Z），向 -X 偏转 55°/40°
      const yaw = inwardYaw + (k === 0 ? 55 : 40);
      nozzles.push(
        nozzle(
          `后视镜喷 ${tag}${k + 1}`,
          'prewash',
          [k === 0 ? -0.22 : 0.12, 1.6, z],
          yaw,
          58,
          2.1,
          24,
          2.0,
        ),
      );
    }
  }

  return {
    id: uid('rig'),
    name: '标准隧道龙门架（含后视镜专用喷）',
    span,
    gantryHeight,
    nozzles,
    builtin: true,
    updatedAt: Date.now(),
  };
}

/** 精简架：去掉后视镜专用喷、侧喷减配，用于对比演示盲区与节水 */
export function buildEconomyRig(): NozzleRig {
  const base = buildStandardRig();
  const kept = base.nozzles.filter((n) => !n.label.startsWith('后视镜喷') && !n.label.includes('轮眉'));
  for (const n of kept) {
    if (n.label.startsWith('侧喷')) n.flowLpm = +(n.flowLpm * 0.85).toFixed(2);
  }
  return {
    ...base,
    id: uid('rig'),
    name: '节水精简架（无后视镜/轮眉专用喷）',
    nozzles: kept,
    builtin: true,
    updatedAt: Date.now(),
  };
}
