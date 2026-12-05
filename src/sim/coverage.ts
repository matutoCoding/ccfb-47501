import type { RayHit, VehicleSpec } from './types';
import { clamp } from './math3';

/**
 * 覆盖网格 + 湿润贴图(CPU 侧)。
 *
 * 两套数据同源、职责分离:
 *  - wetness atlas:按网格 UV(车长 u × 环向 v)存储,逐帧上传 WebGL,
 *    驱动车身湿润/泡沫着色;命中点直接用 DDA 返回的 (u,v) 沉积,无需重映射。
 *  - coverage cells:按逻辑面(车顶/侧面/后视镜…)规则采样的单元,
 *    用于覆盖率统计、盲区连通域与 AABB 框选。
 *
 * 后视镜 UV 专用带:环向 v 最大到 (ringN-1)/ringN ≈ 0.955,
 * 因此 v∈[0.97,1] 留给两只后视镜的正/背面。
 */

export const ATLAS_W = 128;
export const ATLAS_H = 64;
const MIRROR_V0 = 0.97;

export interface CoverageCell {
  id: number;
  surfaceId: number;
  /** 车辆局部坐标 */
  pos: [number, number, number];
  normal: [number, number, number];
  /** 瞬时湿润度 0..1,随蒸发/风干衰减(驱动湿润贴图) */
  wet: number;
  /** 瞬时泡沫量 0..1 */
  foam: number;
  /** 累计覆盖标记 0..1,只增不减:本程序中是否被喷到(驱动覆盖率/盲区) */
  covered: number;
  hits: number;
  /** 连通域分组临时标记 */
  component: number;
}

export interface BlindComponent {
  id: number;
  surfaceId: number;
  cellCount: number;
  /** 车辆局部坐标 AABB */
  min: [number, number, number];
  max: [number, number, number];
  /** 占该逻辑面的比例 0..1 */
  areaRatio: number;
}

const NX_TOP = 48;
const NZ_TOP = 20;
const NY_SIDE = 14;
const NY_END = 8;
const NZ_END = 12;

export class CoverageMap {
  readonly cells: CoverageCell[] = [];
  /** RGBA32F:r=湿润度,g=泡沫量 */
  readonly wetness = new Float32Array(ATLAS_W * ATLAS_H * 4);
  /** 规则网格索引,便于命中后 O(1) 找到对应 cell */
  private topGrid: Int32Array;
  private sideGrid: Int32Array; // 2 片,每片 NX_TOP*NY_SIDE
  private endGrid: Int32Array; // 2 片,每片 NZ_END*NY_END
  private mirrorCells: Int32Array; // 2 镜 × 2 面 × 4
  private spec: VehicleSpec;
  private bandSurfaceCounts = new Map<number, number>();

  constructor(spec: VehicleSpec) {
    this.spec = spec;
    this.topGrid = new Int32Array(NX_TOP * NZ_TOP).fill(-1);
    this.sideGrid = new Int32Array(2 * NX_TOP * NY_SIDE).fill(-1);
    this.endGrid = new Int32Array(2 * NZ_END * NY_END).fill(-1);
    this.mirrorCells = new Int32Array(16).fill(-1);
    this.buildTop();
    this.buildSides();
    this.buildEnds();
    this.buildMirrors();
    for (const c of this.cells) {
      this.bandSurfaceCounts.set(c.surfaceId, (this.bandSurfaceCounts.get(c.surfaceId) ?? 0) + 1);
    }
  }

  private add(surfaceId: number, pos: [number, number, number], normal: [number, number, number]): number {
    const id = this.cells.length;
    this.cells.push({ id, surfaceId, pos, normal, wet: 0, foam: 0, covered: 0, hits: 0, component: -1 });
    return id;
  }

  /** 轮廓按 x 插值 */
  private stationAt(x: number) {
    const prof = this.spec.profile;
    if (x <= prof[0].x) return prof[0];
    for (let i = 0; i < prof.length - 1; i++) {
      const a = prof[i], b = prof[i + 1];
      if (x >= a.x && x <= b.x) {
        const t = (x - a.x) / (b.x - a.x);
        return {
          x,
          halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
          topY: a.topY + (b.topY - a.topY) * t,
          bottomY: a.bottomY + (b.bottomY - a.bottomY) * t,
          shoulderR: a.shoulderR + (b.shoulderR - a.shoulderR) * t,
        };
      }
    }
    return prof[prof.length - 1];
  }

  private classifyTop(rel: number, slope: number): number {
    if (rel < 0.28 && slope > 0.15) return 1;
    if (rel > 0.82 && slope < -0.15) return 2;
    return 0;
  }

  private buildTop(): void {
    const { length } = this.spec;
    for (let ix = 0; ix < NX_TOP; ix++) {
      const x = ((ix + 0.5) / NX_TOP) * length;
      const st = this.stationAt(x);
      const stNext = this.stationAt(Math.min(length, x + length / NX_TOP));
      const slope = (stNext.topY - st.topY) / Math.max(1e-6, length / NX_TOP);
      const sid = this.classifyTop(x / length, slope);
      for (let iz = 0; iz < NZ_TOP; iz++) {
        const f = (iz + 0.5) / NZ_TOP * 2 - 1; // -1..1
        const z = f * st.halfWidth * 0.92;
        const y = st.topY + 0.004;
        const id = this.add(sid, [x, y, z], [0, 1, 0]);
        this.topGrid[ix * NZ_TOP + iz] = id;
      }
    }
  }

  private buildSides(): void {
    const { length } = this.spec;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1; // +z 车辆左侧
      for (let ix = 0; ix < NX_TOP; ix++) {
        const x = ((ix + 0.5) / NX_TOP) * length;
        const st = this.stationAt(x);
        for (let iy = 0; iy < NY_SIDE; iy++) {
          const f = (iy + 0.5) / NY_SIDE;
          const y = st.bottomY + f * (st.topY - st.shoulderR - st.bottomY);
          const z = sign * (st.halfWidth + 0.002);
          const id = this.add(3, [x, y, z], [0, 0, sign]);
          this.sideGrid[(side * NX_TOP + ix) * NY_SIDE + iy] = id;
        }
      }
    }
  }

  private buildEnds(): void {
    const { length, width, height, profile } = this.spec;
    const ends = [
      { x: 0.004, front: true, st: profile[0] },
      { x: length - 0.004, front: false, st: profile[profile.length - 1] },
    ];
    ends.forEach((e, ei) => {
      for (let iz = 0; iz < NZ_END; iz++) {
        const fz = (iz + 0.5) / NZ_END * 2 - 1;
        for (let iy = 0; iy < NY_END; iy++) {
          const fy = (iy + 0.5) / NY_END;
          const y = e.st.bottomY + fy * (e.st.topY - e.st.bottomY);
          const z = fz * e.st.halfWidth * 0.9;
          const id = this.add(4, [e.x, y, z], [e.front ? -1 : 1, 0, 0]);
          this.endGrid[(ei * NZ_END + iz) * NY_END + iy] = id;
        }
      }
    });
    void width; void height;
  }

  private buildMirrors(): void {
    this.spec.mirrors.forEach((m, mi) => {
      // face 0 = 镜面(朝外 normal 方向),face 1 = 背面(投诉高发区)
      for (let face = 0; face < 2; face++) {
        const sign = face === 0 ? 1 : -1;
        for (let a = 0; a < 2; a++) {
          for (let b = 0; b < 2; b++) {
            const pos: [number, number, number] = [
              m.center[0] + (a - 0.5) * m.half[0],
              m.center[1] + (b - 0.5) * m.half[1],
              m.center[2] + sign * (m.half[2] + 0.002),
            ];
            const normal: [number, number, number] = [
              m.normal[0] * sign,
              m.normal[1] * sign,
              m.normal[2] * sign,
            ];
            const id = this.add(5, pos, normal);
            this.mirrorCells[mi * 8 + face * 4 + a * 2 + b] = id;
          }
        }
      }
    });
  }

  /** 沉积一次命中:湿润贴图(按网格 UV)+ 逻辑 cell(按几何位置)双写 */
  deposit(hit: RayHit, amount: number, foamAmount: number): void {
    this.splat(hit.u, hit.v, amount, foamAmount);
    let cellId = -1;
    switch (hit.surfaceId) {
      case 0: case 1: case 2:
        cellId = this.topCellAt(hit.point);
        break;
      case 3:
        cellId = this.sideCellAt(hit.point);
        break;
      case 4:
        cellId = this.endCellAt(hit.point);
        break;
      case 5:
        cellId = this.mirrorCellAt(hit);
        break;
    }
    if (cellId >= 0) {
      const c = this.cells[cellId];
      c.wet = clamp(c.wet + amount, 0, 1);
      c.foam = clamp(c.foam + foamAmount, 0, 1);
      // 累计覆盖只增不减,保证风干后覆盖率/盲区结论不丢失
      c.covered = clamp(c.covered + amount, 0, 1);
      c.hits++;
    }
  }

  private splat(u: number, v: number, wet: number, foam: number): void {
    const cx = u * ATLAS_W;
    const cy = v * ATLAS_H;
    const R = 1.5;
    const x0 = Math.max(0, Math.floor(cx - R));
    const x1 = Math.min(ATLAS_W - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R));
    const y1 = Math.min(ATLAS_H - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
        const w = Math.exp(-d2 / (R * R));
        const idx = (y * ATLAS_W + x) * 4;
        this.wetness[idx] = clamp(this.wetness[idx] + wet * w, 0, 1);
        this.wetness[idx + 1] = clamp(this.wetness[idx + 1] + foam * w, 0, 1);
      }
    }
  }

  private topCellAt(p: [number, number, number]): number {
    const ix = clamp(Math.floor((p[0] / this.spec.length) * NX_TOP), 0, NX_TOP - 1);
    const st = this.stationAt(p[0]);
    const iz = clamp(
      Math.floor(((p[2] / (st.halfWidth * 0.92) + 1) * 0.5) * NZ_TOP),
      0,
      NZ_TOP - 1,
    );
    return this.topGrid[ix * NZ_TOP + iz];
  }

  private sideCellAt(p: [number, number, number]): number {
    const side = p[2] >= 0 ? 0 : 1;
    const ix = clamp(Math.floor((p[0] / this.spec.length) * NX_TOP), 0, NX_TOP - 1);
    const st = this.stationAt(p[0]);
    const span = st.topY - st.shoulderR - st.bottomY;
    const iy = clamp(Math.floor(((p[1] - st.bottomY) / span) * NY_SIDE), 0, NY_SIDE - 1);
    return this.sideGrid[(side * NX_TOP + ix) * NY_SIDE + iy];
  }

  private endCellAt(p: [number, number, number]): number {
    const ei = p[0] < this.spec.length / 2 ? 0 : 1;
    const st = ei === 0 ? this.spec.profile[0] : this.spec.profile[this.spec.profile.length - 1];
    const iz = clamp(
      Math.floor(((p[2] / (st.halfWidth * 0.9) + 1) * 0.5) * NZ_END),
      0,
      NZ_END - 1,
    );
    const iy = clamp(
      Math.floor(((p[1] - st.bottomY) / (st.topY - st.bottomY)) * NY_END),
      0,
      NY_END - 1,
    );
    return this.endGrid[(ei * NZ_END + iz) * NY_END + iy];
  }

  private mirrorCellAt(hit: RayHit): number {
    let mi = 0;
    let bestD = Infinity;
    this.spec.mirrors.forEach((m, i) => {
      const d =
        (m.center[0] - hit.point[0]) ** 2 +
        (m.center[1] - hit.point[1]) ** 2 +
        (m.center[2] - hit.point[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        mi = i;
      }
    });
    const m = this.spec.mirrors[mi];
    const facing =
      hit.normal[0] * m.normal[0] + hit.normal[1] * m.normal[1] + hit.normal[2] * m.normal[2];
    const face = facing >= 0 ? 0 : 1;
    const a = hit.point[0] > m.center[0] ? 1 : 0;
    const b = hit.point[1] > m.center[1] ? 1 : 0;
    return this.mirrorCells[mi * 8 + face * 4 + a * 2 + b];
  }

  /** 每帧干燥/泡沫消散;风干阶段倍率更高。累计覆盖 covered 不受影响 */
  evaporate(dt: number, dryRate: number, foamRate: number): void {
    const wDecay = 1 - Math.min(0.9, dryRate * dt);
    const fDecay = 1 - Math.min(0.95, foamRate * dt);
    const tex = this.wetness;
    for (let i = 0; i < tex.length; i += 4) {
      tex[i] *= wDecay;
      tex[i + 1] *= fDecay;
    }
    for (const c of this.cells) {
      c.wet *= wDecay;
      c.foam *= fDecay;
    }
  }

  reset(): void {
    this.wetness.fill(0);
    for (const c of this.cells) {
      c.wet = 0;
      c.foam = 0;
      c.covered = 0;
      c.hits = 0;
      c.component = -1;
    }
  }

  // ---------- 统计与盲区 ----------

  /** 单逻辑面累计覆盖率 0..1(基于持久覆盖标记,不受风干影响) */
  surfaceCoverage(surfaceId: number): number {
    let total = 0, wet = 0;
    for (const c of this.cells) {
      if (c.surfaceId !== surfaceId) continue;
      total++;
      if (c.covered >= 0.25) wet++;
    }
    return total === 0 ? 1 : wet / total;
  }

  overallCoverage(): number {
    let wet = 0;
    for (const c of this.cells) if (c.covered >= 0.25) wet++;
    return wet / this.cells.length;
  }

  /**
   * 盲区连通域:累计覆盖不足的 cell 按规则网格 4 邻接 BFS 合并,
   * 面积过小的孤立点忽略,但后视镜单 cell 即上报。
   */
  findBlindComponents(wetThreshold = 0.25): BlindComponent[] {
    for (const c of this.cells) c.component = -1;
    const blind = this.cells.filter((c) => c.covered < wetThreshold);
    const blindSet = new Set(blind.map((c) => c.id));
    const comps: BlindComponent[] = [];
    let compId = 0;

    const neighbors = (id: number): number[] => {
      const out: number[] = [];
      const push = (cid: number) => {
        if (cid >= 0 && blindSet.has(cid)) out.push(cid);
      };
      // 顶面网格
      const ti = this.topGrid.indexOf(id);
      if (ti >= 0) {
        const ix = Math.floor(ti / NZ_TOP), iz = ti % NZ_TOP;
        if (ix > 0) push(this.topGrid[(ix - 1) * NZ_TOP + iz]);
        if (ix < NX_TOP - 1) push(this.topGrid[(ix + 1) * NZ_TOP + iz]);
        if (iz > 0) push(this.topGrid[ix * NZ_TOP + iz - 1]);
        if (iz < NZ_TOP - 1) push(this.topGrid[ix * NZ_TOP + iz + 1]);
        return out;
      }
      const si = this.sideGrid.indexOf(id);
      if (si >= 0) {
        const side = Math.floor(si / (NX_TOP * NY_SIDE));
        const rem = si % (NX_TOP * NY_SIDE);
        const ix = Math.floor(rem / NY_SIDE), iy = rem % NY_SIDE;
        const at = (x: number, y: number) =>
          this.sideGrid[(side * NX_TOP + x) * NY_SIDE + y];
        if (ix > 0) push(at(ix - 1, iy));
        if (ix < NX_TOP - 1) push(at(ix + 1, iy));
        if (iy > 0) push(at(ix, iy - 1));
        if (iy < NY_SIDE - 1) push(at(ix, iy + 1));
        return out;
      }
      const ei = this.endGrid.indexOf(id);
      if (ei >= 0) {
        const side = Math.floor(ei / (NZ_END * NY_END));
        const rem = ei % (NZ_END * NY_END);
        const iz = Math.floor(rem / NY_END), iy = rem % NY_END;
        const at = (z: number, y: number) =>
          this.endGrid[(side * NZ_END + z) * NY_END + y];
        if (iz > 0) push(at(iz - 1, iy));
        if (iz < NZ_END - 1) push(at(iz + 1, iy));
        if (iy > 0) push(at(iz, iy - 1));
        if (iy < NY_END - 1) push(at(iz, iy + 1));
        return out;
      }
      const mi = this.mirrorCells.indexOf(id);
      if (mi >= 0) {
        const mirror = Math.floor(mi / 8);
        const face = Math.floor((mi % 8) / 4);
        const sub = mi % 4;
        const a = Math.floor(sub / 2), b = sub % 2;
        const at = (aa: number, bb: number) =>
          this.mirrorCells[mirror * 8 + face * 4 + aa * 2 + bb];
        if (a > 0) push(at(a - 1, b));
        if (a < 1) push(at(a + 1, b));
        if (b > 0) push(at(a, b - 1));
        if (b < 1) push(at(a, b + 1));
      }
      return out;
    };

    for (const start of blind) {
      if (start.component >= 0) continue;
      const queue = [start.id];
      start.component = compId;
      const members: CoverageCell[] = [];
      while (queue.length) {
        const id = queue.shift()!;
        const cell = this.cells[id];
        members.push(cell);
        for (const nb of neighbors(id)) {
          const nc = this.cells[nb];
          if (nc.component < 0) {
            nc.component = compId;
            queue.push(nb);
          }
        }
      }
      const surfaceId = members[0].surfaceId;
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (const c of members) {
        for (let k = 0; k < 3; k++) {
          if (c.pos[k] < min[k]) min[k] = c.pos[k];
          if (c.pos[k] > max[k]) max[k] = c.pos[k];
        }
      }
      const surfaceTotal = this.bandSurfaceCounts.get(surfaceId) ?? members.length;
      comps.push({
        id: compId,
        surfaceId,
        cellCount: members.length,
        min,
        max,
        areaRatio: members.length / surfaceTotal,
      });
      compId++;
    }

    // 过滤:车身面至少 4 个 cell;后视镜 1 个即保留
    return comps
      .filter((c) => (c.surfaceId === 5 ? c.cellCount >= 1 : c.cellCount >= 4))
      .sort((a, b) => b.cellCount - a.cellCount);
  }
}

/** 后视镜在湿润贴图中的 UV 带(与 vehicle.ts 网格 UV 保持一致) */
export const MIRROR_UV = {
  v0: MIRROR_V0,
  uRanges: [
    [0.02, 0.055],
    [0.12, 0.155],
  ] as const,
};
