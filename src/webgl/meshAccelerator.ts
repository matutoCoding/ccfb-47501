/**
 * 均匀体素加速结构（车身局部坐标，构建一次复用）。
 * 粒子求交时把世界位置平移回局部坐标即可，避免每帧重建。
 * 短射线（一帧位移）只跨越 1~2 个格子，用线段包围盒枚举候选三角，
 * 省掉 DDA/Set 分配，将每帧成本压到 45FPS 预算内。
 */
import type { Vec3 } from '../types.ts';
import { type RayHit, type Triangle, v3 } from '../core/geometry.ts';

export class MeshAccelerator {
  private tris: Triangle[];
  private cell: number;
  private origin: Vec3;
  private dims: [number, number, number];
  /** 格子线性索引 → 三角索引数组 */
  private buckets: Map<number, number[]> = new Map();

  constructor(tris: Triangle[], cellSize = 0.35) {
    this.tris = tris;
    this.cell = cellSize;
    let min: Vec3 = [Infinity, Infinity, Infinity];
    let max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) {
      for (const p of [t.a, t.b, t.c]) {
        for (let k = 0; k < 3; k++) {
          if (p[k]! < min[k]!) min[k] = p[k]!;
          if (p[k]! > max[k]!) max[k] = p[k]!;
        }
      }
    }
    this.origin = [min[0]! - cellSize, min[1]! - cellSize, min[2]! - cellSize];
    const span: Vec3 = [
      max[0]! - min[0]! + 2 * cellSize,
      max[1]! - min[1]! + 2 * cellSize,
      max[2]! - min[2]! + 2 * cellSize,
    ];
    this.dims = [
      Math.max(1, Math.ceil(span[0] / cellSize)),
      Math.max(1, Math.ceil(span[1] / cellSize)),
      Math.max(1, Math.ceil(span[2] / cellSize)),
    ];
    for (let i = 0; i < tris.length; i++) this.insert(i, tris[i]!);
  }

  private cellIndex(ix: number, iy: number, iz: number): number {
    return ix * this.dims[1]! * this.dims[2]! + iy * this.dims[2]! + iz;
  }

  private insert(triIdx: number, t: Triangle): void {
    let lo: Vec3 = [Infinity, Infinity, Infinity];
    let hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of [t.a, t.b, t.c]) {
      for (let k = 0; k < 3; k++) {
        if (p[k]! < lo[k]!) lo[k] = p[k]!;
        if (p[k]! > hi[k]!) hi[k] = p[k]!;
      }
    }
    const c0 = this.pointCell(lo);
    const c1 = this.pointCell(hi);
    for (let ix = c0[0]; ix <= c1[0]; ix++) {
      for (let iy = c0[1]; iy <= c1[1]; iy++) {
        for (let iz = c0[2]; iz <= c1[2]; iz++) {
          const key = this.cellIndex(ix, iy, iz);
          let list = this.buckets.get(key);
          if (!list) { list = []; this.buckets.set(key, list); }
          list.push(triIdx);
        }
      }
    }
  }

  private pointCell(p: Vec3): [number, number, number] {
    return [
      Math.max(0, Math.min(this.dims[0]! - 1, Math.floor((p[0]! - this.origin[0]!) / this.cell))),
      Math.max(0, Math.min(this.dims[1]! - 1, Math.floor((p[1]! - this.origin[1]!) / this.cell))),
      Math.max(0, Math.min(this.dims[2]! - 1, Math.floor((p[2]! - this.origin[2]!) / this.cell))),
    ];
  }

  /** 点是否落在体素网格范围内 */
  private inGrid(p: Vec3): boolean {
    for (let k = 0; k < 3; k++) {
      const ci = Math.floor((p[k]! - this.origin[k]!) / this.cell);
      if (ci < 0 || ci >= this.dims[k]!) return false;
    }
    return true;
  }

  /**
   * 短射线求交：枚举线段包围盒覆盖的格子（通常 1~4 个），
   * 对格内候选三角做 Möller–Trumbore，返回最近命中。
   * 起点在网格外且终点也在网格外时直接返回 null（快速剔除）。
   */
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null {
    const end: Vec3 = [
      origin[0]! + dir[0]! * maxDist,
      origin[1]! + dir[1]! * maxDist,
      origin[2]! + dir[2]! * maxDist,
    ];
    if (!this.inGrid(origin) && !this.inGrid(end)) return null;

    const c0 = this.pointCell(origin);
    const c1 = this.pointCell(end);
    let best: RayHit | null = null;
    // 线段很短，包围盒内格子数很少，用小数组去重避免 Set 分配
    const seen: number[] = [];
    for (let ix = c0[0]; ix <= c1[0]; ix++) {
      for (let iy = c0[1]; iy <= c1[1]; iy++) {
        for (let iz = c0[2]; iz <= c1[2]; iz++) {
          const key = this.cellIndex(ix, iy, iz);
          if (seen.includes(key)) continue;
          seen.push(key);
          const list = this.buckets.get(key);
          if (!list) continue;
          for (let li = 0; li < list.length; li++) {
            const ti = list[li]!;
            const tri = this.tris[ti]!;
            const t = rayTri(origin, dir, tri, best?.dist ?? maxDist);
            if (t !== null && (best === null || t < best.dist)) {
              const n = v3.norm(v3.cross(v3.sub(tri.b, tri.a), v3.sub(tri.c, tri.a)));
              best = {
                dist: t,
                point: v3.add(origin, v3.scale(dir, t)),
                normal: n,
                partId: tri.partId,
                triIndex: ti,
              };
            }
          }
        }
      }
    }
    return best;
  }
}

/** 单三角 Möller–Trumbore */
function rayTri(origin: Vec3, dir: Vec3, tri: Triangle, maxDist: number): number | null {
  const eps = 1e-7;
  const edge1 = v3.sub(tri.b, tri.a);
  const edge2 = v3.sub(tri.c, tri.a);
  const h = v3.cross(dir, edge2);
  const det = v3.dot(edge1, h);
  if (det > -eps && det < eps) return null;
  const f = 1 / det;
  const s = v3.sub(origin, tri.a);
  const u = f * v3.dot(s, h);
  if (u < 0 || u > 1) return null;
  const q = v3.cross(s, edge1);
  const v = f * v3.dot(dir, q);
  if (v < 0 || u + v > 1) return null;
  const t = f * v3.dot(edge2, q);
  if (t > eps && t <= maxDist) return t;
  return null;
}
