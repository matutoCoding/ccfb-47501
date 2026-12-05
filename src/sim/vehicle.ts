import type { MirrorSpec, ProfileStation, TriangleMesh, VehicleSpec } from './types';
import { SURFACE_NAMES } from './types';
import { normalize, v3 } from './math3';

/**
 * 由轮廓控制站生成车身三角网格。
 * 每个截面是带圆角的五边形:底面 -> 侧面 -> 肩圆角 -> 顶面。
 * 同一套网格既给 WebGL 渲染,也给体素化/求交使用。
 */

const RING_SEGMENTS = 20; // 每个截面环的顶点数(圆角细分)

interface RingPoint {
  pos: [number, number, number];
  normal: [number, number, number];
  surfaceId: number;
}

function buildRing(p: ProfileStation, x: number): RingPoint[] {
  const pts: RingPoint[] = [];
  const w = p.halfWidth;
  const top = p.topY;
  const bot = p.bottomY;
  const r = Math.min(p.shoulderR, w * 0.5, (top - bot) * 0.25);

  // 截面右半侧(z>=0)按:底中->底角->直壁->肩圆角->顶中 采样,再镜像
  const right: RingPoint[] = [];
  right.push({ pos: [x, bot, 0], normal: [0, -1, 0], surfaceId: 3 });
  right.push({ pos: [x, bot, w - r], normal: [0, -1, 1], surfaceId: 3 });
  // 底部小圆角
  const rb = Math.min(r * 0.5, w * 0.15);
  for (let i = 1; i <= 2; i++) {
    const a = -Math.PI / 2 + (i / 3) * (Math.PI / 2);
    right.push({
      pos: [x, bot + rb + rb * Math.sin(a), w - rb + rb * Math.cos(a)],
      normal: [0, Math.sin(a), Math.cos(a)],
      surfaceId: 3,
    });
  }
  // 直壁
  right.push({ pos: [x, top - r, w], normal: [0, 0, 1], surfaceId: 3 });
  // 肩圆角
  const arcSeg = Math.max(4, Math.round(RING_SEGMENTS / 3));
  for (let i = 1; i < arcSeg; i++) {
    const a = (i / arcSeg) * (Math.PI / 2);
    right.push({
      pos: [x, top - r + r * Math.sin(a), w - r + r * Math.cos(a)],
      normal: [0, Math.sin(a), Math.cos(a)],
      surfaceId: 0,
    });
  }
  right.push({ pos: [x, top, 0], normal: [0, 1, 0], surfaceId: 0 });

  // 镜像到左半侧(z<0)
  for (const q of right) pts.push(q);
  for (let i = right.length - 2; i >= 1; i--) {
    const q = right[i];
    pts.push({
      pos: [q.pos[0], q.pos[1], -q.pos[2]],
      normal: [q.normal[0], q.normal[1], -q.normal[2]],
      surfaceId: q.surfaceId,
    });
  }
  return pts;
}

/** 沿车长方向把各环归类逻辑面:引擎盖/车顶/尾门按高度斜率与位置 */
function classifyLongitudinal(prev: ProfileStation, cur: ProfileStation, length: number): number {
  const rel = cur.x / length;
  const slope = (cur.topY - prev.topY) / Math.max(1e-6, cur.x - prev.x);
  if (rel < 0.28 && slope > 0.15) return 1; // 引擎盖(前低后高的抬升段)
  if (rel > 0.82 && slope < -0.15) return 2; // 尾门下降段
  return 0; // 车顶
}

export function buildVehicleMesh(spec: VehicleSpec): TriangleMesh {
  const stations = spec.profile;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const surfaceId: number[] = [];

  const rings = stations.map((st) => buildRing(st, st.x));
  const ringN = rings[0].length;

  // 环上每点的环向 UV 分量 v∈[0,1)
  const ringV = rings[0].map((_, i) => i / ringN);

  rings.forEach((ring, si) => {
    const longId =
      si === 0
        ? 4
        : classifyLongitudinal(stations[si - 1], stations[si], spec.length);
    ring.forEach((q, qi) => {
      positions.push(q.pos[0], q.pos[1], q.pos[2]);
      normals.push(q.normal[0], q.normal[1], q.normal[2]);
      uvs.push(stations[si].x / spec.length, ringV[qi]);
      // 环向侧面位置(直壁段)保留侧面 id,顶面纵向覆盖为引擎盖/尾门
      const isSideBand = q.surfaceId === 3;
      surfaceId.push(isSideBand ? 3 : longId);
    });
  });

  for (let si = 0; si < rings.length - 1; si++) {
    for (let qi = 0; qi < ringN; qi++) {
      const a = si * ringN + qi;
      const b = si * ringN + ((qi + 1) % ringN);
      const c = (si + 1) * ringN + qi;
      const d = (si + 1) * ringN + ((qi + 1) % ringN);
      indices.push(a, c, b, b, c, d);
    }
  }

  // 前后端面封口
  const cap = (si: number, front: boolean) => {
    const base = si * ringN;
    const center = positions.length / 3;
    const st = stations[si];
    positions.push(st.x, (st.topY + st.bottomY) / 2, 0);
    normals.push(front ? -1 : 1, 0, 0);
    uvs.push(st.x / spec.length, 0.5);
    surfaceId.push(4);
    for (let qi = 0; qi < ringN; qi++) {
      const a = base + qi;
      const b = base + ((qi + 1) % ringN);
      if (front) indices.push(center, b, a);
      else indices.push(center, a, b);
    }
  };
  cap(0, true);
  cap(rings.length - 1, false);

  // 后视镜:非索引式立方体,每面独立顶点以便赋专用 UV 带与面法线(6 面 12 三角)
  let mirrorOrdinal = 0;
  for (const m of spec.mirrors) {
    appendBox(
      positions,
      normals,
      uvs,
      indices,
      surfaceId,
      m.center,
      m.half,
      m.normal,
      spec.length,
      mirrorOrdinal++,
    );
  }

  const mesh: TriangleMesh = {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    surfaceId: new Uint8Array(surfaceId),
    vertexCount: positions.length / 3,
  };
  // 重新按面法线平滑(参数化方向已给出,这里归一化保险)
  normalizeNormals(mesh);
  return mesh;
}

function appendBox(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  surfaceId: number[],
  center: [number, number, number],
  half: [number, number, number],
  faceNormal: [number, number, number],
  length: number,
  mirrorOrdinal: number,
): void {
  const n = normalize(faceNormal);
  // 构造朝向:局部 z 轴对齐镜面法线
  const helper: [number, number, number] = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const ax = normalize([
    helper[1] * n[2] - helper[2] * n[1],
    helper[2] * n[0] - helper[0] * n[2],
    helper[0] * n[1] - helper[1] * n[0],
  ]);
  const ay = [
    n[1] * ax[2] - n[2] * ax[1],
    n[2] * ax[0] - n[0] * ax[2],
    n[0] * ax[1] - n[1] * ax[0],
  ] as [number, number, number];

  // 后视镜专用 UV 带:每只镜占一段 u,正面/背面各半段,环带 v∈[0.97,1)
  const uStart = 0.02 + mirrorOrdinal * 0.1;
  const uFront: [number, number] = [uStart, uStart + 0.035];
  const uBack: [number, number] = [uStart + 0.04, uStart + 0.075];
  const vLo = 0.972;
  const vHi = 0.996;

  const pushVertex = (
    corner: [number, number, number],
    fn: [number, number, number],
    uv: [number, number],
  ) => {
    positions.push(
      center[0] + ax[0] * corner[0] * half[0] + ay[0] * corner[1] * half[1] + n[0] * corner[2] * half[2],
      center[1] + ax[1] * corner[0] * half[0] + ay[1] * corner[1] * half[1] + n[1] * corner[2] * half[2],
      center[2] + ax[2] * corner[0] * half[0] + ay[2] * corner[1] * half[1] + n[2] * corner[2] * half[2],
    );
    normals.push(fn[0], fn[1], fn[2]);
    uvs.push(uv[0], uv[1]);
    surfaceId.push(5);
  };

  // 每个面:角点(沿 ax/ay 的 -1/+1)、法线、UV 区间
  const faceDefs: {
    axis: 0 | 1 | 2;
    sign: number;
    basis: [number, number, number][];
    uRange: [number, number];
  }[] = [
    { axis: 2, sign: 1, basis: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], uRange: uFront },
    { axis: 2, sign: -1, basis: [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]], uRange: uBack },
    { axis: 1, sign: -1, basis: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], uRange: uBack },
    { axis: 1, sign: 1, basis: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]], uRange: uBack },
    { axis: 0, sign: -1, basis: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], uRange: uBack },
    { axis: 0, sign: 1, basis: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]], uRange: uBack },
  ];

  for (const face of faceDefs) {
    const fn: [number, number, number] =
      face.axis === 0
        ? [face.sign * ax[0], face.sign * ax[1], face.sign * ax[2]]
        : face.axis === 1
          ? [face.sign * ay[0], face.sign * ay[1], face.sign * ay[2]]
          : [face.sign * n[0], face.sign * n[1], face.sign * n[2]];
    const [u0, u1] = face.uRange;
    const uvCorners: [number, number][] = [
      [u0, vLo],
      [u1, vLo],
      [u1, vHi],
      [u0, vHi],
    ];
    const base = positions.length / 3;
    face.basis.forEach((corner, i) => pushVertex(corner, fn, uvCorners[i]));
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  void length;
}

function normalizeNormals(mesh: TriangleMesh): void {
  for (let i = 0; i < mesh.vertexCount; i++) {
    const x = mesh.normals[i * 3];
    const y = mesh.normals[i * 3 + 1];
    const z = mesh.normals[i * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    mesh.normals[i * 3] = x / l;
    mesh.normals[i * 3 + 1] = y / l;
    mesh.normals[i * 3 + 2] = z / l;
  }
}

// ---------- 十款测试车型 ----------

function makeProfile(
  length: number,
  width: number,
  height: number,
  style: 'sedan' | 'suv' | 'mpv',
): ProfileStation[] {
  const hw = width / 2;
  const ground = 0.22;
  // 归一化纵向控制位置
  const xs = [0, 0.06, 0.18, 0.3, 0.5, 0.7, 0.85, 0.95, 1];
  let tops: number[];
  if (style === 'sedan') {
    // 三厢:低机盖 -> 高顶 -> 短尾箱
    tops = [0.62, 0.72, 0.82, 1.0, 1.0, 0.98, 0.86, 0.78, 0.74];
  } else if (style === 'suv') {
    // 高方正,机盖短,平顶长尾
    tops = [0.7, 0.82, 0.92, 0.99, 1.0, 1.0, 0.98, 0.92, 0.86];
  } else {
    // MPV:楔形车头,高顶一直延伸到尾部
    tops = [0.66, 0.8, 0.93, 1.0, 1.0, 1.0, 0.99, 0.95, 0.92];
  }
  return xs.map((rel, i) => ({
    x: rel * length,
    halfWidth: hw * (i === 0 || i === xs.length - 1 ? 0.86 : 1),
    topY: ground + tops[i] * (height - ground),
    bottomY: ground,
    shoulderR: style === 'suv' ? 0.1 : style === 'mpv' ? 0.09 : 0.14,
  }));
}

function makeMirrors(length: number, width: number, height: number): MirrorSpec[] {
  const x = length * 0.22;
  const y = height * 0.62;
  const z = width / 2 + 0.12;
  return [
    { center: v3(x, y, z), half: v3(0.11, 0.08, 0.035), normal: v3(0, 0.1, 1) },
    { center: v3(x, y, -z), half: v3(0.11, 0.08, 0.035), normal: v3(0, 0.1, -1) },
  ];
}

function vehicle(
  id: string,
  name: string,
  bodyClass: VehicleSpec['bodyClass'],
  length: number,
  width: number,
  height: number,
  wheelbase: number,
  color: [number, number, number],
): VehicleSpec {
  const style = bodyClass === '轿车' ? 'sedan' : bodyClass === 'SUV' ? 'suv' : 'mpv';
  return {
    id,
    name,
    bodyClass,
    length,
    width,
    height,
    wheelbase,
    color,
    profile: makeProfile(length, width, height, style),
    mirrors: makeMirrors(length, width, height),
  };
}

export const VEHICLE_LIBRARY: VehicleSpec[] = [
  vehicle('v01', '朗逸型紧凑轿车', '轿车', 4.67, 1.81, 1.47, 2.69, [0.78, 0.16, 0.16]),
  vehicle('v02', '凯美瑞型中型轿车', '轿车', 4.9, 1.84, 1.45, 2.83, [0.18, 0.32, 0.62]),
  vehicle('v03', '3系型运动轿车', '轿车', 4.72, 1.83, 1.44, 2.85, [0.12, 0.14, 0.18]),
  vehicle('v04', 'Model 3型电动轿车', '轿车', 4.69, 1.85, 1.44, 2.88, [0.82, 0.82, 0.85]),
  vehicle('v05', 'CR-V型紧凑SUV', 'SUV', 4.7, 1.86, 1.68, 2.7, [0.2, 0.5, 0.32]),
  vehicle('v06', '汉兰达型中大型SUV', 'SUV', 4.96, 1.93, 1.75, 2.85, [0.85, 0.85, 0.82]),
  vehicle('v07', 'Model Y型轿跑SUV', 'SUV', 4.75, 1.92, 1.62, 2.89, [0.92, 0.92, 0.94]),
  vehicle('v08', '坦克型硬派SUV', 'SUV', 5.08, 2.01, 1.9, 3.0, [0.25, 0.25, 0.22]),
  vehicle('v09', 'GL8型商务MPV', 'MPV', 5.22, 1.88, 1.8, 3.09, [0.35, 0.1, 0.12]),
  vehicle('v10', '赛那型家用MPV', 'MPV', 5.16, 1.99, 1.77, 3.06, [0.55, 0.58, 0.62]),
];

export function surfaceName(id: number): string {
  return SURFACE_NAMES[id] ?? `面${id}`;
}
