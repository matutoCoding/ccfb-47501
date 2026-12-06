/**
 * GPU 粒子系统（CPU 模拟 + 动态 VBO 上传）。
 * 粒子从启用喷嘴按锥角发射，重力下落；命中车身三角即消亡并在命中点
 * 生成溅射 + 累加湿润贴图。发射/锥角/求交全部复用 geometry.ts，
 * 因此画面里的命中与覆盖检查引擎几何同源。
 */
import type { Nozzle, NozzleRig, VehicleModel, Vec3, WashStage } from '../types.ts';
import { type RayHit, nozzleDirection, sampleConeDirection } from '../core/geometry.ts';
import type { MeshData } from '../core/vehicleMesh.ts';
import type { WetnessTexture } from './wetnessTexture.ts';
import { MeshAccelerator } from './meshAccelerator.ts';

export const KIND_WATER = 0;
export const KIND_FOAM = 1;

interface Particle {
  pos: Float32Array; // 3
  vel: Float32Array; // 3
  life: number; // 0~1
  maxLife: number;
  kind: number;
  active: boolean;
}

export interface ParticleSystemOptions {
  maxParticles: number;
}

export class ParticleSystem {
  readonly particles: Particle[];
  private cursor = 0;
  private emissionAcc = 0;
  maxParticles: number;
  /** 车身局部坐标加速结构，随场景绑定一次，避免每帧重建 */
  private accel: MeshAccelerator | null = null;

  // 交错 VBO: pos(3) kind(1) life(1) = 5 floats
  readonly vbo: WebGLBuffer;
  readonly vao: WebGLVertexArrayObject;
  private gl: WebGL2RenderingContext;
  private staged: number[] = [];

  /** 绑定车身网格，构建一次局部空间体素加速结构 */
  bindMesh(mesh: MeshData): void {
    this.accel = new MeshAccelerator(mesh.triangles, 0.35);
  }

  constructor(gl: WebGL2RenderingContext, opts: ParticleSystemOptions) {
    this.gl = gl;
    this.maxParticles = opts.maxParticles;
    this.particles = Array.from({ length: opts.maxParticles }, () => ({
      pos: new Float32Array(3),
      vel: new Float32Array(3),
      life: 0,
      maxLife: 1,
      kind: KIND_WATER,
      active: false,
    }));
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, opts.maxParticles * 5 * 4, gl.DYNAMIC_DRAW);
    // location 0: pos, 1: kind, 2: life
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
    gl.bindVertexArray(null);
  }

  resize(max: number): void {
    if (max === this.maxParticles) return;
    this.maxParticles = max;
    this.particles.length = 0;
    for (let i = 0; i < max; i++) {
      this.particles.push({
        pos: new Float32Array(3), vel: new Float32Array(3),
        life: 0, maxLife: 1, kind: KIND_WATER, active: false,
      });
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, max * 5 * 4, gl.DYNAMIC_DRAW);
    this.cursor = 0;
  }

  private spawn(p: Particle): void {
    this.cursor = (this.cursor + 1) % this.maxParticles;
    const slot = this.particles[this.cursor]!;
    slot.active = true;
    slot.pos.set(p.pos);
    slot.vel.set(p.vel);
    slot.life = 1;
    slot.maxLife = p.maxLife;
    slot.kind = p.kind;
  }

  /**
   * 推进一帧。
   * @param dt 秒
   * @param rig 喷嘴架（世界系，架体固定）
   * @param stage 当前洗车阶段
   * @param mesh 车身网格（体坐标）
   * @param carOffsetX 车辆当前世界 X 平移
   * @param wet 湿润贴图
   */
  update(
    dt: number,
    rig: NozzleRig,
    stage: WashStage | null,
    _mesh: MeshData,
    model: VehicleModel,
    carOffsetX: number,
    wet: WetnessTexture,
  ): void {
    const gl = this.gl;
    this.staged.length = 0;
    const activeNozzles = rig.nozzles.filter(
      (n) => n.enabled && stage && stage.nozzleKinds.includes(n.kind),
    );
    const accel = this.accel;

    // 车身局部包围盒（宽松），用于快速剔除远离车身的粒子
    const boxMin: Vec3 = [-0.2, 0, -model.width / 2 - 0.3];
    const boxMax: Vec3 = [model.length + 0.2, model.height + 0.2, model.width / 2 + 0.3];

    // 发射：按流量决定每秒粒子数
    this.emissionAcc += dt * this.emissionRate(activeNozzles, stage);
    const toEmit = Math.min(this.maxParticles, Math.floor(this.emissionAcc));
    this.emissionAcc -= toEmit;
    for (let e = 0; e < toEmit; e++) {
      const n = activeNozzles[Math.floor(Math.random() * activeNozzles.length)];
      if (!n) break;
      const axis = nozzleDirection(n.yawDeg, n.pitchDeg);
      const dir = sampleConeDirection(axis, n.coneDeg, Math.random(), Math.random());
      const speed = n.kind === 'foam' ? 5.5 : n.kind === 'dryer' ? 0 : 9.5;
      const template: Particle = {
        pos: new Float32Array(n.position),
        vel: new Float32Array([dir[0] * speed, dir[1] * speed, dir[2] * speed]),
        life: 1,
        maxLife: n.reach / speed + 0.15,
        kind: n.kind === 'foam' ? KIND_FOAM : KIND_WATER,
        active: true,
      };
      this.spawn(template);
    }

    const gravity = -9.8;
    const groundY = 0;
    for (const p of this.particles) {
      if (!p.active) continue;
      p.vel[1]! += gravity * dt;
      p.pos[0]! += p.vel[0]! * dt;
      p.pos[1]! += p.vel[1]! * dt;
      p.pos[2]! += p.vel[2]! * dt;
      p.life -= dt / p.maxLife;

      let dead = p.life <= 0 || p.pos[1]! <= groundY;

      // 命中检测：世界位置平移回车身局部坐标，用缓存的体素加速器做短射线
      if (!dead && accel &&
        p.pos[0]! - carOffsetX >= boxMin[0]! && p.pos[0]! - carOffsetX <= boxMax[0]! &&
        p.pos[1]! >= boxMin[1]! && p.pos[1]! <= boxMax[1]! &&
        p.pos[2]! >= boxMin[2]! && p.pos[2]! <= boxMax[2]!) {
        const vlen = Math.hypot(p.vel[0]!, p.vel[1]!, p.vel[2]!) || 1;
        const dir: Vec3 = [p.vel[0]! / vlen, p.vel[1]! / vlen, p.vel[2]! / vlen];
        const localOrigin: Vec3 = [p.pos[0]! - carOffsetX, p.pos[1]!, p.pos[2]!];
        const hit: RayHit | null = accel.raycast(localOrigin, dir, vlen * dt + 0.05);
        if (hit) {
          dead = true;
          // 命中点转回世界坐标供湿润贴图（湿润盒为世界系）
          const worldPoint: Vec3 = [hit.point[0] + carOffsetX, hit.point[1], hit.point[2]];
          const amount = p.kind === KIND_FOAM ? 0.55 : 0.85;
          wet.splash(worldPoint, hit.normal, amount, p.kind === KIND_FOAM);
          // 小溅射
          if (Math.random() < 0.35) {
            this.spawn({
              pos: new Float32Array(worldPoint),
              vel: new Float32Array([
                (Math.random() - 0.5) * 1.6,
                Math.random() * 1.4,
                (Math.random() - 0.5) * 1.6,
              ]),
              life: 1,
              maxLife: 0.28,
              kind: p.kind,
              active: true,
            });
          }
        }
      }
      if (dead) {
        p.active = false;
        continue;
      }
      this.staged.push(p.pos[0]!, p.pos[1]!, p.pos[2]!, p.kind, p.life);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(this.staged));
  }

  private emissionRate(nozzles: Nozzle[], stage: WashStage | null): number {
    if (!stage || nozzles.length === 0) return 0;
    let rate = 0;
    for (const n of nozzles) rate += 26 + n.flowLpm * 9;
    return Math.min(rate, this.maxParticles * 0.9);
  }

  drawCount(): number {
    return this.staged.length / 5;
  }

  /** 车辆包围盒（世界系），湿润贴图盒跟随 */
  static vehicleWorldBox(model: VehicleModel, carOffsetX: number) {
    return {
      min: [carOffsetX, 0, -model.width / 2 - 0.25] as [number, number, number],
      max: [carOffsetX + model.length, model.height + 0.2, model.width / 2 + 0.25] as [number, number, number],
    };
  }
}
