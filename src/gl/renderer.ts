import type { GantryRack, TriangleMesh, VehicleSpec } from '../sim/types';
import type { Particle } from '../sim/simulator';
import type { BlindComponent } from '../sim/coverage';
import { ATLAS_H, ATLAS_W } from '../sim/coverage';
import { add, mat4Model, scale, type Mat4, type Vec3 } from '../sim/math3';
import { nozzleDirection, nozzleWorldPosition } from '../sim/nozzle';
import {
  compileProgram,
  createGl,
  makeLineBuffer,
  OrbitCamera,
  uniformLoc,
  updateLineBuffer,
  uploadMesh,
  type MeshBuffers,
} from './gl-utils';
import {
  GROUND_FS,
  GROUND_VS,
  LINE_FS,
  LINE_VS,
  PARTICLE_FS,
  PARTICLE_VS,
  VEHICLE_FS,
  VEHICLE_VS,
} from './shaders';

interface ParticleGpu {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  capacity: number;
}

interface LineGpu {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly camera = new OrbitCamera();
  private canvas: HTMLCanvasElement;
  private progVehicle: WebGLProgram;
  private progParticle: WebGLProgram;
  private progLine: WebGLProgram;
  private progGround: WebGLProgram;
  private uVehicle: Record<string, WebGLUniformLocation | null>;
  private uParticle: Record<string, WebGLUniformLocation | null>;
  private uLine: Record<string, WebGLUniformLocation | null>;
  private uGround: Record<string, WebGLUniformLocation | null>;
  private vehicleBuf: MeshBuffers | null = null;
  private vehicleSpec: VehicleSpec | null = null;
  private wetTexture: WebGLTexture;
  private particleGpu: ParticleGpu;
  private rackLines: LineGpu;
  private blindLines: LineGpu;
  private groundBuf: MeshBuffers;
  private detachCamera: () => void;
  private lastFrameMs = 16.7;
  fps = 60;
  /** 最近一秒的实测帧率(每秒刷新,避免指数均值在静止场景虚高) */
  fpsWindow: { fps: number; ms: number } = { fps: 60, ms: 16.7 };
  private fpsAccumMs = 0;
  private fpsAccumCount = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.gl = createGl(canvas);
    const gl = this.gl;
    this.progVehicle = compileProgram(gl, VEHICLE_VS, VEHICLE_FS);
    this.progParticle = compileProgram(gl, PARTICLE_VS, PARTICLE_FS);
    this.progLine = compileProgram(gl, LINE_VS, LINE_FS);
    this.progGround = compileProgram(gl, GROUND_VS, GROUND_FS);
    this.uVehicle = uniformLoc(gl, this.progVehicle, [
      'uVP', 'uModel', 'uBaseColor', 'uWetMap', 'uLightDir', 'uCamPos',
    ]);
    this.uParticle = uniformLoc(gl, this.progParticle, ['uVP', 'uPointSize']);
    this.uLine = uniformLoc(gl, this.progLine, ['uVP', 'uModel', 'uColor']);
    this.uGround = uniformLoc(gl, this.progGround, ['uVP']);

    this.wetTexture = this.createWetTexture();
    this.particleGpu = this.createParticleBuffer(3000);
    this.rackLines = makeLineBuffer(gl, new Float32Array(0));
    this.blindLines = makeLineBuffer(gl, new Float32Array(0));
    this.groundBuf = this.createGround();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.09, 0.1, 0.12, 1);

    this.detachCamera = this.camera.attach(canvas);
  }

  dispose(): void {
    this.detachCamera();
  }

  private createWetTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      ATLAS_W,
      ATLAS_H,
      0,
      gl.RGBA,
      gl.HALF_FLOAT,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.getExtension('EXT_color_buffer_float');
    return tex;
  }

  private createParticleBuffer(capacity: number): ParticleGpu {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // 每粒子 5 float: xyz + kind + alpha
    gl.bufferData(gl.ARRAY_BUFFER, capacity * 5 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
    gl.bindVertexArray(null);
    return { vao, buffer, capacity };
  }

  private createGround(): MeshBuffers {
    const size = 14;
    const positions = new Float32Array([
      -size, 0, -size,
      size, 0, -size,
      size, 0, size,
      -size, 0, -size,
      size, 0, size,
      -size, 0, size,
    ]);
    const normals = new Float32Array(18);
    for (let i = 0; i < 6; i++) normals[i * 3 + 1] = 1;
    const uvs = new Float32Array(12);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 5]);
    return uploadMesh(this.gl, positions, normals, uvs, indices);
  }

  setVehicle(spec: VehicleSpec, mesh: TriangleMesh): void {
    const gl = this.gl;
    if (this.vehicleBuf) gl.deleteVertexArray(this.vehicleBuf.vao);
    this.vehicleBuf = uploadMesh(gl, mesh.positions, mesh.normals, mesh.uvs, mesh.indices);
    this.vehicleSpec = spec;
  }

  /** 重建喷嘴架线框(架体梁 + 每只喷嘴的短方向指示) */
  rebuildRackLines(rack: GantryRack): void {
    const seg: number[] = [];
    const push = (a: Vec3, b: Vec3) => seg.push(...a, ...b);
    // 顶梁
    push([-0.9, rack.topY, 0], [0.9, rack.topY, 0]);
    push([0, rack.topY, -rack.sideZ], [0, rack.topY, rack.sideZ]);
    // 两侧立柱与侧梁
    ([-1, 1] as const).forEach((s) => {
      const z = s * rack.sideZ;
      push([0, 0.05, z], [0, rack.sideTopY, z]);
      push([-0.9, rack.sideTopY, z], [0.9, rack.sideTopY, z]);
    });
    // 喷嘴安装点 + 方向杆
    for (const n of rack.nozzles) {
      const p = nozzleWorldPosition(rack, n);
      const tip = add(p, scale(nozzleDirection(n), 0.28));
      push(p, tip);
    }
    this.rackLines = this.uploadLine(this.rackLines, new Float32Array(seg));
  }

  /** 更新盲区 AABB 线框(车辆局部坐标,随车辆模型矩阵一起变换) */
  rebuildBlindLines(comps: BlindComponent[]): void {
    const seg: number[] = [];
    const push = (a: Vec3, b: Vec3) => seg.push(...a, ...b);
    for (const c of comps.slice(0, 24)) {
      const pad = 0.015;
      const p0: Vec3 = [c.min[0] - pad, c.min[1] - pad, c.min[2] - pad];
      const p1: Vec3 = [c.max[0] + pad, c.max[1] + pad, c.max[2] + pad];
      const corners: Vec3[] = [
        [p0[0], p0[1], p0[2]], [p1[0], p0[1], p0[2]],
        [p1[0], p1[1], p0[2]], [p0[0], p1[1], p0[2]],
        [p0[0], p0[1], p1[2]], [p1[0], p0[1], p1[2]],
        [p1[0], p1[1], p1[2]], [p0[0], p1[1], p1[2]],
      ];
      const edges = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7],
      ];
      for (const [a, b] of edges) push(corners[a], corners[b]);
    }
    this.blindLines = this.uploadLine(this.blindLines, new Float32Array(seg));
  }

  private uploadLine(handle: LineGpu, data: Float32Array): LineGpu {
    const gl = this.gl;
    if (data.length / 3 > handle.count) {
      return makeLineBuffer(gl, data);
    }
    updateLineBuffer(gl, handle, data);
    return { ...handle, count: data.length / 3 };
  }

  private uploadWetness(data: Float32Array): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.wetTexture);
    gl.texSubImage2D(
      gl.TEXTURE_2D, 0, 0, 0, ATLAS_W, ATLAS_H,
      gl.RGBA, gl.HALF_FLOAT, data,
    );
  }

  private uploadParticles(particles: Particle[], vehicleX: number): number {
    const gl = this.gl;
    let n = 0;
    const data = new Float32Array(this.particleGpu.capacity * 5);
    for (const p of particles) {
      if (!p.alive || n >= this.particleGpu.capacity) continue;
      data[n * 5] = p.pos[0] + vehicleX;
      data[n * 5 + 1] = p.pos[1];
      data[n * 5 + 2] = p.pos[2];
      data[n * 5 + 3] = p.kind === '泡沫' ? 1 : p.kind === '预洗' ? 2 : 0;
      data[n * 5 + 4] = Math.max(0.25, 1 - p.age / p.life);
      n++;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleGpu.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, n * 5));
    return n;
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(wetness: Float32Array, particles: Particle[], vehicleX: number, showBlind: boolean): void {
    const t0 = performance.now();
    const gl = this.gl;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const aspect = this.canvas.width / this.canvas.height;
    const vp = this.camera.viewProjection(aspect);

    // 地面
    gl.useProgram(this.progGround);
    gl.uniformMatrix4fv(this.uGround.uVP, false, vp);
    gl.bindVertexArray(this.groundBuf.vao);
    gl.drawElements(gl.TRIANGLES, this.groundBuf.indexCount, gl.UNSIGNED_INT, 0);

    // 车身
    if (this.vehicleBuf && this.vehicleSpec) {
      this.uploadWetness(wetness);
      const model: Mat4 = mat4Model([vehicleX, 0, 0], 0);
      gl.useProgram(this.progVehicle);
      gl.uniformMatrix4fv(this.uVehicle.uVP, false, vp);
      gl.uniformMatrix4fv(this.uVehicle.uModel, false, model);
      gl.uniform3fv(this.uVehicle.uBaseColor, this.vehicleSpec.color);
      gl.uniform3fv(this.uVehicle.uLightDir, [0.5, 0.9, 0.35]);
      gl.uniform3fv(this.uVehicle.uCamPos, this.camera.eye());
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.wetTexture);
      gl.uniform1i(this.uVehicle.uWetMap, 0);
      gl.bindVertexArray(this.vehicleBuf.vao);
      gl.drawElements(gl.TRIANGLES, this.vehicleBuf.indexCount, gl.UNSIGNED_INT, 0);
    }

    // 喷嘴架(世界坐标固定)
    gl.useProgram(this.progLine);
    gl.uniformMatrix4fv(this.uLine.uVP, false, vp);
    gl.uniformMatrix4fv(this.uLine.uModel, false, mat4Model([0, 0, 0], 0));
    gl.uniform4fv(this.uLine.uColor, [0.75, 0.78, 0.82, 0.9]);
    gl.bindVertexArray(this.rackLines.vao);
    gl.drawArrays(gl.LINES, 0, this.rackLines.count);

    // 盲区框(局部坐标,跟随车辆)
    if (showBlind && this.blindLines.count > 0) {
      gl.uniformMatrix4fv(this.uLine.uModel, false, mat4Model([vehicleX, 0, 0], 0));
      gl.uniform4fv(this.uLine.uColor, [1.0, 0.28, 0.2, 0.95]);
      gl.bindVertexArray(this.blindLines.vao);
      gl.drawArrays(gl.LINES, 0, this.blindLines.count);
    }

    // 粒子(点精灵,gl_PointSize 在着色器内控制,WebGL2 默认启用)
    const count = this.uploadParticles(particles, vehicleX);
    if (count > 0) {
      gl.useProgram(this.progParticle);
      gl.uniformMatrix4fv(this.uParticle.uVP, false, vp);
      // 设备像素尺寸:CSS 约 3px,乘 DPR(canvas 已按 DPR 放大)
      gl.uniform1f(this.uParticle.uPointSize, Math.min(2, window.devicePixelRatio || 1) * 4.5);
      gl.bindVertexArray(this.particleGpu.vao);
      gl.drawArrays(gl.POINTS, 0, count);
    }

    gl.bindVertexArray(null);
    const dt = performance.now() - t0;
    this.lastFrameMs = this.lastFrameMs * 0.9 + dt * 0.1;
    this.fpsAccumMs += dt;
    this.fpsAccumCount++;
    if (this.fpsAccumMs >= 500) {
      this.fpsWindow = {
        fps: (this.fpsAccumCount * 1000) / this.fpsAccumMs,
        ms: this.fpsAccumMs / this.fpsAccumCount,
      };
      this.fps = this.fpsWindow.fps;
      this.fpsAccumMs = 0;
      this.fpsAccumCount = 0;
    }
  }
}
