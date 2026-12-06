/**
 * 车身湿润程度贴图（自写，无第三方后处理库）。
 * 双 R8 纹理乒乓：每帧 splat/蒸发时读 src 写 dst，再交换，避免 feedback loop。
 * 按世界包围盒做三平面投影 splat（XY / XZ / ZY），每帧乘衰减系数模拟蒸发/流挂。
 * 车身 shader 采样当前前端纹理实时着色。
 */
export interface WorldBox {
  min: [number, number, number];
  max: [number, number, number];
}

const SPLAT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
out vec2 vUv;
uniform vec2 uCenter;
uniform float uRadius;
void main(){
  vUv = uCenter + aCorner * uRadius;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}`;

const SPLAT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPrev;
uniform float uAmount;
out float outValue;
void main(){
  vec2 c = (vUv - vec2(0.5)) * 2.0;
  float d = length(c);
  float soft = smoothstep(1.0, 0.15, d);
  float prev = texture(uPrev, vUv).r;
  outValue = clamp(max(prev, prev + soft * uAmount), 0.0, 1.0);
}`;

const FADE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
out vec2 vUv;
void main(){ vUv = aCorner * 0.5 + 0.5; gl_Position = vec4(aCorner, 0.0, 1.0); }
`;

const FADE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPrev;
uniform float uFade;
out float outValue;
void main(){ outValue = texture(uPrev, vUv).r * uFade; }
`;

export class WetnessTexture {
  private gl: WebGL2RenderingContext;
  private textures: [WebGLTexture, WebGLTexture];
  private fbo: WebGLFramebuffer;
  private splatProgram: WebGLProgram;
  private fadeProgram: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private resolution: number;
  private box: WorldBox;
  private uSplat!: Record<'uCenter' | 'uRadius' | 'uPrev' | 'uAmount', WebGLUniformLocation | null>;
  private uFade!: Record<'uPrev' | 'uFade', WebGLUniformLocation | null>;
  private front = 0;
  splatCount = 0;
  /** 本帧待提交的命中（合并到一次乒乓，避免每命中一次 FBO 切换） */
  private pending: { u: number; v: number; radius: number; weight: number; amount: number }[] = [];

  constructor(gl: WebGL2RenderingContext, resolution: number, box: WorldBox) {
    this.gl = gl;
    this.resolution = resolution;
    this.box = box;
    this.textures = [this.makeTex(), this.makeTex()];

    this.fbo = gl.createFramebuffer()!;
    this.clearBoth();

    this.splatProgram = buildProgram(gl, SPLAT_VS, SPLAT_FS);
    this.fadeProgram = buildProgram(gl, FADE_VS, FADE_FS);
    this.uSplat = locs(gl, this.splatProgram, ['uCenter', 'uRadius', 'uPrev', 'uAmount']);
    this.uFade = locs(gl, this.fadeProgram, ['uPrev', 'uFade']);

    this.vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  private makeTex(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.resolution, this.resolution, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private clearBoth(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    for (const t of this.textures) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.clearBufferfv(gl.COLOR, 0, new Float32Array([0, 0, 0, 0]));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  setBox(box: WorldBox): void {
    this.box = box;
  }

  clear(): void {
    this.clearBoth();
    this.front = 0;
    this.splatCount = 0;
    this.pending.length = 0;
  }

  /** 开始一次离场 pass：绑定后端纹理为渲染目标，前端为输入，返回 src/dst 索引 */
  private beginPass(): [number, number] {
    const gl = this.gl;
    const src = this.front;
    const dst = 1 - this.front;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.textures[dst]!, 0);
    gl.viewport(0, 0, this.resolution, this.resolution);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[src]!);
    gl.bindVertexArray(this.vao);
    return [src, dst];
  }

  private endPass(dst: number): void {
    this.front = dst;
    const gl = this.gl;
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * 收集一次命中（三平面投影），仅入队不触发 GPU pass。
   * 每帧由 flush() 合并为一次乒乓，把 FBO/纹理切换从“每命中一次”降到“每帧一次”。
   */
  splash(world: [number, number, number], normal: [number, number, number], amount: number, foam: boolean): void {
    const { min, max } = this.box;
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const uvw: [number, number, number] = [
      (world[0] - min[0]) / size[0]!,
      (world[1] - min[1]) / size[1]!,
      (world[2] - min[2]) / size[2]!,
    ];
    if (uvw.some((v) => v < -0.02 || v > 1.02)) return;

    const radiusWorld = foam ? 0.08 : 0.06;
    const planes: [number, number, number, number][] = [
      [uvw[0], uvw[1], radiusWorld / Math.max(size[0]!, size[1]!), Math.abs(normal[2])],
      [uvw[0], uvw[2], radiusWorld / Math.max(size[0]!, size[2]!), Math.abs(normal[1])],
      [uvw[2], uvw[1], radiusWorld / Math.max(size[2]!, size[1]!), Math.abs(normal[0])],
    ];
    for (const [cu, cv, r, weight] of planes) {
      if (weight < 0.18) continue;
      this.pending.push({ u: cu, v: cv, radius: r, weight, amount });
    }
    this.splatCount++;
  }

  /** 提交本帧全部 splat（一次乒乓），无命中则跳过 */
  flush(): void {
    if (this.pending.length === 0) return;
    const gl = this.gl;
    const [, dst] = this.beginPass();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.splatProgram);
    gl.uniform1i(this.uSplat.uPrev, 0);
    gl.bindVertexArray(this.vao);
    for (const s of this.pending) {
      gl.uniform1f(this.uSplat.uAmount, s.amount);
      gl.uniform2f(this.uSplat.uCenter, s.u, s.v);
      gl.uniform1f(this.uSplat.uRadius, s.radius);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.BLEND);
    this.endPass(dst);
    this.pending.length = 0;
  }

  /** 每帧蒸发衰减（风干段衰减更快）；先 flush 再 fade，各一次乒乓 */
  evaporate(dt: number, dryer: boolean): void {
    this.flush();
    const gl = this.gl;
    const fade = Math.exp(-dt * (dryer ? 0.55 : 0.04));
    const [, dst] = this.beginPass();
    gl.useProgram(this.fadeProgram);
    gl.uniform1i(this.uFade.uPrev, 0);
    gl.uniform1f(this.uFade.uFade, fade);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.endPass(dst);
  }

  bind(unit: number): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[this.front]!);
  }

  get boxData(): WorldBox {
    return this.box;
  }
}

function buildProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const v = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(v, vs);
  gl.compileShader(v);
  if (!gl.getShaderParameter(v, gl.COMPILE_STATUS)) throw new Error('wetness VS: ' + gl.getShaderInfoLog(v));
  const f = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(f, fs);
  gl.compileShader(f);
  if (!gl.getShaderParameter(f, gl.COMPILE_STATUS)) throw new Error('wetness FS: ' + gl.getShaderInfoLog(f));
  const p = gl.createProgram()!;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('wetness link: ' + gl.getProgramInfoLog(p));
  gl.deleteShader(v);
  gl.deleteShader(f);
  return p;
}

function locs<T extends string>(gl: WebGL2RenderingContext, p: WebGLProgram, names: readonly T[]): Record<T, WebGLUniformLocation | null> {
  const out = {} as Record<T, WebGLUniformLocation | null>;
  for (const n of names) out[n] = gl.getUniformLocation(p, n);
  return out;
}
