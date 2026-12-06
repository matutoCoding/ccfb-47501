/**
 * 参数化车身网格生成。
 * 由车型轮廓站挤出带圆角的封闭截面环，再加独立的后视镜盒体；
 * 每个三角形带 partId，覆盖统计按部位聚合。
 */
import type { VehicleModel, Vec3 } from '../types';
import type { Triangle } from './geometry.ts';

/** 车身部位（与 UI、覆盖率报告共用） */
export const BODY_PARTS = [
  '前保险杠',
  '发动机盖',
  '前挡风玻璃',
  '车顶',
  '后挡风玻璃',
  '尾门',
  '后保险杠',
  '侧面',
  '后视镜',
  '侧裙底边',
] as const;

export const PART_ID = Object.fromEntries(BODY_PARTS.map((p, i) => [p, i])) as Record<
  (typeof BODY_PARTS)[number],
  number
>;

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** 每顶点部位 id */
  partIds: Int32Array;
  indices: Uint32Array;
  triangles: Triangle[];
  /** 各部位的代表包围盒（用于盲区框选与高亮） */
  partAABBs: { partId: number; min: Vec3; max: Vec3 }[];
}

interface RingSample {
  p: Vec3;
  partId: number;
}

/** 判断某纵向站落在哪个部位（按车型 stations 的语义区间） */
function partAtStation(prevX: number, nextX: number, model: VehicleModel): number {
  const mid = (prevX + nextX) * 0.5;
  const L = model.length;
  // 站点语义区间（占车长比例）：保险杠 / 机盖 / 前挡 / 车顶 / 后挡 / 尾门 / 后保
  const x0 = 0.03 * L;
  const x1 = 0.22 * L;
  const x2 = 0.34 * L;
  const x3 = 0.62 * L;
  const x4 = 0.74 * L;
  const x5 = 0.94 * L;
  if (mid < x0) return PART_ID['前保险杠'];
  if (mid < x1) return PART_ID['发动机盖'];
  if (mid < x2) return PART_ID['前挡风玻璃'];
  if (mid < x3) return PART_ID['车顶'];
  if (mid < x4) return PART_ID['后挡风玻璃'];
  if (mid < x5) return PART_ID['尾门'];
  return PART_ID['后保险杠'];
}

/**
 * 生成一个截面环（车身局部坐标，环中心在 x 站处）。
 * 环为圆角矩形：四角圆角 + 平直侧面/顶面/底面。
 * 最终反转环序，使从 +X 看为顺时针：配合环间 (i0,i1,i2)/(i0,i2,i3) 的
 * 三角形绕序，顶面法线 +Y、右侧 +Z、左侧 -Z，全部朝外。
 * 侧面下半部分标记为侧裙底边，其余侧面为侧面；水平顶面先归车顶，纵向区间再细分。
 */
function buildRing(model: VehicleModel, x: number, topY: number, halfW: number): RingSample[] {
  const bottomY = model.groundClearance;
  const corner = Math.min(0.12, halfW * 0.18, (topY - bottomY) * 0.25);
  const hw = halfW - corner; // 平直段半宽（z 轴）
  const hh = (topY - bottomY) / 2 - corner; // 平直段半高（y 轴）
  const cy = (topY + bottomY) / 2;
  const ring: RingSample[] = [];

  const sidePart = (y: number): number =>
    y < bottomY + 0.22 ? PART_ID['侧裙底边'] : PART_ID['侧面'];

  // 四个圆角中心（z, y）与起始角；绕一周后整体反转得到外朝绕序
  const arcCenters: [number, number][] = [
    [-hw, cy - hh], // 左下
    [-hw, cy + hh], // 左上
    [hw, cy + hh], // 右上
    [hw, cy - hh], // 右下
  ];
  const startAngles = [Math.PI, Math.PI * 1.5, 0, Math.PI * 0.5];
  const perArc = 4;
  for (let c = 0; c < 4; c++) {
    const [cz, centerY] = arcCenters[c]!;
    for (let i = 0; i < perArc; i++) {
      const a = startAngles[c]! + (Math.PI / 2) * (i / perArc);
      const z = cz + Math.cos(a) * corner;
      const y = centerY + Math.sin(a) * corner;
      const nearTop = y > topY - corner * 1.05;
      ring.push({ p: [x, y, z], partId: nearTop ? PART_ID['车顶'] : sidePart(y) });
    }
  }
  ring.reverse();
  return ring;
}

/** 盒体（用于后视镜），8 顶点 12 三角形 */
function appendBox(
  positions: number[],
  normals: number[],
  partIds: number[],
  indices: number[],
  tris: Triangle[],
  center: Vec3,
  size: Vec3,
  partId: number,
): void {
  const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2;
  const corners: Vec3[] = [
    [center[0] - hx, center[1] - hy, center[2] - hz],
    [center[0] + hx, center[1] - hy, center[2] - hz],
    [center[0] + hx, center[1] + hy, center[2] - hz],
    [center[0] - hx, center[1] + hy, center[2] - hz],
    [center[0] - hx, center[1] - hy, center[2] + hz],
    [center[0] + hx, center[1] - hy, center[2] + hz],
    [center[0] + hx, center[1] + hy, center[2] + hz],
    [center[0] - hx, center[1] + hy, center[2] + hz],
  ];
  const faces: [number, number, number, Vec3][] = [
    [0, 3, 2, [0, 0, -1]], [0, 2, 1, [0, 0, -1]],
    [4, 5, 6, [0, 0, 1]], [4, 6, 7, [0, 0, 1]],
    [0, 1, 5, [0, -1, 0]], [0, 5, 4, [0, -1, 0]],
    [2, 3, 7, [0, 1, 0]], [2, 7, 6, [0, 1, 0]],
    [0, 4, 7, [-1, 0, 0]], [0, 7, 3, [-1, 0, 0]],
    [1, 2, 6, [1, 0, 0]], [1, 6, 5, [1, 0, 0]],
  ];
  const base = positions.length / 3;
  for (const c of corners) {
    positions.push(c[0], c[1], c[2]);
    partIds.push(partId);
  }
  for (const [, , , n] of faces) normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  for (const [ia, ib, ic] of faces) {
    indices.push(base + ia, base + ib, base + ic);
    tris.push({ a: corners[ia]!, b: corners[ib]!, c: corners[ic]!, partId });
  }
}

export function buildVehicleMesh(model: VehicleModel): MeshData {
  const positions: number[] = [];
  const normals: number[] = [];
  const partIds: number[] = [];
  const indices: number[] = [];
  const tris: Triangle[] = [];

  // 在每两个轮廓站之间细分，保证风挡/斜面平滑
  const sub = 4;
  const rings: { x: number; topY: number; halfW: number }[] = [];
  for (let s = 0; s < model.stations.length - 1; s++) {
    const a = model.stations[s]!;
    const b = model.stations[s + 1]!;
    for (let k = 0; k < sub; k++) {
      const t = k / sub;
      rings.push({
        x: a.x + (b.x - a.x) * t,
        topY: a.topY + (b.topY - a.topY) * t,
        halfW: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
      });
    }
  }
  const last = model.stations[model.stations.length - 1]!;
  rings.push({ x: last.x, topY: last.topY, halfW: last.halfWidth });

  const ringData = rings.map((r) => buildRing(model, r.x, r.topY, r.halfW));
  const ringSize = ringData[0]!.length;

  // 顶点
  for (const ring of ringData) {
    for (const sample of ring) {
      positions.push(sample.p[0], sample.p[1], sample.p[2]);
      partIds.push(sample.partId);
      normals.push(0, 1, 0); // 稍后统一计算
    }
  }

  // 环间四边形（三角形两个），部位取两站区间语义（顶面类）与环顶点部位（侧面类）的合并规则
  for (let r = 0; r < ringData.length - 1; r++) {
    const curvedPart = partAtStation(rings[r]!.x, rings[r + 1]!.x, model);
    for (let j = 0; j < ringSize; j++) {
      const j2 = (j + 1) % ringSize;
      const i0 = r * ringSize + j;
      const i1 = r * ringSize + j2;
      const i2 = (r + 1) * ringSize + j2;
      const i3 = (r + 1) * ringSize + j;
      const sidePart = ringData[r]![j]!.partId;
      const part = sidePart === PART_ID['车顶'] ? curvedPart : sidePart;
      // 环已反转为外朝绕序，四边形三角形用 (i0,i2,i1)/(i0,i3,i2) 使法线朝外
      for (const [a, b, c] of [[i0, i2, i1], [i0, i3, i2]] as const) {
        indices.push(a, b, c);
        const pa: Vec3 = [positions[a * 3]!, positions[a * 3 + 1]!, positions[a * 3 + 2]!];
        const pb: Vec3 = [positions[b * 3]!, positions[b * 3 + 1]!, positions[b * 3 + 2]!];
        const pc: Vec3 = [positions[c * 3]!, positions[c * 3 + 1]!, positions[c * 3 + 2]!];
        tris.push({ a: pa, b: pb, c: pc, partId: part });
        partIds[a] = part;
        partIds[b] = part;
        partIds[c] = part;
      }
    }
  }

  // 前后封口（环已反转为外朝绕序：前盖法线 -X，后盖法线 +X）
  const capRing = (ringIdx: number, front: boolean) => {
    const centerIdx = positions.length / 3;
    const r0 = rings[ringIdx]!;
    const cy = (r0.topY + model.groundClearance) / 2;
    const center: Vec3 = [r0.x, cy, 0];
    positions.push(r0.x, cy, 0);
    normals.push(front ? -1 : 1, 0, 0);
    partIds.push(front ? PART_ID['前保险杠'] : PART_ID['后保险杠']);
    for (let j = 0; j < ringSize; j++) {
      const a = centerIdx;
      const b = ringIdx * ringSize + j;
      const c = ringIdx * ringSize + ((j + 1) % ringSize);
      // 前盖（-X）与后盖（+X）绕序相反
      if (front) indices.push(a, b, c);
      else indices.push(a, c, b);
      const pb: Vec3 = [positions[b * 3]!, positions[b * 3 + 1]!, positions[b * 3 + 2]!];
      const pc: Vec3 = [positions[c * 3]!, positions[c * 3 + 1]!, positions[c * 3 + 2]!];
      tris.push(
        front
          ? { a: center, b: pb, c: pc, partId: PART_ID['前保险杠'] }
          : { a: center, b: pc, c: pb, partId: PART_ID['后保险杠'] },
      );
    }
  };
  capRing(0, true);
  capRing(ringData.length - 1, false);

  // 后视镜（左右各一，独立盒体；背面即典型投诉盲区）
  const mirrorX = model.length * 0.3;
  const mirrorY = model.height * 0.62;
  for (const side of [-1, 1]) {
    appendBox(
      positions, normals, partIds, indices, tris,
      [mirrorX, mirrorY, side * (model.width / 2 + 0.09)],
      [0.2, 0.14, 0.11],
      PART_ID['后视镜'],
    );
  }

  // 法线按面计算后做顶点平均
  const nrm = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i]!, ib = indices[i + 1]!, ic = indices[i + 2]!;
    const ax = positions[ia * 3]!, ay = positions[ia * 3 + 1]!, az = positions[ia * 3 + 2]!;
    const bx = positions[ib * 3]!, by = positions[ib * 3 + 1]!, bz = positions[ib * 3 + 2]!;
    const cx = positions[ic * 3]!, cy = positions[ic * 3 + 1]!, cz = positions[ic * 3 + 2]!;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const idx of [ia, ib, ic]) {
      nrm[idx * 3]! += nx; nrm[idx * 3 + 1]! += ny; nrm[idx * 3 + 2]! += nz;
    }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i]!, nrm[i + 1]!, nrm[i + 2]!) || 1;
    normals[i] = nrm[i]! / l; normals[i + 1] = nrm[i + 1]! / l; normals[i + 2] = nrm[i + 2]! / l;
  }

  // 部位 AABB
  const partAABBs: MeshData['partAABBs'] = [];
  for (let id = 0; id < BODY_PARTS.length; id++) {
    let min: Vec3 = [Infinity, Infinity, Infinity];
    let max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let found = false;
    for (const t of tris) {
      if (t.partId !== id) continue;
      found = true;
      for (const p of [t.a, t.b, t.c]) {
        for (let k = 0; k < 3; k++) {
          const pk = p[k]!;
          if (pk < min[k]!) min[k] = pk;
          if (pk > max[k]!) max[k] = pk;
        }
      }
    }
    if (found) partAABBs.push({ partId: id, min, max });
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    partIds: new Int32Array(partIds),
    indices: new Uint32Array(indices),
    triangles: tris,
    partAABBs,
  };
}
