/**
 * WebGL2 主渲染器：场景搭建、轨道相机、主循环。
 * 一帧顺序：粒子更新(含湿润 splat) → 蒸发衰减 → 地面/架体 → 车身(湿润贴图) → 粒子 → 盲区盒。
 */
import type { BlindBox, NozzleRig, VehicleModel, WashProgram, WashStage } from '../types.ts';
import { nozzleDirection, v3 } from '../core/geometry.ts';
import type { MeshData } from '../core/vehicleMesh.ts';
import {
  createProgram,
  mat4Identity,
  mat4LookAt,
  mat4Multiply,
  mat4Perspective,
  mat4Translate,
  uniformLocations,
  type Mat4,
  type UniformMap,
} from './shaderUtils.ts';
import { BODY_FS, BODY_VS, BOX_FS, BOX_VS, FLOOR_FS, FLOOR_VS, LINE_FS, LINE_VS, PARTICLE_FS, PARTICLE_VS } from './shaders.ts';
import { BodyMeshGL, LineMeshGL, makeUnitBoxLine } from './meshes.ts';
import { ParticleSystem } from './particleSystem.ts';
import { WetnessTexture } from './wetnessTexture.ts';

export interface RendererCallbacks {
  onFps?: (fps: number) => void;
  onStageChange?: (stage: WashStage | null) => void;
}

export class Renderer {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private cb: RendererCallbacks;

  private progBody!: WebGLProgram;
  private progParticle!: WebGLProgram;
  private progLine!: WebGLProgram;
  private progFloor!: WebGLProgram;
  private progBox!: WebGLProgram;
  private uBody!: UniformMap<'uViewProj' | 'uModel' | 'uWetTex' | 'uTexOrigin' | 'uTexSize' | 'uCamPos'>;
  private uParticle!: UniformMap<'uViewProj' | 'uPxSize'>;
  private uLine!: UniformMap<'uViewProj'>;
  private uFloor!: UniformMap<'uViewProj' | 'uModel' | 'uColor' | 'uAlpha'>;
  private uBox!: UniformMap<'uViewProj' | 'uModel' | 'uColor' | 'uPulse'>;

  private bodyMeshGl: BodyMeshGL | null = null;
  private rigLines: LineMeshGL | null = null;
  private sprayLines: LineMeshGL | null = null;
  private floorMesh!: LineMeshGL;
  private boxMesh!: LineMeshGL;
  particles!: ParticleSystem;
  wetness!: WetnessTexture;

  // 场景对象
  private model: VehicleModel | null = null;
  private mesh: MeshData | null = null;
  private rig: NozzleRig | null = null;
  private program: WashProgram | null = null;
  private blindBoxes: BlindBox[] = [];
  showBlind = true;
  showSprayGuide = true;

  // 动画状态
  private running = false;
  private simTime = 0;
  private carOffsetX = 0;
  private raf = 0;
  private lastTs = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private pulse = 0;

  // 相机
  private camYaw = 0.9;
  private camPitch = 0.32;
  private camDist = 8.2;
  private camTarget: [number, number, number] = [2.2, 0.9, 0];
  private camEye: [number, number, number] = [2.2, 5, 8];
  private dragging = false;
  private lastPx = 0;
  private lastPy = 0;

  // 车辆通过总时长
  private passDuration = 1;
  private onDone: (() => void) | null = null;
  private finished = false;

  constructor(canvas: HTMLCanvasElement, cb: RendererCallbacks = {}) {
    this.canvas = canvas;
    this.cb = cb;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.initGl();
    this.bindCamera();
  }

  private initGl(): void {
    const gl = this.gl;
    gl.clearColor(0.027, 0.05, 0.094, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    this.progBody = createProgram(gl, BODY_VS, BODY_FS);
    this.uBody = uniformLocations(gl, this.progBody, ['uViewProj', 'uModel', 'uWetTex', 'uTexOrigin', 'uTexSize', 'uCamPos']);
    this.progParticle = createProgram(gl, PARTICLE_VS, PARTICLE_FS);
    this.uParticle = uniformLocations(gl, this.progParticle, ['uViewProj', 'uPxSize']);
    this.progLine = createProgram(gl, LINE_VS, LINE_FS);
    this.uLine = uniformLocations(gl, this.progLine, ['uViewProj']);
    this.progFloor = createProgram(gl, FLOOR_VS, FLOOR_FS);
    this.uFloor = uniformLocations(gl, this.progFloor, ['uViewProj', 'uModel', 'uColor', 'uAlpha']);
    this.progBox = createProgram(gl, BOX_VS, BOX_FS);
    this.uBox = uniformLocations(gl, this.progBox, ['uViewProj', 'uModel', 'uColor', 'uPulse']);

    // 地面网格（XZ 平面）
    const gridVerts: number[] = [];
    const gridColor: [number, number, number] = [0.16, 0.23, 0.36];
    for (let x = -2; x <= 8; x += 0.5) {
      gridVerts.push(x, 0, -2.2, ...gridColor, x, 0, 2.2, ...gridColor);
    }
    for (let z = -2.2; z <= 2.2; z += 0.5) {
      gridVerts.push(-2, 0, z, ...gridColor, 8, 0, z, ...gridColor);
    }
    this.floorMesh = new LineMeshGL(gl, new Float32Array(gridVerts));
    this.boxMesh = makeUnitBoxLine(gl);

    this.particles = new ParticleSystem(gl, { maxParticles: 2400 });
    this.wetness = new WetnessTexture(gl, 512, { min: [0, 0, -1.2], max: [5, 2, 1.2] });
  }

  private bindCamera(): void {
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastPx = e.clientX;
      this.lastPy = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPx;
      const dy = e.clientY - this.lastPy;
      this.lastPx = e.clientX;
      this.lastPy = e.clientY;
      this.camYaw -= dx * 0.006;
      this.camPitch = Math.min(1.2, Math.max(0.05, this.camPitch + dy * 0.005));
    });
    el.addEventListener('pointerup', () => (this.dragging = false));
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camDist = Math.min(16, Math.max(3.5, this.camDist + e.deltaY * 0.006));
    }, { passive: false });
  }

  setScene(model: VehicleModel, mesh: MeshData, rig: NozzleRig, program: WashProgram): void {
    const gl = this.gl;
    this.model = model;
    this.mesh = mesh;
    this.rig = rig;
    this.program = program;
    this.bodyMeshGl = new BodyMeshGL(gl, mesh);
    this.particles.bindMesh(mesh);
    this.buildRigLines(rig);
    this.buildSprayGuide(rig);
    this.passDuration =
      program.stages.reduce((a, s) => a + s.durationSec, 0) + model.length / program.conveyorSpeed;
    const box = ParticleSystem.vehicleWorldBox(model, 0);
    this.wetness.setBox({
      min: [box.min[0] - 1, 0, box.min[2]],
      max: [box.max[0] + 1, model.height + 0.25, box.max[2]],
    });
    this.wetness.clear();
  }

  setBlindBoxes(boxes: BlindBox[]): void {
    this.blindBoxes = boxes;
  }

  setParticleCount(n: number): void {
    this.particles.resize(n);
  }

  private buildRigLines(rig: NozzleRig): void {
    const gl = this.gl;
    const c: [number, number, number] = [0.35, 0.6, 0.85];
    const v: number[] = [];
    const h = rig.gantryHeight;
    const s = rig.span / 2;
    const seg = (a: [number, number, number], b: [number, number, number]) => v.push(...a, ...c, ...b, ...c);
    // 龙门矩形（前后两片 + 横梁）
    for (const x of [-0.35, 0.35]) {
      seg([x, 0, -s], [x, h, -s]);
      seg([x, h, -s], [x, h, s]);
      seg([x, h, s], [x, 0, s]);
    }
    seg([-0.35, h, -s], [0.35, h, -s]);
    seg([-0.35, h, s], [0.35, h, s]);
    this.rigLines = new LineMeshGL(gl, new Float32Array(v));
  }

  private buildSprayGuide(rig: NozzleRig): void {
    const gl = this.gl;
    const v: number[] = [];
    for (const n of rig.nozzles) {
      if (!n.enabled) continue;
      const dir = nozzleDirection(n.yawDeg, n.pitchDeg);
      const end = v3.add(n.position, v3.scale(dir, n.reach * 0.85));
      const color: [number, number, number] =
        n.kind === 'foam' ? [0.85, 0.95, 1] : n.kind === 'prewash' ? [0.5, 0.8, 1] : [0.2, 0.8, 0.95];
      v.push(...n.position, ...color, ...end, ...color);
    }
    this.sprayLines = new LineMeshGL(gl, new Float32Array(v));
  }

  refreshSprayGuide(): void {
    if (this.rig) this.buildSprayGuide(this.rig);
  }

  start(onDone?: () => void): void {
    this.running = true;
    this.finished = false;
    this.simTime = 0;
    this.carOffsetX = -1.2;
    this.onDone = onDone ?? null;
    this.wetness.clear();
    this.lastTs = performance.now();
    cancelAnimationFrame(this.raf);
    this.loop(this.lastTs);
  }

  pause(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  resume(): void {
    if (this.running) return;
    this.running = true;
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  reset(): void {
    this.stop();
    this.simTime = 0;
    this.carOffsetX = -1.2;
    this.wetness.clear();
    this.renderOnce();
  }

  get time(): number {
    return this.simTime;
  }

  get duration(): number {
    return this.passDuration;
  }

  private currentStage(): WashStage | null {
    if (!this.program) return null;
    let acc = 0;
    for (const s of this.program.stages) {
      acc += s.durationSec;
      if (this.simTime <= acc) return s;
    }
    return this.program.stages[this.program.stages.length - 1]!;
  }

  private loop = (ts: number): void => {
    if (!this.running) return;
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.step(dt);
    this.renderOnce();

    // FPS 统计（0.5s 刷新）
    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc >= 0.5) {
      this.cb.onFps?.(Math.round(this.fpsFrames / this.fpsAcc));
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private step(dt: number): void {
    if (!this.model || !this.rig || !this.program || !this.mesh) return;
    this.simTime += dt;
    const speed = this.program.conveyorSpeed;
    this.carOffsetX += speed * dt;
    // 让车辆从架体前 1.2m 移动到完全通过
    const endOffset = this.model.length + 1.2;
    if (this.carOffsetX >= endOffset) {
      this.carOffsetX = endOffset;
      if (!this.finished) {
        this.finished = true;
        this.onDone?.();
      }
    }
    const stage = this.currentStage();
    this.cb.onStageChange?.(stage);
    this.pulse += dt;

    const worldBox = ParticleSystem.vehicleWorldBox(this.model, this.carOffsetX);
    this.wetness.setBox({
      min: [worldBox.min[0] - 0.6, 0, worldBox.min[2]],
      max: [worldBox.max[0] + 0.6, this.model.height + 0.25, worldBox.max[2]],
    });

    this.particles.update(dt, this.rig, stage, this.mesh, this.model, this.carOffsetX, this.wetness);
    this.wetness.evaporate(dt, stage?.type === 'dryer');
  }

  private viewProj(): Mat4 {
    const eye: [number, number, number] = [
      this.camTarget[0] + this.camDist * Math.cos(this.camPitch) * Math.cos(this.camYaw),
      this.camTarget[1] + this.camDist * Math.sin(this.camPitch),
      this.camTarget[2] + this.camDist * Math.cos(this.camPitch) * Math.sin(this.camYaw),
    ];
    this.camEye = eye;
    const view = mat4LookAt(eye, this.camTarget, [0, 1, 0]);
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const proj = mat4Perspective((45 * Math.PI) / 180, aspect, 0.1, 60);
    return mat4Multiply(proj, view);
  }

  private resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  renderOnce(): void {
    const gl = this.gl;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = this.viewProj();

    // 地面
    gl.useProgram(this.progFloor);
    gl.uniformMatrix4fv(this.uFloor.uViewProj, false, vp);
    gl.uniformMatrix4fv(this.uFloor.uModel, false, mat4Identity());
    gl.uniform3f(this.uFloor.uColor, 0.12, 0.18, 0.28);
    gl.uniform1f(this.uFloor.uAlpha, 1);
    gl.bindVertexArray(this.floorMesh.vao);
    gl.drawArrays(gl.LINES, 0, this.floorMesh.vertexCount);

    // 架体 + 喷束指示
    gl.useProgram(this.progLine);
    gl.uniformMatrix4fv(this.uLine.uViewProj, false, vp);
    if (this.rigLines) {
      gl.bindVertexArray(this.rigLines.vao);
      gl.drawArrays(gl.LINES, 0, this.rigLines.vertexCount);
    }
    if (this.showSprayGuide && this.sprayLines) {
      gl.bindVertexArray(this.sprayLines.vao);
      gl.drawArrays(gl.LINES, 0, this.sprayLines.vertexCount);
    }

    // 车身
    if (this.bodyMeshGl && this.model) {
      gl.useProgram(this.progBody);
      const modelMat = mat4Translate(this.carOffsetX, 0, 0);
      gl.uniformMatrix4fv(this.uBody.uViewProj, false, vp);
      gl.uniformMatrix4fv(this.uBody.uModel, false, modelMat);
      this.wetness.bind(0);
      gl.uniform1i(this.uBody.uWetTex, 0);
      const b = this.wetness.boxData;
      gl.uniform3f(this.uBody.uTexOrigin, b.min[0], b.min[1], b.min[2]);
      gl.uniform3f(this.uBody.uTexSize, b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      gl.uniform3f(this.uBody.uCamPos, this.camEye[0], this.camEye[1], this.camEye[2]);
      gl.bindVertexArray(this.bodyMeshGl.vao);
      gl.drawElements(gl.TRIANGLES, this.bodyMeshGl.indexCount, gl.UNSIGNED_INT, 0);
    }

    // 粒子（关闭深度写入，半透明混合）
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(this.progParticle);
    gl.uniformMatrix4fv(this.uParticle.uViewProj, false, vp);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    gl.uniform1f(this.uParticle.uPxSize, 3.2 * dpr);
    gl.bindVertexArray(this.particles.vao);
    const count = this.particles.drawCount();
    if (count > 0) gl.drawArrays(gl.POINTS, 0, count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 盲区盒
    if (this.showBlind && this.blindBoxes.length) {
      gl.useProgram(this.progBox);
      gl.uniformMatrix4fv(this.uBox.uViewProj, false, vp);
      const pulseVal = 0.5 + 0.5 * Math.sin(this.pulse * 4);
      gl.uniform3f(this.uBox.uColor, 0.98, 0.35, 0.35);
      gl.uniform1f(this.uBox.uPulse, pulseVal);
      gl.bindVertexArray(this.boxMesh.vao);
      for (const box of this.blindBoxes) {
        // 单位立方体 → min/size 变换（车身体坐标 + 车辆平移）
        const m = mat4Identity();
        m[0] = box.size[0]; m[5] = box.size[1]; m[10] = box.size[2];
        m[12] = box.min[0] + this.carOffsetX;
        m[13] = box.min[1];
        m[14] = box.min[2];
        gl.uniformMatrix4fv(this.uBox.uModel, false, m);
        gl.drawArrays(gl.LINES, 0, this.boxMesh.vertexCount);
      }
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.stop();
    const gl = this.gl;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
