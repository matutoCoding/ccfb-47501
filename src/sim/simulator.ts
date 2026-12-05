import type { GantryRack, RayHit, VehicleSpec, WashProgram } from './types';
import {
  add,
  clamp,
  Rng,
  scale,
  sub,
  v3,
  type Vec3,
} from './math3';
import { VoxelField } from './voxel';
import { CoverageMap, type BlindComponent } from './coverage';
import {
  activeNozzles,
  programTotalDuration,
  stageAt,
  waterUsageLiters,
} from './program';
import { jetSpeed, nozzleWorldPosition, sampleConeRay } from './nozzle';

export type ParticleKind = '水' | '泡沫' | '预洗';

export interface Particle {
  pos: Vec3;
  vel: Vec3;
  age: number;
  life: number;
  kind: ParticleKind;
  alive: boolean;
}

const PARTICLE_CAP = 2600;
const GRAVITY = 9.81;
const SUBSTEPS = 2; // 每个渲染帧的物理子步
const RAYS_PER_NOZZLE_SUBSTEP = 5; // 覆盖积分射线数(与粒子共用同一求交器)
const SPAWN_RATE = 26; // 每喷嘴每秒视觉粒子数

/**
 * 隧道喷淋仿真器。
 *
 * 坐标约定:碰撞与覆盖全部在车辆局部坐标进行(车辆静止、龙门相对移动),
 * 渲染时再用车辆模型矩阵变换回世界坐标。粒子也是局部坐标,
 * 因此同一粒子的 DDA 碰撞结果与覆盖积分射线严格同构。
 */
export class Simulator {
  readonly field: VoxelField;
  readonly coverage: CoverageMap;
  readonly particles: Particle[] = [];
  readonly vehicle: VehicleSpec;
  rack: GantryRack;
  program: WashProgram;

  elapsed = 0;
  /** 车辆在世界坐标沿 +x 的位移 */
  vehicleX = 0;
  stageIndex = -1;
  waterUsedLiters = 0;
  /** 累计发射的覆盖积分射线数(性能/诊断用) */
  raysCast = 0;

  private rng = new Rng(20261206);
  private spawnAcc = new Map<string, number>();
  private duration: number;

  constructor(vehicle: VehicleSpec, rack: GantryRack, program: WashProgram) {
    this.vehicle = vehicle;
    this.rack = rack;
    this.program = program;
    this.field = buildCachedField(vehicle);
    this.coverage = new CoverageMap(vehicle);
    this.duration = programTotalDuration(program);
  }

  get totalDuration(): number {
    return this.duration;
  }

  get progress(): number {
    return clamp(this.elapsed / this.duration, 0, 1);
  }

  get finished(): boolean {
    return this.elapsed >= this.duration;
  }

  reset(): void {
    this.elapsed = 0;
    this.vehicleX = 0;
    this.stageIndex = -1;
    this.waterUsedLiters = 0;
    this.raysCast = 0;
    this.particles.length = 0;
    this.spawnAcc.clear();
    this.coverage.reset();
    this.rng = new Rng(20261206);
  }

  /** 世界坐标 -> 当前车辆局部坐标 */
  worldToLocal(p: Vec3): Vec3 {
    return sub(p, v3(this.vehicleX, 0, 0));
  }
  /** 车辆局部坐标 -> 世界坐标 */
  localToWorld(p: Vec3): Vec3 {
    return add(p, v3(this.vehicleX, 0, 0));
  }

  /**
   * 喷嘴在车辆局部坐标中的瞬时位置。
   * 车辆沿 +x 匀速穿过固定龙门,等价于在车辆局部系中龙门沿 -x 扫过整车:
   * 初始时刻龙门位于车头前方一个车身长度处,结束时落到车尾之后,
   * 保证每个喷嘴都从车头到车尾完整扫过车身表面。
   */
  private nozzleLocalPos(nozzleId: string): Vec3 {
    const n = this.rack.nozzles.find((q) => q.id === nozzleId)!;
    const world = nozzleWorldPosition(this.rack, n);
    const sweepX = this.vehicle.length - this.vehicleX;
    return [world[0] + sweepX, world[1], world[2]];
  }

  step(dt: number): void {
    if (this.finished) return;
    dt = Math.min(dt, 1 / 20); // 防止卡顿后大步长穿透
    const here = stageAt(this.program, this.elapsed);
    this.stageIndex = here ? here.index : -1;

    // 车辆匀速通过
    this.vehicleX += this.program.beltSpeed * dt;

    const h = dt / SUBSTEPS;
    for (let s = 0; s < SUBSTEPS; s++) {
      if (here) this.integrateCoverage(here.stage);
      this.stepParticles(h);
    }

    // 湿润衰减:风干阶段快速干燥,其余阶段缓慢蒸发
    const drying = here && here.stage.kinds.includes('风干');
    this.coverage.evaporate(dt, drying ? 0.55 : 0.012, drying ? 0.9 : 0.05);

    // 用水量按标定流量累计
    if (here && !here.stage.kinds.includes('风干')) {
      for (const n of activeNozzles(this.rack, here.stage)) {
        this.waterUsedLiters += (n.flowLpm / 60) * dt;
      }
    }

    this.elapsed += dt;
  }

  /**
   * 覆盖积分:每个启用喷嘴在锥角内确定性采样射线,
   * 经同一个 VoxelField.castRay 求交后沉积到覆盖网格。
   */
  private integrateCoverage(stage: WashProgram['stages'][number]): void {
    if (stage.kinds.includes('风干')) return;
    const nozzles = activeNozzles(this.rack, stage);
    const isFoamStage = stage.kinds.includes('泡沫');
    for (const n of nozzles) {
      const localPos = this.nozzleLocalPos(n.id);
      for (let r = 0; r < RAYS_PER_NOZZLE_SUBSTEP; r++) {
        const ray = sampleConeRay(n, localPos, this.rng);
        const hit = this.field.castRay(ray.origin, ray.dir, 8);
        this.raysCast++;
        if (!hit) continue;
        this.coverage.deposit(hit, 0.16, isFoamStage ? 0.2 : 0.02);
      }
    }
  }

  private stepParticles(dt: number): void {
    const here = stageAt(this.program, this.elapsed);
    if (here && !here.stage.kinds.includes('风干')) {
      this.spawnParticles(here.stage, dt);
    }
    for (const pt of this.particles) {
      if (!pt.alive) continue;
      pt.age += dt;
      if (pt.age >= pt.life) {
        pt.alive = false;
        continue;
      }
      const drag = pt.kind === '泡沫' ? 2.2 : 0.45;
      const g = pt.kind === '泡沫' ? GRAVITY * 0.35 : GRAVITY;
      // v' = v + (g - drag*v)dt
      pt.vel = [
        pt.vel[0] + (-drag * pt.vel[0]) * dt,
        pt.vel[1] + (-g - drag * pt.vel[1]) * dt,
        pt.vel[2] + (-drag * pt.vel[2]) * dt,
      ];
      const from = pt.pos;
      const to = add(from, scale(pt.vel, dt));
      const dir = sub(to, from);
      const segLen = Math.hypot(dir[0], dir[1], dir[2]);
      if (segLen > 1e-6) {
        const unit = scale(dir, 1 / segLen);
        const hit = this.field.castRay(from, unit, segLen);
        if (hit) {
          this.onParticleHit(pt, hit);
          continue;
        }
      }
      pt.pos = to;
      if (pt.pos[1] <= 0.02) pt.alive = false; // 落到地面
    }
  }

  private onParticleHit(pt: Particle, hit: RayHit): void {
    const isFoam = pt.kind === '泡沫';
    // 粒子命中也沉积湿润(视觉与积分同源;积分射线负责饱和,粒子负责即时反馈)
    this.coverage.deposit(hit, isFoam ? 0.05 : 0.08, isFoam ? 0.18 : 0);
    // 撞击后产生一次反弹飞溅,随后消亡
    const dot =
      hit.normal[0] * pt.vel[0] + hit.normal[1] * pt.vel[1] + hit.normal[2] * pt.vel[2];
    const reflected = add(pt.vel, scale(hit.normal, -2 * dot));
    pt.vel = scale(reflected, 0.28);
    pt.pos = add(hit.point, scale(hit.normal, 0.004));
    pt.life = Math.min(pt.life, pt.age + 0.12);
  }

  private spawnParticles(stage: WashProgram['stages'][number], dt: number): void {
    const nozzles = activeNozzles(this.rack, stage);
    const speed = jetSpeed(stage.pressureBar);
    const foam = stage.kinds.includes('泡沫');
    const kind: ParticleKind = foam ? '泡沫' : stage.kinds.includes('预洗水') ? '预洗' : '水';
    for (const n of nozzles) {
      const acc = (this.spawnAcc.get(n.id) ?? 0) + SPAWN_RATE * dt;
      let count = Math.floor(acc);
      this.spawnAcc.set(n.id, acc - count);
      const localBase = this.nozzleLocalPos(n.id);
      while (count-- > 0) {
        if (this.particles.filter((p) => p.alive).length >= PARTICLE_CAP) break;
        const ray = sampleConeRay(n, localBase, this.rng);
        const jitterSpeed = speed * (0.9 + this.rng.next() * 0.2);
        const vel = scale(ray.dir, jitterSpeed);
        const life = foam ? 1.6 : 1.1;
        const slot = this.particles.find((p) => !p.alive);
        const pt: Particle = slot ?? {
          pos: v3(),
          vel: v3(),
          age: 0,
          life,
          kind,
          alive: true,
        };
        pt.pos = ray.origin;
        pt.vel = vel;
        pt.age = 0;
        pt.life = life;
        pt.kind = kind;
        pt.alive = true;
        if (!slot) this.particles.push(pt);
      }
    }
  }

  blindComponents(): BlindComponent[] {
    return this.coverage.findBlindComponents(0.25);
  }

  /** 离线路径:无渲染快速推完整程序,用于覆盖检查页批量评估方案 */
  fastForward(): void {
    const h = 1 / 60;
    let guard = 0;
    while (!this.finished && guard++ < this.duration * 60 + 5) {
      this.step(h);
    }
  }

  /** 方案理论总用水量(升),与实际累计值应一致 */
  theoreticalWaterLiters(): number {
    return waterUsageLiters(this.rack, this.program);
  }
}

// ---------- 几何缓存:同车型重复建仿真器时复用网格与体素场(均为不可变纯几何) ----------
import { buildVehicleMesh } from './vehicle';
import type { TriangleMesh } from './types';
const meshCache = new Map<string, TriangleMesh>();
const voxelCache = new Map<string, VoxelField>();
function buildCachedMesh(vehicle: VehicleSpec): TriangleMesh {
  let mesh = meshCache.get(vehicle.id);
  if (!mesh) {
    mesh = buildVehicleMesh(vehicle);
    meshCache.set(vehicle.id, mesh);
  }
  return mesh;
}
function buildCachedField(vehicle: VehicleSpec): VoxelField {
  let field = voxelCache.get(vehicle.id);
  if (!field) {
    field = new VoxelField(buildCachedMesh(vehicle));
    voxelCache.set(vehicle.id, field);
  }
  return field;
}
