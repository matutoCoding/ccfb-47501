// 全部 GLSL ES 3.00 着色器源码

export const VEHICLE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
uniform mat4 uModel;
uniform mat4 uVP;
out vec3 vNormal;
out vec2 vUv;
out vec3 vWorld;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  gl_Position = uVP * world;
}`;

export const VEHICLE_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
in vec3 vWorld;
uniform vec3 uBaseColor;
uniform sampler2D uWetMap; // r=湿润 g=泡沫
uniform vec3 uLightDir;
uniform vec3 uCamPos;
out vec4 frag;
void main() {
  vec2 tex = texture(uWetMap, vUv).xy;
  float wet = clamp(tex.x, 0.0, 1.0);
  float foam = clamp(tex.y, 0.0, 1.0);

  vec3 n = normalize(vNormal);
  float diff = max(dot(n, normalize(uLightDir)), 0.0);
  float ambient = 0.42;
  vec3 lit = uBaseColor * (ambient + 0.68 * diff);

  // 湿润:颜色加深 + 菲涅尔式高光
  vec3 viewDir = normalize(uCamPos - vWorld);
  float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
  vec3 dark = lit * (1.0 - 0.55 * wet);
  vec3 glossy = mix(dark, dark * 0.6 + vec3(0.25, 0.32, 0.4), wet * (0.35 + 0.65 * fres));

  // 泡沫:米白色覆盖,带轻微噪点避免塑料感
  float grain = fract(sin(dot(vUv * 183.1, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 foamColor = vec3(0.93, 0.95, 0.9) * (0.92 + 0.08 * grain);
  vec3 color = mix(glossy, foamColor, clamp(foam * 0.92, 0.0, 1.0));
  frag = vec4(color, 1.0);
}`;

export const PARTICLE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in float aKind;   // 0 水 1 泡沫 2 预洗
layout(location=2) in float aAlpha;
uniform mat4 uVP;
uniform float uPointSize;
out float vKind;
out float vAlpha;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  gl_PointSize = (aKind > 0.5 ? uPointSize * 1.5 : uPointSize);
  vKind = aKind;
  vAlpha = aAlpha;
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in float vKind;
in float vAlpha;
out vec4 frag;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  float soft = smoothstep(0.25, 0.02, r2);
  vec3 water = vec3(0.45, 0.68, 0.95);
  vec3 foam = vec3(0.96, 0.98, 0.94);
  vec3 prewash = vec3(0.55, 0.85, 0.75);
  vec3 col = vKind > 1.5 ? prewash : (vKind > 0.5 ? foam : water);
  frag = vec4(col, soft * vAlpha);
}`;

export const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
uniform mat4 uModel;
void main() {
  gl_Position = uVP * uModel * vec4(aPos, 1.0);
}`;

export const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 frag;
void main() { frag = uColor; }`;

export const GROUND_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uVP;
out vec3 vWorld;
void main() {
  vWorld = aPos;
  gl_Position = uVP * vec4(aPos, 1.0);
}`;

export const GROUND_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
out vec4 frag;
void main() {
  vec2 g = abs(fract(vWorld.xz / 2.0) - 0.5);
  float line = smoothstep(0.47, 0.5, max(g.x, g.y));
  vec3 base = vec3(0.16, 0.17, 0.19);
  vec3 col = mix(base, vec3(0.28, 0.3, 0.33), line);
  // 输送带轨道高亮
  float rail = smoothstep(0.06, 0.0, abs(abs(vWorld.z) - 1.05));
  col = mix(col, vec3(0.45, 0.42, 0.3), rail * 0.6);
  frag = vec4(col, 1.0);
}`;
