import type { Vec3 } from './math3';
export type { Vec3 } from './math3';

/** 车身轮廓控制站点(车辆局部坐标,x 为车长方向、y 向上、z 车宽方向) */
export interface ProfileStation {
  /** 距车头的纵向位置,米,0=最前端 */
  x: number;
  /** 该截面半宽,米 */
  halfWidth: number;
  /** 该截面顶部高度(离地),米 */
  topY: number;
  /** 该截面侧肩圆角半径,米 */
  shoulderR: number;
  /** 该截面底部离地高度,米 */
  bottomY: number;
}

/** 后视镜(独立小片,背面是常见盲区) */
export interface MirrorSpec {
  /** 镜子中心点(车辆局部坐标) */
  center: Vec3;
  /** 尺寸:沿 x、y、z 的半长 */
  half: Vec3;
  /** 镜面朝向(单位向量,背面 = -normal 方向) */
  normal: Vec3;
}

export interface VehicleSpec {
  id: string;
  name: string;
  /** 轿车 / SUV / MPV */
  bodyClass: '轿车' | 'SUV' | 'MPV';
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  color: [number, number, number];
  profile: ProfileStation[];
  mirrors: MirrorSpec[];
}

/** 三角形网格(参数化曲面,带每顶点 UV 与所属面 id) */
export interface TriangleMesh {
  positions: Float32Array;
  uvs: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** 每个三角面归属的逻辑面:roof/hood/side/mirror... */
  surfaceId: Uint8Array;
  /** 顶点数 */
  vertexCount: number;
}

export type SurfaceId =
  | 0 // 车顶
  | 1 // 引擎盖
  | 2 // 尾门
  | 3 // 侧面
  | 4 // 前/后端面
  | 5; // 后视镜

export const SURFACE_NAMES = ['车顶', '引擎盖', '尾门', '侧面', '端立面', '后视镜'] as const;

export type NozzleKind = '高压水' | '泡沫' | '预洗水' | '风干';

export interface NozzleSpec {
  id: string;
  /** 安装位置:顶架 / 左侧 / 右侧 */
  rail: 'top' | 'left' | 'right';
  /** 沿车长方向相对龙门中心的偏移,米 */
  xOffset: number;
  /** 沿架体的位置:顶架为 z 坐标,侧架为高度 y */
  railPos: number;
  /** 俯仰角,度:0 指向车体,正值向车头方向偏 */
  tiltDeg: number;
  /** 偏摆角,度:正值向 +z(车辆左侧)偏 */
  skewDeg: number;
  /** 喷孔流量,升/分钟 */
  flowLpm: number;
  /** 喷雾锥角(全角),度 */
  coneDeg: number;
  kind: NozzleKind;
  enabled: boolean;
}

export interface GantryRack {
  id: string;
  name: string;
  /** 顶架高度,米 */
  topY: number;
  /** 侧架横向距离(半宽),米 */
  sideZ: number;
  /** 侧架最高点,米 */
  sideTopY: number;
  nozzles: NozzleSpec[];
}

export interface WashStage {
  id: string;
  name: string;
  /** 持续时长,秒 */
  durationSec: number;
  /** 启用的喷嘴类型 */
  kinds: NozzleKind[];
  /** 喷射压力,bar(决定水柱初速) */
  pressureBar: number;
}

export interface WashProgram {
  id: string;
  name: string;
  /** 输送带速度,米/秒 */
  beltSpeed: number;
  stages: WashStage[];
}

export interface StoreConfig {
  storeName: string;
  address: string;
  gantryCount: number;
  waterPricePerTon: number;
  beltSpeedDefault: number;
  note: string;
}

/** 光线求交结果 */
export interface RayHit {
  /** 命中点(世界/车辆局部坐标,取决于传入网格所在坐标系) */
  point: Vec3;
  normal: Vec3;
  t: number;
  surfaceId: number;
  /** 命中的逻辑面网格序号 */
  meshIndex: number;
  /** 面内 UV */
  u: number;
  v: number;
}
