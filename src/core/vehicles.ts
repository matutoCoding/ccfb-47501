/**
 * 十款内置测试车型（参数化轮廓，无需外部模型文件）。
 * 轮廓站覆盖：前保 → 机盖 → 前挡 → 车顶 → 后挡 → 尾门 → 后保。
 */
import type { ProfileStation, VehicleClass, VehicleModel } from '../types';
import { uid } from './math.ts';

interface ShapeParams {
  L: number;
  W: number;
  H: number;
  gc: number;
  /** 机盖末端（前挡根部）占车长比例 */
  hoodEnd: number;
  /** 车顶前端占比 */
  roofStart: number;
  /** 车顶后端占比 */
  roofEnd: number;
  /** 腰线（机盖/尾门）高度 */
  beltY: number;
  /** 前脸高度 */
  faceY: number;
  /** 车身后部高度 */
  rearY: number;
  /** 首尾收窄比例 */
  taper: number;
}

function makeStations(p: ShapeParams): ProfileStation[] {
  const hw = p.W / 2;
  const mk = (x: number, topY: number, halfWidth: number): ProfileStation => ({ x, topY, halfWidth });
  return [
    mk(0, p.faceY - 0.08, hw * p.taper),
    mk(p.L * 0.06, p.faceY, hw * (p.taper + 0.04)),
    mk(p.L * p.hoodEnd, p.beltY, hw * 0.98),
    mk(p.L * p.roofStart, p.H, hw),
    mk(p.L * p.roofEnd, p.H, hw),
    mk(p.L * Math.min(0.93, p.roofEnd + 0.12), p.rearY, hw * 0.97),
    mk(p.L * 0.97, p.rearY - 0.06, hw * (p.taper + 0.04)),
    mk(p.L, p.rearY - 0.12, hw * p.taper),
  ];
}

function vehicle(
  name: string,
  vehicleClass: VehicleClass,
  p: ShapeParams,
  note: string,
): VehicleModel {
  return {
    id: uid('veh'),
    name,
    vehicleClass,
    length: p.L,
    width: p.W,
    height: p.H,
    groundClearance: p.gc,
    stations: makeStations(p),
    note,
    builtin: true,
  };
}

export function buildBuiltinVehicles(): VehicleModel[] {
  return [
    // ---------- 轿车 ×3 ----------
    vehicle('紧凑型轿车（朗逸级）', 'sedan', {
      L: 4.67, W: 1.81, H: 1.47, gc: 0.14,
      hoodEnd: 0.26, roofStart: 0.36, roofEnd: 0.68,
      beltY: 1.02, faceY: 0.86, rearY: 1.06, taper: 0.86,
    }, '车顶低、弧线大，常规顶喷覆盖较好；注意门把手与后牌照灯凹槽。'),
    vehicle('中型轿车（凯美瑞级）', 'sedan', {
      L: 4.9, W: 1.84, H: 1.45, gc: 0.145,
      hoodEnd: 0.28, roofStart: 0.37, roofEnd: 0.66,
      beltY: 1.0, faceY: 0.84, rearY: 1.04, taper: 0.85,
    }, '溜背造型，后挡风玻璃倾角大，顶喷入射角偏斜。'),
    vehicle('豪华长轴轿车（5系长轴级）', 'sedan', {
      L: 5.1, W: 1.87, H: 1.5, gc: 0.138,
      hoodEnd: 0.3, roofStart: 0.39, roofEnd: 0.7,
      beltY: 1.04, faceY: 0.86, rearY: 1.08, taper: 0.86,
    }, '车长超 5.1m，尾门区域在部分短隧道内停留时间不足。'),

    // ---------- SUV ×5（投诉主力） ----------
    vehicle('小型 SUV（缤智级）', 'suv', {
      L: 4.34, W: 1.79, H: 1.61, gc: 0.19,
      hoodEnd: 0.24, roofStart: 0.34, roofEnd: 0.82,
      beltY: 1.08, faceY: 0.92, rearY: 1.1, taper: 0.87,
    }, '车顶平直且高，后视镜位置偏高，镜面背面易成盲区。'),
    vehicle('紧凑型 SUV（CR-V 级）', 'suv', {
      L: 4.62, W: 1.86, H: 1.68, gc: 0.2,
      hoodEnd: 0.25, roofStart: 0.35, roofEnd: 0.83,
      beltY: 1.12, faceY: 0.95, rearY: 1.14, taper: 0.87,
    }, '典型返洗车型：车顶后部与尾门棱线积泡沫。'),
    vehicle('中型 SUV（汉兰达级）', 'suv', {
      L: 4.96, W: 1.93, H: 1.75, gc: 0.205,
      hoodEnd: 0.24, roofStart: 0.34, roofEnd: 0.84,
      beltY: 1.16, faceY: 0.98, rearY: 1.18, taper: 0.88,
    }, '车高 1.75m 接近龙门架下限，顶喷射流射程被压缩。'),
    vehicle('中大型 7 座 SUV（途昂级）', 'suv', {
      L: 5.05, W: 1.99, H: 1.78, gc: 0.22,
      hoodEnd: 0.23, roofStart: 0.33, roofEnd: 0.85,
      beltY: 1.18, faceY: 1.0, rearY: 1.2, taper: 0.88,
    }, '宽近 2m，侧喷与车身距离拉大，侧面中下部覆盖变薄。'),
    vehicle('轿跑 SUV（X6 级）', 'suv', {
      L: 4.94, W: 2.0, H: 1.7, gc: 0.2,
      hoodEnd: 0.27, roofStart: 0.36, roofEnd: 0.72,
      beltY: 1.14, faceY: 0.96, rearY: 1.16, taper: 0.86,
    }, '大倾角后挡风 + 尾翼，尾翼下方形成喷淋阴影区。'),

    // ---------- MPV ×2 ----------
    vehicle('紧凑型 MPV（奥德赛级）', 'mpv', {
      L: 4.85, W: 1.82, H: 1.71, gc: 0.155,
      hoodEnd: 0.19, roofStart: 0.29, roofEnd: 0.88,
      beltY: 1.13, faceY: 0.95, rearY: 1.15, taper: 0.88,
    }, '短车头、长平顶，车顶面积大，对顶喷密度要求高。'),
    vehicle('商务旗舰 MPV（GL8 世纪级）', 'mpv', {
      L: 5.23, W: 1.98, H: 1.8, gc: 0.15,
      hoodEnd: 0.18, roofStart: 0.28, roofEnd: 0.89,
      beltY: 1.18, faceY: 0.98, rearY: 1.2, taper: 0.89,
    }, '车高 1.8m、车顶超长，后视镜宽大且背面近乎竖直。'),
  ];
}
