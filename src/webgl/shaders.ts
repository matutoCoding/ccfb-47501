/** 全部 GLSL ES 3.00 着色器源码（自写水柱/泡沫粒子 + 车身湿润贴图） */

// ---------- 地面 / 隧道网格 ----------
export const FLOOR_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
void main(){ gl_Position = uViewProj * uModel * vec4(aPos,1.0); }
`;

export const FLOOR_FS = `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform float uAlpha;
out vec4 outColor;
void main(){ outColor = vec4(uColor, uAlpha); }
`;

// ---------- 车身：湿润贴图按世界坐标投影 ----------
export const BODY_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in int aPartId;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld;
out vec3 vNormal;
flat out int vPartId;
void main(){
  vec4 world = uModel * vec4(aPos,1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vPartId = aPartId;
  gl_Position = uViewProj * world;
}`;

export const BODY_FS = `#version 300 es
precision highp float;
uniform sampler2D uWetTex;
uniform vec3 uTexOrigin;   // 湿润贴图覆盖盒 min
uniform vec3 uTexSize;     // 覆盖盒尺寸
uniform vec3 uCamPos;      // 相机世界坐标（镜面反射用）
in vec3 vWorld;
in vec3 vNormal;
flat in int vPartId;
out vec4 outColor;

const vec3 DRY_COLOR = vec3(0.32, 0.36, 0.43);
const vec3 WET_COLOR = vec3(0.05, 0.12, 0.20);

void main(){
  vec3 uvw = (vWorld - uTexOrigin) / uTexSize;
  float wet = 0.0;
  // 标量逐分量边界判断（不能对 float 向量用 all）
  if(uvw.x >= 0.0 && uvw.x <= 1.0 && uvw.y >= 0.0 && uvw.y <= 1.0 && uvw.z >= 0.0 && uvw.z <= 1.0){
    // 三个平面投影取平均，弱化接缝
    float wxy = texture(uWetTex, uvw.xy).r;
    float wxz = texture(uWetTex, vec2(uvw.x, uvw.z)).r;
    float wyz = texture(uWetTex, uvw.zy).r;
    wet = clamp((wxy + wxz + wyz) / 1.6, 0.0, 1.0);
  }
  vec3 N = normalize(vNormal);
  vec3 L = normalize(vec3(0.35, 0.85, 0.4));
  float diff = clamp(dot(N, L), 0.0, 1.0);
  vec3 base = mix(DRY_COLOR, WET_COLOR, wet);
  // 湿润区域提高镜面感（车漆沾水）：反射光相对相机方向
  vec3 V = normalize(uCamPos - vWorld);
  vec3 R = reflect(-L, N);
  float spec = pow(clamp(dot(R, V), 0.0, 1.0), 28.0) * (0.12 + 0.65 * wet);
  vec3 color = base * (0.45 + 0.55 * diff) + vec3(spec);
  // 湿润处叠加一层冷色水膜高光
  color += wet * vec3(0.05, 0.12, 0.18);
  outColor = vec4(color, 1.0);
}`;

// ---------- 粒子（水柱 / 泡沫）：点精灵 ----------
export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in float aKind;   // 0 水柱 1 泡沫
layout(location=2) in float aLife;   // 剩余寿命 0~1
uniform mat4 uViewProj;
uniform float uPxSize;
out float vKind;
out float vLife;
void main(){
  gl_Position = uViewProj * vec4(aPos, 1.0);
  gl_PointSize = uPxSize * (aKind > 0.5 ? 1.5 : 1.0) * (0.55 + 0.6 * aLife);
  vKind = aKind;
  vLife = aLife;
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in float vKind;
in float vLife;
out vec4 outColor;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if(d > 1.0) discard;
  float alpha = smoothstep(1.0, 0.2, d);
  if(vKind > 0.5){
    // 泡沫：乳白偏蓝、边缘更柔
    vec3 foam = mix(vec3(0.78,0.9,1.0), vec3(1.0), 1.0 - d);
    outColor = vec4(foam, alpha * 0.82 * vLife);
  } else {
    // 水柱：青蓝半透明
    vec3 water = mix(vec3(0.15,0.55,0.85), vec3(0.55,0.85,1.0), 1.0 - d);
    outColor = vec4(water, alpha * 0.65 * vLife);
  }
}`;

// ---------- 线段（喷束指示线 / 架体） ----------
export const LINE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aColor;
uniform mat4 uViewProj;
out vec3 vColor;
void main(){ gl_Position = uViewProj * vec4(aPos,1.0); vColor = aColor; }
`;

export const LINE_FS = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main(){ outColor = vec4(vColor, 1.0); }
`;

// ---------- 盲区 AABB 线框 ----------
export const BOX_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
void main(){ gl_Position = uViewProj * uModel * vec4(aPos,1.0); }
`;

export const BOX_FS = `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform float uPulse;
out vec4 outColor;
void main(){ outColor = vec4(uColor, 0.55 + 0.45 * uPulse); }
`;
