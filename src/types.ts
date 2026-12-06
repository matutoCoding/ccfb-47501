/**
 * 全局领域模型类型定义。
 * 坐标系约定（米）：X = 车长方向（车辆沿 +X 通过隧道），Y = 竖直向上，Z = 车宽方向。
 */

export type Vec3 = [number, number, number];

export type VehicleClass = 'sedan' | 'suv' | 'mpv';

/** 车身分段轮廓控制点：沿车长方向若干站，每站给出车顶高度、车身底沿与半宽 */
export interface ProfileStation {
  /** 纵向位置（相对车头，米） */
  x: number;
  /** 车顶/机盖/尾门高度（米） */
  topY: number;
  /** 该站车身半宽（米） */
  halfWidth: number;
}

/** 测试车型：由参数化轮廓生成网格，不依赖外部模型文件 */
export interface VehicleModel {
  id: string;
  name: string;
  vehicleClass: VehicleClass;
  /** 车长（米） */
  length: number;
  /** 车宽（米） */
  width: number;
  /** 车高（米） */
  height: number;
  /** 离地间隙（米） */
  groundClearance: number;
  /** 轮廓站（至少含车头、机盖、前挡、车顶、后挡、车尾） */
  stations: ProfileStation[];
  /** 备注 */
  note: string;
  builtin?: boolean;
}

export type NozzleKind = 'highPressure' | 'foam' | 'prewash' | 'dryer';

/** 喷嘴架上的单个喷嘴 */
export interface Nozzle {
  id: string;
  label: string;
  kind: NozzleKind;
  /** 安装位置（相对喷嘴架原点，米） */
  position: Vec3;
  /**
   * 喷射朝向（球坐标，相对垂直向下 -Y）：
   * pitchDeg: 偏离垂直向下的倾角，0 = 垂直向下，90 = 水平；
   * yawDeg: 倾角的水平方位角（绕 Y），0 = 朝 +X（车辆行进方向），90 = 朝 +Z（车身右侧）。
   * 方向 dir = (sin(pitch)cos(yaw), -cos(pitch), sin(pitch)sin(yaw))。
   */
  yawDeg: number;
  pitchDeg: number;
  /** 额定流量（升/分钟） */
  flowLpm: number;
  /** 喷束锥角（度，全角） */
  coneDeg: number;
  /** 有效射程（米） */
  reach: number;
  enabled: boolean;
}

/** 喷嘴架：隧道内固定钢架，喷嘴相对其布置 */
export interface NozzleRig {
  id: string;
  name: string;
  /** 架体跨宽（米） */
  span: number;
  /** 架体顶梁高度（米） */
  gantryHeight: number;
  nozzles: Nozzle[];
  builtin?: boolean;
  updatedAt: number;
}

export type WashStageType = 'prewash' | 'foam' | 'highPressure' | 'dryer';

/** 洗车程序分段 */
export interface WashStage {
  id: string;
  type: WashStageType;
  name: string;
  /** 该段持续时间（秒，车辆匀速通过下等价于长度/速度） */
  durationSec: number;
  /** 该段启用的喷嘴类别 */
  nozzleKinds: NozzleKind[];
  /** 工作压力（bar），影响射流束型与冲击力 */
  pressureBar: number;
  /** 泡沫浓度（%，仅泡沫段有效） */
  foamConcentration: number;
  color: string;
}

export interface WashProgram {
  id: string;
  name: string;
  /** 车辆输送链速度（米/秒），常见 0.12~0.28 */
  conveyorSpeed: number;
  stages: WashStage[];
  builtin?: boolean;
  updatedAt: number;
}

/** 仿真运行参数 */
export interface SimConfig {
  vehicleId: string;
  rigId: string;
  programId: string;
  /** 粒子数量上限 */
  particleCount: number;
  /** 湿润贴图分辨率（平方） */
  wetnessResolution: number;
  /** 是否显示覆盖盲区框 */
  showBlindSpots: boolean;
}

/** 单个覆盖盲区（轴对齐包围盒，车身体坐标，米） */
export interface BlindBox {
  id: number;
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
  /** 区域内平均覆盖率 0~1 */
  avgCoverage: number;
  /** 所在车身部位描述 */
  part: string;
}

/** 一次仿真的覆盖统计 */
export interface CoverageResult {
  /** 全车按面积加权覆盖率 0~1 */
  overallCoverage: number;
  /** 分部位覆盖率 */
  byPart: Record<string, number>;
  /** 湿润（达到清洁阈值）面积占比 */
  wetAreaRatio: number;
  /** 总用水量（升） */
  totalWaterLiters: number;
  /** 分阶段用水量（升） */
  waterByStage: Record<string, number>;
  blindBoxes: BlindBox[];
  /** 仿真总时长（秒） */
  durationSec: number;
}

/** 门店配置（导出包） */
export interface StoreConfig {
  schemaVersion: number;
  exportedAt: string;
  store: {
    name: string;
    chainBrand: string;
    tunnelLength: number;
    conveyorSpeedDefault: number;
    waterPricePerTon: number;
  };
  vehicles: VehicleModel[];
  rigs: NozzleRig[];
  programs: WashProgram[];
}

/** IndexedDB 存储条目包装 */
export interface DbEnvelope<T> {
  key: string;
  value: T;
  updatedAt: number;
}
