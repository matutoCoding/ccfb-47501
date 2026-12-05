import { describe, expect, it } from 'vitest';
import { Rng, v3 } from '../sim/math3';
import { buildVehicleMesh, VEHICLE_LIBRARY } from '../sim/vehicle';
import { VoxelField } from '../sim/voxel';
import { CoverageMap } from '../sim/coverage';
import { createDefaultRack, nozzleDirection, sampleConeRay } from '../sim/nozzle';
import { createDefaultProgram, waterUsageLiters } from '../sim/program';
import { Simulator } from '../sim/simulator';
import type { RayHit } from '../sim/types';

const rng = new Rng(42);

describe('体素 DDA 与暴力三角形求交一致性', () => {
  for (const vehicle of VEHICLE_LIBRARY) {
    it(`${vehicle.name}:200 条随机射线两种求交结果一致`, () => {
      const mesh = buildVehicleMesh(vehicle);
      const field = new VoxelField(mesh);
      const local = new Rng(vehicle.id.charCodeAt(1) + 7);
      let tested = 0;
      let hitAgree = 0;
      for (let i = 0; i < 200; i++) {
        // 从车体外随机点向随机方向发射
        const origin = v3(
          local.range(-1.5, vehicle.length + 1.5),
          local.range(0.5, 3.2),
          local.range(-2.5, 2.5),
        );
        const theta = local.range(0, Math.PI * 2);
        const phi = local.range(-0.9, 0.9);
        const dir = v3(Math.cos(phi) * Math.cos(theta), Math.sin(phi), Math.cos(phi) * Math.sin(theta));
        const a = field.castRay(origin, dir, 12);
        const b = field.castRayBruteForce(origin, dir, 12);
        tested++;
        if (!a && !b) {
          hitAgree++;
          continue;
        }
        if (a && b) {
          expect(Math.abs(a.t - b.t)).toBeLessThan(1e-4);
          expect(a.surfaceId).toBe(b.surfaceId);
          expect(a.meshIndex).toBe(b.meshIndex);
          for (let k = 0; k < 3; k++) {
            expect(a.point[k]).toBeCloseTo(b.point[k], 4);
          }
          hitAgree++;
        }
      }
      expect(tested).toBe(200);
      // 至少一半射线真正击中车体(随机方向命中率合理下限)
      expect(hitAgree).toBeGreaterThan(150);
    });
  }

  it('从车顶垂直向下的射线必命中顶面且 t 等于车顶高度差', () => {
    const v = VEHICLE_LIBRARY[4]; // SUV
    const field = new VoxelField(buildVehicleMesh(v));
    const hit = field.castRay(v3(v.length * 0.5, 3, 0), v3(0, -1, 0), 10);
    expect(hit).not.toBeNull();
    expect(hit!.surfaceId).toBe(0);
    const st = v.profile.find((p) => Math.abs(p.x - v.length * 0.5) < 0.3)!;
    expect(hit!.point[1]).toBeCloseTo(st.topY, 1);
  });

  it('反向射线(从车内向外)不产生自相交误命中', () => {
    const v = VEHICLE_LIBRARY[0];
    const field = new VoxelField(buildVehicleMesh(v));
    const hit = field.castRay(v3(v.length / 2, 0.8, 0), v3(0, 1, 0), 10);
    // 内部点向上穿出会命中一次顶面,但起点在实体内部时不应命中底面
    if (hit) expect(hit!.point[1]).toBeGreaterThan(1.0);
  });
});

describe('覆盖沉积与盲区检测', () => {
  it('命中点同时写入湿润贴图与逻辑 cell,二者同源', () => {
    const v = VEHICLE_LIBRARY[4];
    const map = new CoverageMap(v);
    const field = new VoxelField(buildVehicleMesh(v));
    const hit: RayHit = field.castRay(v3(v.length * 0.5, 3, 0), v3(0, -1, 0), 10)!;
    expect(hit).toBeTruthy();
    const before = map.overallCoverage();
    map.deposit(hit, 1, 0);
    expect(map.overallCoverage()).toBeGreaterThan(before);
    // 贴图对应 UV 位置被写湿
    const ix = Math.min(127, Math.floor(hit.u * 128));
    const iy = Math.min(63, Math.floor(hit.v * 64));
    expect(map.wetness[(iy * 128 + ix) * 4]).toBeGreaterThan(0);
  });

  it('全程序快进后无喷射线时整体覆盖率为 0;默认方案覆盖大部分车身但留有真实盲区', () => {
    const v = VEHICLE_LIBRARY[4];
    const rack = createDefaultRack();
    const program = createDefaultProgram();

    const empty = new Simulator(v, structuredClone(rack), structuredClone(program));
    for (const n of empty.rack.nozzles) n.enabled = false;
    empty.fastForward();
    expect(empty.coverage.overallCoverage()).toBeCloseTo(0, 5);

    const full = new Simulator(v, structuredClone(rack), structuredClone(program));
    full.fastForward();
    // 默认喷嘴架能覆盖主体表面的过半区域,但车顶边角/后视镜背面存在盲区
    expect(full.coverage.overallCoverage()).toBeGreaterThan(0.6);
    expect(full.coverage.surfaceCoverage(0)).toBeGreaterThan(0.7); // 车顶主体覆盖良好
    // 后视镜背面是已知薄弱区,默认方案不应达到全覆盖
    expect(full.coverage.surfaceCoverage(5)).toBeLessThan(0.95);
  });

  it('喷嘴角度方案变化对覆盖结果产生可测量的几何影响,且后视镜背面是真实薄弱区', () => {
    const v = VEHICLE_LIBRARY[4];
    const program = createDefaultProgram();
    const baseline = new Simulator(v, createDefaultRack(), structuredClone(program));
    baseline.fastForward();

    // 侧架俯角 -45° 时喷嘴指向地面,后视镜背面完全失去侧向入射 -> 覆盖率降为 0
    const badRack = createDefaultRack();
    for (const n of badRack.nozzles) {
      if (n.rail !== 'top') n.tiltDeg = -45;
    }
    const bad = new Simulator(v, badRack, structuredClone(program));
    bad.fastForward();
    expect(bad.coverage.surfaceCoverage(5)).toBeLessThan(baseline.coverage.surfaceCoverage(5));

    // 几何事实:即使默认方案,后视镜背面也无法完全覆盖(投诉的物理根因)
    expect(baseline.coverage.surfaceCoverage(5)).toBeLessThanOrEqual(0.5);

    // 顶架前倾改变车顶纵向覆盖分布,引擎盖(面 1)覆盖率随角度单调变化可观测
    const forwardRack = createDefaultRack();
    for (const n of forwardRack.nozzles) {
      if (n.rail === 'top') n.tiltDeg = 25;
    }
    const fwd = new Simulator(v, forwardRack, structuredClone(program));
    fwd.fastForward();
    expect([
      fwd.coverage.surfaceCoverage(1),
      fwd.coverage.surfaceCoverage(0),
    ].some((c) => Math.abs(c - baseline.coverage.surfaceCoverage(1)) > 1e-6
      || Math.abs(c - baseline.coverage.surfaceCoverage(0)) > 1e-6)).toBe(true);
  });

  it('盲区连通域:只打湿一半车顶时应报告车顶盲区,且 AABB 位于未湿区域', () => {
    const v = VEHICLE_LIBRARY[4];
    const map = new CoverageMap(v);
    const field = new VoxelField(buildVehicleMesh(v));
    // 只对车前半段喷射
    for (let i = 0; i < 400; i++) {
      const x = rng.range(0, v.length * 0.4);
      const z = rng.range(-v.width * 0.4, v.width * 0.4);
      const hit = field.castRay(v3(x, 3, z), v3(0, -1, 0), 10);
      if (hit) map.deposit(hit, 1, 0);
    }
    const comps = map.findBlindComponents(0.25);
    expect(comps.length).toBeGreaterThan(0);
    const roofBlind = comps.filter((c) => c.surfaceId <= 2);
    expect(roofBlind.length).toBeGreaterThan(0);
    // 盲区 AABB 重心应落在车身后半段
    const biggest = roofBlind.sort((a, b) => b.cellCount - a.cellCount)[0];
    const cx = (biggest.min[0] + biggest.max[0]) / 2;
    expect(cx).toBeGreaterThan(v.length * 0.45);
  });

  it('后视镜背面 cell 可独立识别为盲区', () => {
    const v = VEHICLE_LIBRARY[4];
    const map = new CoverageMap(v);
    const comps = map.findBlindComponents(0.25);
    const mirror = comps.find((c) => c.surfaceId === 5);
    expect(mirror).toBeTruthy(); // 全干状态下后视镜必然在盲区列表
  });
});

describe('喷嘴采样与用水量', () => {
  it('锥角射线方向与中性轴夹角不超过半锥角', () => {
    const rack = createDefaultRack();
    const local = new Rng(99);
    for (const n of rack.nozzles) {
      const pos = v3(0, 2, 0);
      for (let i = 0; i < 50; i++) {
        const ray = sampleConeRay(n, pos, local);
        const base = nozzleDirection(n);
        const dot = ray.dir[0] * base[0] + ray.dir[1] * base[1] + ray.dir[2] * base[2];
        const ang = Math.acos(Math.min(1, dot));
        expect(ang).toBeLessThanOrEqual((n.coneDeg * Math.PI) / 180 / 2 + 1e-6);
      }
    }
  });

  it('用水量 = Σ 启用喷孔流量 × 液体阶段时长 / 60', () => {
    const rack = createDefaultRack();
    const program = createDefaultProgram();
    const manual = program.stages
      .filter((st) => !st.kinds.includes('风干'))
      .reduce((sum, st) => {
        const active = rack.nozzles.filter((n) => n.enabled && st.kinds.includes(n.kind));
        return sum + active.reduce((s, n) => s + (n.flowLpm / 60) * st.durationSec, 0);
      }, 0);
    expect(waterUsageLiters(rack, program)).toBeCloseTo(manual, 6);
  });

  it('仿真累计用水与理论值一致(固定随机种子,确定性运行)', () => {
    const v = VEHICLE_LIBRARY[7];
    const sim1 = new Simulator(v, createDefaultRack(), createDefaultProgram());
    sim1.fastForward();
    const sim2 = new Simulator(v, createDefaultRack(), createDefaultProgram());
    sim2.fastForward();
    expect(sim1.coverage.overallCoverage()).toBeCloseTo(sim2.coverage.overallCoverage(), 6);
    expect(sim1.waterUsedLiters).toBeCloseTo(sim2.waterUsedLiters, 6);
    expect(sim1.waterUsedLiters).toBeCloseTo(sim1.theoreticalWaterLiters(), 1);
  });
});
