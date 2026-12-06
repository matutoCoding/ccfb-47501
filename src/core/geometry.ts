/**
 * 喷嘴几何核心 —— 全平台唯一的射流/命中真值来源。
 * GPU 粒子仿真与 CPU 覆盖检查共用本模块，保证“看到的喷淋”和“框出的盲区”几何一致。
 *
 * 坐标系：X 车长方向，Y 竖直向上，Z 车宽方向；喷嘴默认垂直向下（-Y）。
 */
import type { Nozzle, Vec3 } from '../types';
import { deg2rad, v3 } from './math.ts';

export { v3 };

/** 三角形（索引网格的原始表示） */
export interface Triangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  /** 所属车身部位 id，用于分部位覆盖率 */
  partId: number;
}

/** 射线与三角形求交（Möller–Trumbore），返回最近正距离，未命中返回 null */
export function rayTriangle(
  origin: Vec3,
  dir: Vec3,
  tri: Triangle,
  maxDist: number,
): number | null {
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

export interface RayHit {
  dist: number;
  point: Vec3;
  normal: Vec3;
  partId: number;
  triIndex: number;
}

/** 射线对整个三角网格求最近命中 */
export function raycastMesh(
  origin: Vec3,
  dir: Vec3,
  tris: Triangle[],
  maxDist: number,
): RayHit | null {
  let best: RayHit | null = null;
  for (let i = 0; i < tris.length; i++) {
    const tri = tris[i]!;
    const t = rayTriangle(origin, dir, tri, maxDist);
    if (t !== null && (best === null || t < best.dist)) {
      const n = v3.norm(v3.cross(v3.sub(tri.b, tri.a), v3.sub(tri.c, tri.a)));
      best = {
        dist: t,
        point: v3.add(origin, v3.scale(dir, t)),
        normal: n,
        partId: tri.partId,
        triIndex: i,
      };
    }
  }
  return best;
}

/** 喷嘴角度（度）→ 单位方向向量 */
export function nozzleDirection(yawDeg: number, pitchDeg: number): Vec3 {
  const yaw = deg2rad(yawDeg);
  const pitch = deg2rad(pitchDeg);
  const sp = Math.sin(pitch);
  return v3.norm([
    sp * Math.cos(yaw),
    -Math.cos(pitch),
    sp * Math.sin(yaw),
  ]);
}

export function nozzleDir(n: Nozzle): Vec3 {
  return nozzleDirection(n.yawDeg, n.pitchDeg);
}

/**
 * 在喷束锥内按确定性随机数采样一条射线方向。
 * 锥角为全角；采样在立体角上均匀（cos 均匀分布）。
 */
export function sampleConeDirection(axis: Vec3, coneDeg: number, r01: number, r01b: number): Vec3 {
  const halfAngle = deg2rad(coneDeg) * 0.5;
  // 立体角均匀采样：cos θ 在 [cos half, 1] 均匀
  const cosHalf = Math.cos(halfAngle);
  const cosTheta = 1 - r01 * (1 - cosHalf);
  const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
  const phi = 2 * Math.PI * r01b;

  // 以 axis 为 z 轴建立局部正交基 {t, b, axis}，满足 cross(t, b) = axis
  const ref: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t = v3.norm(v3.cross(ref, axis));
  const b = v3.cross(axis, t);
  const localX = sinTheta * Math.cos(phi);
  const localY = sinTheta * Math.sin(phi);
  const localZ = cosTheta;
  return v3.norm([
    t[0] * localX + b[0] * localY + axis[0] * localZ,
    t[1] * localX + b[1] * localY + axis[1] * localZ,
    t[2] * localX + b[2] * localY + axis[2] * localZ,
  ]);
}

/** 点是否落在以 origin 为顶点、axis 为轴、半锥角内、距离不超过 reach 的喷束中 */
export function pointInSprayCone(
  origin: Vec3,
  axis: Vec3,
  coneDeg: number,
  reach: number,
  p: Vec3,
): boolean {
  const to = v3.sub(p, origin);
  const d = v3.len(to);
  if (d < 1e-6 || d > reach) return false;
  const cosAngle = v3.dot(v3.scale(to, 1 / d), axis);
  return cosAngle >= Math.cos(deg2rad(coneDeg) * 0.5);
}

/** 确定性伪随机数生成器（mulberry32），保证同一方案的覆盖结果可复算、可对比 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 字符串 → 32 位种子哈希 */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 轴对齐包围盒 */
export interface AABB {
  min: Vec3;
  max: Vec3;
}

export function aabbFromPoints(points: Vec3[]): AABB {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      const pk = p[k]!;
      if (pk < min[k]!) min[k] = pk;
      if (pk > max[k]!) max[k] = pk;
    }
  }
  return { min, max };
}

export function aabbCenter(b: AABB): Vec3 {
  return v3.scale(v3.add(b.min, b.max), 0.5);
}

export function aabbSize(b: AABB): Vec3 {
  return v3.sub(b.max, b.min);
}
