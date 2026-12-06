/**
 * 覆盖检查引擎（CPU 真值层）。
 * 对车辆通过喷嘴架的全过程做时间采样，每个时刻对每个启用喷嘴在锥角内
 * 发射多条确定性射线，命中三角面即累加该面的喷注剂量。
 * 与 GPU 粒子共用 geometry.ts 的喷嘴方向/锥角/求交函数，盲区与喷淋画面同源。
 */
import type {
  BlindBox,
  CoverageResult,
  Nozzle,
  NozzleRig,
  VehicleModel,
  Vec3,
  WashProgram,
  WashStage,
} from '../types';
import {
  type RayHit,
  type Triangle,
  hashSeed,
  makeRng,
  nozzleDirection,
  raycastMesh,
  sampleConeDirection,
  v3,
} from './geometry.ts';
import type { MeshData } from './vehicleMesh.ts';
import { BODY_PARTS, PART_ID } from './vehicleMesh.ts';
import { computeWaterUsage } from './water.ts';

export interface CoverageEngineOptions {
  /** 每个喷嘴每个时刻的射线数 */
  raysPerNozzle?: number;
  /** 时间采样步长（秒） */
  timeStepSec?: number;
  /** 判定“洗干净”所需的剂量阈值 */
  cleanDose?: number;
  /** 盲区聚类 AABB 网格尺寸（米） */
  blindCellSize?: number;
  /** 盲区平均覆盖率上限，低于该值才纳入 */
  blindCoverageThreshold?: number;
}

interface EngineSample {
  point: Vec3;
  partId: number;
  triIndex: number;
  weight: number;
}

/** 在三角形内按重心坐标均匀采样一点 */
function sampleTriangle(tri: Triangle, r1: number, r2: number): Vec3 {
  const sqrtR1 = Math.sqrt(r1);
  const b0 = 1 - sqrtR1;
  const b1 = sqrtR1 * (1 - r2);
  const b2 = sqrtR1 * r2;
  return [
    tri.a[0] * b0 + tri.b[0] * b1 + tri.c[0] * b2,
    tri.a[1] * b0 + tri.b[1] * b1 + tri.c[1] * b2,
    tri.a[2] * b0 + tri.b[2] * b1 + tri.c[2] * b2,
  ];
}

function triangleArea(tri: Triangle): number {
  return 0.5 * v3.len(v3.cross(v3.sub(tri.b, tri.a), v3.sub(tri.c, tri.a)));
}

/** 生成全车采样点（面积加权） */
function buildSamples(mesh: MeshData, seed: number, targetPoints: number): EngineSample[] {
  const rng = makeRng(seed);
  const totalArea = mesh.triangles.reduce((a, t) => a + triangleArea(t), 0);
  const samples: EngineSample[] = [];
  for (let i = 0; i < mesh.triangles.length; i++) {
    const tri = mesh.triangles[i]!;
    const area = triangleArea(tri);
    const n = Math.max(2, Math.round((area / totalArea) * targetPoints));
    for (let k = 0; k < n; k++) {
      samples.push({
        point: sampleTriangle(tri, rng(), rng()),
        partId: tri.partId,
        triIndex: i,
        weight: area / n,
      });
    }
  }
  return samples;
}

/** 喷嘴在世界系（隧道系）中的瞬时位置：架体固定，车辆平移，喷嘴只随架体 */
function nozzleWorldPos(n: Nozzle): Vec3 {
  return v3.copy(n.position);
}

export function runCoverageEngine(
  model: VehicleModel,
  mesh: MeshData,
  rig: NozzleRig,
  program: WashProgram,
  opts: CoverageEngineOptions = {},
): CoverageResult {
  const raysPerNozzle = opts.raysPerNozzle ?? 10;
  const timeStep = opts.timeStepSec ?? 0.12;
  const cleanDose = opts.cleanDose ?? 1.0;
  const cellSize = opts.blindCellSize ?? 0.35;
  const blindThreshold = opts.blindCoverageThreshold ?? 0.55;

  const seed = hashSeed(`${model.id}|${rig.id}|${program.id}`);
  const rng = makeRng(seed);
  const samples = buildSamples(mesh, seed ^ 0x9e3779b9, 2600);
  const dose = new Float32Array(samples.length);

  const totalDuration = program.stages.reduce((a, s: WashStage) => a + s.durationSec, 0);
  // 单车完整通过一个龙门架的时间（车头抵达 → 车尾离开），两侧各留 0.6m 余量
  const lead = 0.6;
  const sweepDuration = (model.length + 2 * lead) / program.conveyorSpeed;
  const stepsPerStage = Math.max(10, Math.ceil(sweepDuration / timeStep));
  const passDuration = totalDuration + model.length / program.conveyorSpeed;

  const activeNozzles = rig.nozzles.filter((n) => n.enabled);

  // 每个程序段 = 隧道中一个独立龙门架，车辆在该架下完整匀速通过一次。
  // 该段仅启用 stage.nozzleKinds 对应的喷嘴；逐段累加剂量。
  for (const stage of program.stages) {
    const stageNozzles = activeNozzles.filter((n) => stage.nozzleKinds.includes(n.kind));
    if (stageNozzles.length === 0) continue;
    const stagePower = stage.type === 'highPressure' ? 1.15 : stage.type === 'foam' ? 0.8 : 1.0;

    for (let step = 0; step <= stepsPerStage; step++) {
      const t = (step / stepsPerStage) * sweepDuration;
      // 车辆向 -X 匀速穿过架体 x=0：t=0 车头（局部 x=0）在架前 lead 处，
      // t=sweep 时车尾（局部 x=L）离开架体。偏移量从 -lead 线性扫到 -(L+lead)。
      const carOffsetX = -lead - program.conveyorSpeed * t;
      const worldTris: Triangle[] = mesh.triangles.map((tri) => ({
        partId: tri.partId,
        a: [tri.a[0] + carOffsetX, tri.a[1], tri.a[2]],
        b: [tri.b[0] + carOffsetX, tri.b[1], tri.b[2]],
        c: [tri.c[0] + carOffsetX, tri.c[1], tri.c[2]],
      }));

      for (const n of stageNozzles) {
        const origin = nozzleWorldPos(n);
        const axis = nozzleDirection(n.yawDeg, n.pitchDeg);
        for (let r = 0; r < raysPerNozzle; r++) {
          const dir = sampleConeDirection(axis, n.coneDeg, rng(), rng());
          const hit: RayHit | null = raycastMesh(origin, dir, worldTris, n.reach);
          if (!hit) continue;
          // 入射角惩罚：掠射（法线与射线夹角大）剂量折减
          const facing = -v3.dot(dir, hit.normal);
          const incidence = Math.max(0.25, facing);
          const amount = (stagePower * incidence * (n.flowLpm / 3.0)) / raysPerNozzle;
          // 回写到车身体坐标采样点：找命中点最近的采样点（同三角优先）
          const localHit: Vec3 = [hit.point[0] - carOffsetX, hit.point[1], hit.point[2]];
          accumulateDose(dose, samples, localHit, amount);
        }
      }
    }
  }

  // ---- 覆盖率统计 ----
  // 每采样点覆盖率 = 剂量经饱和函数映射到 0~1
  const coverPerSample = dose.map((d) => 1 - Math.exp(-d / cleanDose));
  const partWeight = new Map<number, number>();
  const partCoveredWeight = new Map<number, number>();
  let totalW = 0, coveredW = 0, wetW = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const c = coverPerSample[i]!;
    totalW += s.weight;
    coveredW += c * s.weight;
    if (c >= blindThreshold) wetW += s.weight;
    partWeight.set(s.partId, (partWeight.get(s.partId) ?? 0) + s.weight);
    partCoveredWeight.set(s.partId, (partCoveredWeight.get(s.partId) ?? 0) + c * s.weight);
  }
  const byPart: Record<string, number> = {};
  for (let id = 0; id < BODY_PARTS.length; id++) {
    const w = partWeight.get(id) ?? 0;
    byPart[BODY_PARTS[id]!] = w > 0 ? +((partCoveredWeight.get(id) ?? 0) / w).toFixed(4) : 0;
  }

  const blindBoxes = detectBlindBoxes(samples, coverPerSample, cellSize, blindThreshold);
  const water = computeWaterUsage(rig, program);

  return {
    overallCoverage: +(coveredW / totalW).toFixed(4),
    byPart,
    wetAreaRatio: +(wetW / totalW).toFixed(4),
    totalWaterLiters: water.total,
    waterByStage: Object.fromEntries(water.byStage.map((s) => [s.stageName, s.liters])),
    blindBoxes,
    durationSec: +passDuration.toFixed(2),
  };
}

/**
 * 把一次命中按水花溅射半径扩散到附近采样点（高斯权重）。
 * 与湿润贴图的三平面 splat 物理一致：命中不是只打湿一个点，而是一小片区域。
 * 剂量按命中三角面积归一，使结果对采样点总数不敏感。
 */
function accumulateDose(
  dose: Float32Array,
  samples: EngineSample[],
  localHit: Vec3,
  amount: number,
): void {
  const splashRadius = 0.12; // 水花溅射半径（米）
  const r2 = splashRadius * splashRadius;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const dx = s.point[0]! - localHit[0];
    const dy = s.point[1]! - localHit[1];
    const dz = s.point[2]! - localHit[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2) continue;
    const w = Math.exp(-(d2 / r2) * 2.2); // 软边高斯
    dose[i]! += amount * w;
  }
}

interface GridCell {
  key: string;
  ijk: [number, number, number];
  weight: number;
  coveredWeight: number;
  min: Vec3;
  max: Vec3;
  partIds: Map<number, number>;
}

/** 体素网格聚类：覆盖率低于阈值的格子合并为盲区 AABB */
function detectBlindBoxes(
  samples: EngineSample[],
  cover: Float32Array,
  cellSize: number,
  threshold: number,
): BlindBox[] {
  const cells = new Map<string, GridCell>();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const c = cover[i]!;
    const ijk: [number, number, number] = [
      Math.floor(s.point[0] / cellSize),
      Math.floor(s.point[1] / cellSize),
      Math.floor(s.point[2] / cellSize),
    ];
    const key = ijk.join(',');
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        key, ijk, weight: 0, coveredWeight: 0,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        partIds: new Map(),
      };
      cells.set(key, cell);
    }
    cell.weight += s.weight;
    cell.coveredWeight += c * s.weight;
    cell.partIds.set(s.partId, (cell.partIds.get(s.partId) ?? 0) + s.weight);
    for (let k = 0; k < 3; k++) {
      const pk = s.point[k]!;
      if (pk < cell.min[k]!) cell.min[k] = pk;
      if (pk > cell.max[k]!) cell.max[k] = pk;
    }
  }

  // 六邻域连通域合并
  const visited = new Set<string>();
  const boxes: BlindBox[] = [];
  let boxId = 0;
  for (const [startKey, startCell] of cells) {
    if (visited.has(startKey)) continue;
    const avg = startCell.coveredWeight / startCell.weight;
    if (avg >= threshold) { visited.add(startKey); continue; }
    // BFS 连通低覆盖格
    const stack = [startCell];
    const merged: GridCell[] = [];
    visited.add(startKey);
    while (stack.length) {
      const cell = stack.pop()!;
      merged.push(cell);
      const [ix, iy, iz] = cell.ijk;
      const neighbors: [number, number, number][] = [
        [ix + 1, iy, iz], [ix - 1, iy, iz],
        [ix, iy + 1, iz], [ix, iy - 1, iz],
        [ix, iy, iz + 1], [ix, iy, iz - 1],
      ];
      for (const nijk of neighbors) {
        const nk = nijk.join(',');
        if (visited.has(nk)) continue;
        const nb = cells.get(nk);
        if (!nb) continue;
        if (nb.coveredWeight / nb.weight < threshold) {
          visited.add(nk);
          stack.push(nb);
        }
      }
    }
    let min: Vec3 = [Infinity, Infinity, Infinity];
    let max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let w = 0, cw = 0;
    const partVotes = new Map<number, number>();
    for (const c of merged) {
      w += c.weight; cw += c.coveredWeight;
      for (let k = 0; k < 3; k++) {
        const mn = c.min[k]!, mx = c.max[k]!;
        if (mn < min[k]!) min[k] = mn;
        if (mx > max[k]!) max[k] = mx;
      }
      for (const [pid, pw] of c.partIds) partVotes.set(pid, (partVotes.get(pid) ?? 0) + pw);
    }
    let dominantPart = PART_ID['侧面'];
    let dominantW = -1;
    for (const [pid, pw] of partVotes) if (pw > dominantW) { dominantW = pw; dominantPart = pid; }
    // 体积过小的噪点格丢弃
    const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    if (size[0] * size[1] * size[2] < 0.008) continue;
    boxes.push({
      id: boxId++,
      min, max,
      center: v3.scale(v3.add(min, max), 0.5),
      size,
      avgCoverage: +(cw / w).toFixed(3),
      part: BODY_PARTS[dominantPart] ?? '侧面',
    });
  }
  // 按平均覆盖率升序（最差的在前）
  return boxes.sort((a, b) => a.avgCoverage - b.avgCoverage).slice(0, 24);
}
