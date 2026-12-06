/** 车身网格 GPU 缓冲封装 */
import type { MeshData } from '../core/vehicleMesh.ts';

export class BodyMeshGL {
  vao: WebGLVertexArrayObject;
  indexCount: number;
  constructor(gl: WebGL2RenderingContext, mesh: MeshData) {
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);

    const posBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nrmBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const partBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.partIds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.INT, 0, 0);

    const idxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    this.indexCount = mesh.indices.length;
    gl.bindVertexArray(null);
  }
}

/** 通用线段缓冲（架体、喷束指示线） */
export class LineMeshGL {
  vao: WebGLVertexArrayObject;
  vertexCount: number;
  constructor(gl: WebGL2RenderingContext, vertices: Float32Array) {
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    this.vertexCount = vertices.length / 6;
    gl.bindVertexArray(null);
  }
}

/** 盲区 AABB 线框（单位立方体，绘制时按 min/size 缩放平移） */
export function makeUnitBoxLine(gl: WebGL2RenderingContext): LineMeshGL {
  const c = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ];
  const edges: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const red: [number, number, number] = [0.97, 0.44, 0.44];
  const data: number[] = [];
  for (const [a, b] of edges) {
    data.push(...c[a]!, ...red, ...c[b]!, ...red);
  }
  return new LineMeshGL(gl, new Float32Array(data));
}
