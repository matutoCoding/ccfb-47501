import {
  mat4LookAt,
  mat4Multiply,
  mat4Perspective,
  normalize,
  sub,
  type Mat4,
  type Vec3,
} from '../sim/math3';

export function createGl(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('当前浏览器不支持 WebGL2');
  return gl;
}

export function compileProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
): WebGLProgram {
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`着色器编译失败: ${log}\n${src}`);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`程序链接失败: ${gl.getProgramInfoLog(prog)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

/** 轨道相机:左键旋转、滚轮缩放,目标点固定在龙门中心 */
export class OrbitCamera {
  target: Vec3 = [0, 0.7, 0];
  yaw = 0.7;
  pitch = 0.44;
  distance = 7.6;
  fov = Math.PI / 4.6;

  eye(): Vec3 {
    const cp = Math.cos(this.pitch);
    return [
      this.target[0] + this.distance * cp * Math.cos(this.yaw),
      this.target[1] + this.distance * Math.sin(this.pitch),
      this.target[2] + this.distance * cp * Math.sin(this.yaw),
    ];
  }

  viewMatrix(): Mat4 {
    return mat4LookAt(this.eye(), this.target, [0, 1, 0]);
  }

  projectionMatrix(aspect: number): Mat4 {
    return mat4Perspective(this.fov, aspect, 0.05, 80);
  }

  viewProjection(aspect: number): Mat4 {
    return mat4Multiply(this.projectionMatrix(aspect), this.viewMatrix());
  }

  attach(canvas: HTMLCanvasElement): () => void {
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const down = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.yaw -= dx * 0.006;
      this.pitch = Math.min(1.35, Math.max(-0.15, this.pitch + dy * 0.006));
    };
    const up = (e: PointerEvent) => {
      dragging = false;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* 忽略 */
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.distance = Math.min(16, Math.max(2.2, this.distance * (1 + Math.sign(e.deltaY) * 0.08)));
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
    };
  }
}

export interface MeshBuffers {
  vao: WebGLVertexArrayObject;
  indexCount: number;
}

export function uploadMesh(
  gl: WebGL2RenderingContext,
  positions: Float32Array,
  normals: Float32Array,
  uvs: Float32Array,
  indices: Uint32Array,
): MeshBuffers {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);

  const bindAttr = (loc: number, data: Float32Array, size: number) => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  bindAttr(0, positions, 3);
  bindAttr(1, normals, 3);
  bindAttr(2, uvs, 2);

  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, indexCount: indices.length };
}

export function uniformLoc(gl: WebGL2RenderingContext, prog: WebGLProgram, names: string[]): Record<string, WebGLUniformLocation | null> {
  const out: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) out[n] = gl.getUniformLocation(prog, n);
  return out;
}

/** 由线段端点生成简易直线 VBO(用于喷嘴架/盲区框) */
export function makeLineBuffer(gl: WebGL2RenderingContext, pairs: Float32Array): {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
} {
  const vao = gl.createVertexArray()!;
  const buf = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, pairs, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, buffer: buf, count: pairs.length / 3 };
}

export function updateLineBuffer(
  gl: WebGL2RenderingContext,
  handle: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer },
  pairs: Float32Array,
): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, handle.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, pairs, gl.DYNAMIC_DRAW);
}

export function dirToColor(d: Vec3): [number, number, number] {
  const n = normalize(d);
  return [(n[0] + 1) / 2, (n[1] + 1) / 2, (n[2] + 1) / 2];
}

export function subtract3(a: Vec3, b: Vec3): Vec3 {
  return sub(a, b);
}
