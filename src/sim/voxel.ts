import type { RayHit, TriangleMesh } from './types';
import type { Vec3 } from './math3';
import { dot, sub } from './math3';

/**
 * 均匀体素加速结构 + Amanatides-Woo DDA 光线遍历。
 *
 * 一致性约定(全项目唯一的求交入口):
 *  - 水柱/泡沫粒子每帧用 castRay 走线段碰撞;
 *  - 覆盖积分的喷嘴锥角射线用同一个 castRay;
 *  - 盲区框选基于这些命中沉积的覆盖网格。
 * 这样"画面看到的水柱落点"和"覆盖报告"在几何上严格同源。
 */

interface TriPrimitive {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  na: Vec3;
  nb: Vec3;
  nc: Vec3;
  normal: Vec3;
  surfaceId: number;
  uva: Vec3;
  uvb: Vec3;
  uvc: Vec3;
}

export class VoxelField {
  readonly cell: number;
  readonly origin: Vec3;
  readonly dims: [number, number, number];
  private occupancy: Uint8Array;
  /** 体素线性索引 -> 三角形序号列表(仅表面体素在 Map 中) */
  private lists: Map<number, number[]> = new Map();
  private tris: TriPrimitive[] = [];

  constructor(mesh: TriangleMesh, cell = 0.035, margin = 0.06) {
    this.cell = cell;
    let min: Vec3 = [Infinity, Infinity, Infinity];
    let max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const p = mesh.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (p[i + k] < min[k]) min[k] = p[i + k];
        if (p[i + k] > max[k]) max[k] = p[i + k];
      }
    }
    this.origin = [min[0] - margin, min[1] - margin, min[2] - margin];
    const hi: Vec3 = [max[0] + margin, max[1] + margin, max[2] + margin];
    this.dims = [
      Math.max(1, Math.ceil((hi[0] - this.origin[0]) / cell)),
      Math.max(1, Math.ceil((hi[1] - this.origin[1]) / cell)),
      Math.max(1, Math.ceil((hi[2] - this.origin[2]) / cell)),
    ];
    const total = this.dims[0] * this.dims[1] * this.dims[2];
    this.occupancy = new Uint8Array(total);

    // 拆解三角形
    const idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
      const a: Vec3 = [p[ia * 3], p[ia * 3 + 1], p[ia * 3 + 2]];
      const b: Vec3 = [p[ib * 3], p[ib * 3 + 1], p[ib * 3 + 2]];
      const c: Vec3 = [p[ic * 3], p[ic * 3 + 1], p[ic * 3 + 2]];
      const e1 = sub(b, a), e2 = sub(c, a);
      const nn = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ] as Vec3;
      const nl = Math.hypot(nn[0], nn[1], nn[2]) || 1;
      const tri: TriPrimitive = {
        a, b, c,
        na: [mesh.normals[ia * 3], mesh.normals[ia * 3 + 1], mesh.normals[ia * 3 + 2]],
        nb: [mesh.normals[ib * 3], mesh.normals[ib * 3 + 1], mesh.normals[ib * 3 + 2]],
        nc: [mesh.normals[ic * 3], mesh.normals[ic * 3 + 1], mesh.normals[ic * 3 + 2]],
        normal: [nn[0] / nl, nn[1] / nl, nn[2] / nl],
        surfaceId: mesh.surfaceId[ia],
        uva: [mesh.uvs[ia * 2], mesh.uvs[ia * 2 + 1], 0],
        uvb: [mesh.uvs[ib * 2], mesh.uvs[ib * 2 + 1], 0],
        uvc: [mesh.uvs[ic * 2], mesh.uvs[ic * 2 + 1], 0],
      };
      const ti = this.tris.length;
      this.tris.push(tri);
      this.voxelizeTri(tri, ti);
    }
  }

  get triangleCount(): number {
    return this.tris.length;
  }

  get occupiedVoxelCount(): number {
    return this.lists.size;
  }

  private voxelIndex(ix: number, iy: number, iz: number): number {
    return (ix * this.dims[1] + iy) * this.dims[2] + iz;
  }

  private voxelizeTri(tri: TriPrimitive, ti: number): void {
    const lo: Vec3 = [
      Math.min(tri.a[0], tri.b[0], tri.c[0]),
      Math.min(tri.a[1], tri.b[1], tri.c[1]),
      Math.min(tri.a[2], tri.b[2], tri.c[2]),
    ];
    const hi: Vec3 = [
      Math.max(tri.a[0], tri.b[0], tri.c[0]),
      Math.max(tri.a[1], tri.b[1], tri.c[1]),
      Math.max(tri.a[2], tri.b[2], tri.c[2]),
    ];
    const i0 = this.pointToVoxelClamped(lo);
    const i1 = this.pointToVoxelClamped(hi);
    for (let ix = i0[0]; ix <= i1[0]; ix++) {
      for (let iy = i0[1]; iy <= i1[1]; iy++) {
        for (let iz = i0[2]; iz <= i1[2]; iz++) {
          // AABB 只是候选,必须做三角形-体素 SAT 重叠判定,
          // 否则车顶中线等"顶点缝"所在体素会被漏标,垂直射线穿过空列
          const boxLo: Vec3 = [
            this.origin[0] + ix * this.cell,
            this.origin[1] + iy * this.cell,
            this.origin[2] + iz * this.cell,
          ];
          const boxHi: Vec3 = [boxLo[0] + this.cell, boxLo[1] + this.cell, boxLo[2] + this.cell];
          if (!triBoxOverlap(tri, boxLo, boxHi)) continue;
          const vi = this.voxelIndex(ix, iy, iz);
          this.occupancy[vi] = 1;
          let arr = this.lists.get(vi);
          if (!arr) {
            arr = [];
            this.lists.set(vi, arr);
          }
          if (!arr.includes(ti)) arr.push(ti);
        }
      }
    }
  }

  private pointToVoxelClamped(q: Vec3): [number, number, number] {
    const d = this.dims;
    const ix = Math.min(d[0] - 1, Math.max(0, Math.floor((q[0] - this.origin[0]) / this.cell)));
    const iy = Math.min(d[1] - 1, Math.max(0, Math.floor((q[1] - this.origin[1]) / this.cell)));
    const iz = Math.min(d[2] - 1, Math.max(0, Math.floor((q[2] - this.origin[2]) / this.cell)));
    return [ix, iy, iz];
  }

  isOccupied(q: Vec3): boolean {
    const fx = (q[0] - this.origin[0]) / this.cell;
    const fy = (q[1] - this.origin[1]) / this.cell;
    const fz = (q[2] - this.origin[2]) / this.cell;
    if (fx < 0 || fy < 0 || fz < 0) return false;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    if (ix >= this.dims[0] || iy >= this.dims[1] || iz >= this.dims[2]) return false;
    return this.occupancy[this.voxelIndex(ix, iy, iz)] === 1;
  }

  /** Möller–Trumbore 单三角形求交,返回正向最近 t(>eps),未中返回 Infinity */
  private hitTri(tri: TriPrimitive, origin: Vec3, dir: Vec3, maxT: number): { t: number; u: number; v: number } | null {
    const e1 = sub(tri.b, tri.a);
    const e2 = sub(tri.c, tri.a);
    const p = [
      dir[1] * e2[2] - dir[2] * e2[1],
      dir[2] * e2[0] - dir[0] * e2[2],
      dir[0] * e2[1] - dir[1] * e2[0],
    ] as Vec3;
    const det = dot(e1, p);
    // 近平行(车顶近水平面 + 垂直射线)给较大容差,避免漏检
    if (Math.abs(det) < 1e-9) return null;
    const inv = 1 / det;
    const tv = sub(origin, tri.a);
    const u = dot(tv, p) * inv;
    if (u < -1e-5 || u > 1 + 1e-5) return null;
    const q = [
      tv[1] * e1[2] - tv[2] * e1[1],
      tv[2] * e1[0] - tv[0] * e1[2],
      tv[0] * e1[1] - tv[1] * e1[0],
    ] as Vec3;
    const v = dot(dir, q) * inv;
    if (v < -1e-5 || u + v > 1 + 1e-5) return null;
    const t = dot(e2, q) * inv;
    if (t < 1e-6 || t > maxT + 1e-6) return null;
    return { t, u: Math.max(0, Math.min(1, u)), v: Math.max(0, Math.min(1, v)) };
  }

  /**
   * 光线求交(标准 Amanatides-Woo DDA)。
   * 遍历光线穿过网格包围盒的全部体素,逐体素做三角形精确求交,
   * 取全局最近命中;不依赖体素顺序做提前返回,边界更健壮。
   * origin/dir 在网格所在坐标系(车辆局部坐标)。
   */
  castRay(origin: Vec3, dir: Vec3, maxDist = 30): RayHit | null {
    const [nx, ny, nz] = this.dims;
    // 1. 光线与网格包围盒 slab 求交
    let tEnter = 0;
    let tExit = maxDist;
    for (let k = 0; k < 3; k++) {
      const o = origin[k];
      const d = dir[k];
      const lo = this.origin[k];
      const hi = lo + this.dims[k] * this.cell;
      if (Math.abs(d) < 1e-12) {
        if (o < lo || o > hi) return null;
        continue;
      }
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tEnter = Math.max(tEnter, t1);
      tExit = Math.min(tExit, t2);
      if (tEnter > tExit) return null;
    }
    if (tExit <= 0) return null;
    const start: Vec3 = [
      origin[0] + dir[0] * tEnter,
      origin[1] + dir[1] * tEnter,
      origin[2] + dir[2] * tEnter,
    ];
    let ix = Math.floor((start[0] - this.origin[0]) / this.cell);
    let iy = Math.floor((start[1] - this.origin[1]) / this.cell);
    let iz = Math.floor((start[2] - this.origin[2]) / this.cell);
    ix = Math.min(nx - 1, Math.max(0, ix));
    iy = Math.min(ny - 1, Math.max(0, iy));
    iz = Math.min(nz - 1, Math.max(0, iz));

    const stepX = dir[0] > 0 ? 1 : dir[0] < 0 ? -1 : 0;
    const stepY = dir[1] > 0 ? 1 : dir[1] < 0 ? -1 : 0;
    const stepZ = dir[2] > 0 ? 1 : dir[2] < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(this.cell / dir[0]) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(this.cell / dir[1]) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(this.cell / dir[2]) : Infinity;

    // 距起点到"沿射线方向的下一个体素边界"的行程
    const distToBoundary = (i: number, step: number, k: number): number => {
      if (step === 0) return Infinity;
      const boundaryCoord = this.origin[k] + (step > 0 ? i + 1 : i) * this.cell;
      return (boundaryCoord - origin[k]) / dir[k];
    };
    let tMaxX = distToBoundary(ix, stepX, 0);
    let tMaxY = distToBoundary(iy, stepY, 1);
    let tMaxZ = distToBoundary(iz, stepZ, 2);
    // 起点恰在边界上(网格外进入的首格)时,该轴首个边界可能 <= tEnter,补一格
    if (stepX !== 0 && tMaxX <= tEnter) tMaxX += tDeltaX;
    if (stepY !== 0 && tMaxY <= tEnter) tMaxY += tDeltaY;
    if (stepZ !== 0 && tMaxZ <= tEnter) tMaxZ += tDeltaZ;

    let best: RayHit | null = null;
    let guard = nx * ny * nz + 8;
    while (guard-- > 0) {
      if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) break;
      const arr = this.lists.get(this.voxelIndex(ix, iy, iz));
      if (arr) {
        for (const ti of arr) {
          const tri = this.tris[ti];
          const hit = this.hitTri(tri, origin, dir, best ? best.t : maxDist);
          if (hit && (!best || hit.t < best.t)) {
            const w = 1 - hit.u - hit.v;
            const point: Vec3 = [
              origin[0] + dir[0] * hit.t,
              origin[1] + dir[1] * hit.t,
              origin[2] + dir[2] * hit.t,
            ];
            const n: Vec3 = [
              tri.na[0] * w + tri.nb[0] * hit.u + tri.nc[0] * hit.v,
              tri.na[1] * w + tri.nb[1] * hit.u + tri.nc[1] * hit.v,
              tri.na[2] * w + tri.nb[2] * hit.u + tri.nc[2] * hit.v,
            ];
            const nl = Math.hypot(n[0], n[1], n[2]) || 1;
            best = {
              point,
              normal: [n[0] / nl, n[1] / nl, n[2] / nl],
              t: hit.t,
              surfaceId: tri.surfaceId,
              meshIndex: ti,
              u: tri.uva[0] * w + tri.uvb[0] * hit.u + tri.uvc[0] * hit.v,
              v: tri.uva[1] * w + tri.uvb[1] * hit.u + tri.uvc[1] * hit.v,
            };
          }
        }
      }
      // 推进到下一体素
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        if (tMaxX > tExit) break;
        ix += stepX; tMaxX += tDeltaX;
      } else if (tMaxY < tMaxZ) {
        if (tMaxY > tExit) break;
        iy += stepY; tMaxY += tDeltaY;
      } else {
        if (tMaxZ > tExit) break;
        iz += stepZ; tMaxZ += tDeltaZ;
      }
    }
    return best;
  }

  /** 暴力遍历全部三角形(仅用于单元测试交叉验证) */
  castRayBruteForce(origin: Vec3, dir: Vec3, maxDist = 30): RayHit | null {
    let best: RayHit | null = null;
    this.tris.forEach((tri, ti) => {
      const hit = this.hitTri(tri, origin, dir, best ? best.t : maxDist);
      if (hit && (!best || hit.t < best.t)) {
        const w = 1 - hit.u - hit.v;
        best = {
          point: [
            origin[0] + dir[0] * hit.t,
            origin[1] + dir[1] * hit.t,
            origin[2] + dir[2] * hit.t,
          ],
          normal: tri.normal,
          t: hit.t,
          surfaceId: tri.surfaceId,
          meshIndex: ti,
          u: tri.uva[0] * w + tri.uvb[0] * hit.u + tri.uvc[0] * hit.v,
          v: tri.uva[1] * w + tri.uvb[1] * hit.u + tri.uvc[1] * hit.v,
        };
      }
    });
    return best;
  }
}

/**
 * 三角形 vs 轴对齐包围盒 SAT 判定(Akenine-Möller 2001)。
 * 在盒子中心坐标系下做 13 条分离轴测试。
 */
function triBoxOverlap(tri: TriPrimitive, boxLo: Vec3, boxHi: Vec3): boolean {
  const center: Vec3 = [
    (boxLo[0] + boxHi[0]) / 2,
    (boxLo[1] + boxHi[1]) / 2,
    (boxLo[2] + boxHi[2]) / 2,
  ];
  const h: Vec3 = [
    (boxHi[0] - boxLo[0]) / 2,
    (boxHi[1] - boxLo[1]) / 2,
    (boxHi[2] - boxLo[2]) / 2,
  ];
  const v0: Vec3 = [tri.a[0] - center[0], tri.a[1] - center[1], tri.a[2] - center[2]];
  const v1: Vec3 = [tri.b[0] - center[0], tri.b[1] - center[1], tri.b[2] - center[2]];
  const v2: Vec3 = [tri.c[0] - center[0], tri.c[1] - center[1], tri.c[2] - center[2]];
  const e0: Vec3 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
  const e1: Vec3 = [v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]];
  const e2: Vec3 = [v0[0] - v2[0], v0[1] - v2[1], v0[2] - v2[2]];

  // 9 条边×轴
  const edgeAxis: [Vec3, Vec3][] = [
    [e0, [1, 0, 0]], [e0, [0, 1, 0]], [e0, [0, 0, 1]],
    [e1, [1, 0, 0]], [e1, [0, 1, 0]], [e1, [0, 0, 1]],
    [e2, [1, 0, 0]], [e2, [0, 1, 0]], [e2, [0, 0, 1]],
  ];
  for (const [e, axis] of edgeAxis) {
    const axis2: Vec3 = [
      e[1] * axis[2] - e[2] * axis[1],
      e[2] * axis[0] - e[0] * axis[2],
      e[0] * axis[1] - e[1] * axis[0],
    ];
    if (axis2.every((q) => q === 0)) continue;
    if (!satAxis(axis2, [v0, v1, v2], h)) return false;
  }
  // 3 条盒轴:三角形顶点区间与盒子区间
  for (let k = 0; k < 3; k++) {
    const min = Math.min(v0[k], v1[k], v2[k]);
    const max = Math.max(v0[k], v1[k], v2[k]);
    if (min > h[k] || max < -h[k]) return false;
  }
  // 三角形法线轴
  const n: Vec3 = [
    e0[1] * e1[2] - e0[2] * e1[1],
    e0[2] * e1[0] - e0[0] * e1[2],
    e0[0] * e1[1] - e0[1] * e1[0],
  ];
  if (!satAxis(n, [v0, v1, v2], h)) return false;
  return true;
}

function satAxis(axis: Vec3, verts: Vec3[], h: Vec3): boolean {
  let min = Infinity;
  let max = -Infinity;
  for (const v of verts) {
    const d = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
    if (d < min) min = d;
    if (d > max) max = d;
  }
  const radius =
    h[0] * Math.abs(axis[0]) + h[1] * Math.abs(axis[1]) + h[2] * Math.abs(axis[2]);
  return !(min > radius || max < -radius);
}
