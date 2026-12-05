import { describe, expect, it } from 'vitest';
import { VEHICLE_LIBRARY } from '../sim/vehicle';
import { Simulator } from '../sim/simulator';
import { createDefaultRack } from '../sim/nozzle';
import { createDefaultProgram } from '../sim/program';
import { Renderer } from '../gl/renderer';

describe('实时性能预算(目标通过过程 ≥45 FPS,即单帧 ≤22.2ms)', () => {
  it('单个 1/60s 动画步(含 2 物理子步+粒子+覆盖积分)在 SUV 上中位耗时 < 12ms', () => {
    const suv = VEHICLE_LIBRARY.find((v) => v.bodyClass === 'SUV')!;
    const sim = new Simulator(suv, createDefaultRack(), createDefaultProgram());
    // 预热(触发 JIT 与体素构建)
    for (let i = 0; i < 30; i++) sim.step(1 / 60);
    const samples: number[] = [];
    for (let i = 0; i < 120; i++) {
      const t0 = performance.now();
      sim.step(1 / 60);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    const p95 = samples[Math.floor(samples.length * 0.95)];
    // 留出渲染线程余量:仿真本体目标 < 12ms 中位、<18ms P95
    expect(median).toBeLessThan(12);
    expect(p95).toBeLessThan(18);
  });

  it('体素场构建在全部 10 款车型上均 < 250ms(含冷启动 JIT;热路径有网格缓存)', () => {
    for (const v of VEHICLE_LIBRARY) {
      const t0 = performance.now();
      const sim = new Simulator(v, createDefaultRack(), createDefaultProgram());
      const ms = performance.now() - t0;
      expect(sim.field.triangleCount).toBeGreaterThan(300);
      expect(ms).toBeLessThan(250);
    }
  });

  it('粒子池有上限,长时间运行内存稳定', () => {
    const v = VEHICLE_LIBRARY[4];
    const sim = new Simulator(v, createDefaultRack(), createDefaultProgram());
    for (let i = 0; i < 600; i++) sim.step(1 / 60);
    expect(sim.particles.length).toBeLessThanOrEqual(2600);
  });

  it('同车型二次构建走网格缓存,热构建 < 20ms', () => {
    const v = VEHICLE_LIBRARY[5];
    new Simulator(v, createDefaultRack(), createDefaultProgram()); // 冷构建并缓存
    const t0 = performance.now();
    const hot = new Simulator(v, createDefaultRack(), createDefaultProgram());
    expect(performance.now() - t0).toBeLessThan(20);
    expect(hot.field.triangleCount).toBeGreaterThan(300);
  });
});

describe('渲染器在无 WebGL 环境下的降级行为', () => {
  it('createGl 抛出明确错误而非崩溃(无 WebGL2 的 headless 环境)', () => {
    const canvas = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(() => new Renderer(canvas)).toThrow(/WebGL2/);
  });
});
