/**
 * GLSL ES 3.0 sources for the AURIX Core. Four passes, all additive light:
 * the light core (a full-screen pass), the orbiting arcs, the wave ring and the
 * particle shell.
 */

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT).
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

/** Shared projection: world units (shell radius 1) to clip space. */
const PROJECT = /* glsl */ `
uniform vec2 uProj;   // clip units per world unit, x and y
uniform float uCam;   // camera distance in world units
vec4 project(vec3 p, out float persp){
  persp = uCam / (uCam - p.z);
  return vec4(p.xy * persp * uProj, 0.0, 1.0);
}`;

const LIGHT_OUT = /* glsl */ `
out vec4 outColor;
void emit(vec3 c){
  c = max(c, vec3(0.0));
  outColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0));
}`;

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const CORE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;        // drawing buffer size in pixels
uniform float uUnit;      // pixels per world unit
uniform float uNoise;     // integrated noise time
uniform float uIntensity;
uniform float uCoreR;
uniform float uPulse;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
${LIGHT_OUT}
${NOISE}
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uUnit;
  float d = length(p);
  float rc = uCoreR * (1.0 + uPulse);
  float halo = exp(-d * d / (rc * rc * 2.4)) * 0.6 + 0.085 * rc / (d + 0.04) * exp(-d * 0.85);
  vec3 col = uPrimary * halo;
  col += uSecondary * 0.06 * exp(-d * 1.4);
  float body = smoothstep(rc, rc * 0.12, d);
  if (body > 0.0) {
    float n1 = snoise(vec3(p * 3.1, uNoise * 0.9)) * 0.5 + 0.5;
    float n2 = snoise(vec3(p * 7.3 + 11.0, uNoise * 1.7)) * 0.5 + 0.5;
    float plasma = mix(0.72, 1.18, n1 * 0.68 + n2 * 0.32);
    vec3 hot = mix(uPrimary, vec3(1.0), 0.6);
    col += hot * body * body * plasma * 1.05;
  }
  col *= uIntensity;
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
  emit(col + dither);
}`;

export const PARTICLE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 aSeed;   // xyz: direction on the unit sphere, w: 0..1
uniform mat3 uRot;
uniform float uNoise;
uniform float uSwirl;     // integrated swirl phase (radians)
uniform float uTurb;
uniform float uInward;
uniform float uScatter;
uniform float uRadius;    // shell radius incl. breathing and level
uniform float uPointPx;
uniform float uBright;
${PROJECT}
${NOISE}
out float vAlpha;
out float vOuter;
vec3 rotY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c*v.x + s*v.z, v.y, -s*v.x + c*v.z); }
void main(){
  float r0 = aSeed.w;
  float h1 = fract(r0 * 7.31);
  float h2 = fract(r0 * 13.17);
  float h3 = fract(r0 * 3.71);
  vec3 d = aSeed.xyz;
  // Differential rotation: latitude bands and individual particles drift at
  // their own rates, so the shell flows instead of turning like a ball.
  d = rotY(d, uSwirl * (0.35 + 0.95 * h1) * (1.15 - 0.5 * abs(d.y)));
  vec3 q = d * 1.6 + vec3(0.0, 0.0, uNoise * 0.6);
  vec3 n = vec3(snoise(q), snoise(q + vec3(31.4, 7.1, 2.9)), snoise(q + vec3(5.3, 71.3, 13.7)));
  d = normalize(d + n * uTurb);
  float layer = mix(0.8, 1.16, h2);
  float rad = uRadius * layer;
  rad *= 1.0 - uInward * (0.2 + 0.75 * h3);
  rad += uScatter * (0.25 + 1.2 * h1 * h2);
  vec3 pos = uRot * (d * rad);
  float persp;
  gl_Position = project(pos, persp);
  float depth = clamp(pos.z * 0.45 + 0.5, 0.0, 1.0);
  gl_PointSize = uPointPx * (0.55 + 1.25 * h3 * h3) * persp;
  vAlpha = uBright * mix(0.18, 1.0, depth) * (0.35 + 0.65 * h1);
  vOuter = smoothstep(0.85, 1.12, layer);
}`;

export const PARTICLE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
in float vAlpha;
in float vOuter;
${LIGHT_OUT}
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float a = exp(-r2 * 3.6) * vAlpha;
  emit(mix(uPrimary, uSecondary, vOuter * 0.85) * a);
}`;

export const ARC_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aT;      // x: 0..1 along the arc, y: -1..1 across
uniform mat3 uBasis;
uniform float uArcR;
uniform float uStart;
uniform float uLen;
uniform float uWidthPx;
uniform vec2 uRes;
${PROJECT}
out float vSide;
out float vT;
out float vDepth;
void main(){
  float a = uStart + aT.x * uLen;
  vec3 p = uBasis * vec3(cos(a) * uArcR, sin(a) * uArcR, 0.0);
  vec3 tg = uBasis * vec3(-sin(a), cos(a), 0.0);
  float pp, pp2;
  vec4 c = project(p, pp);
  vec4 c2 = project(p + tg * 0.02, pp2);
  vec2 dir = (c2.xy - c.xy) * uRes;
  dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  c.xy += nrm * aT.y * uWidthPx * pp * 2.0 / uRes;
  gl_Position = c;
  vSide = aT.y;
  vT = aT.x;
  vDepth = clamp(p.z * 0.5 + 0.5, 0.0, 1.0);
}`;

export const ARC_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform vec3 uFar;
uniform float uAlpha;
in float vSide;
in float vT;
in float vDepth;
${LIGHT_OUT}
void main(){
  float edge = 1.0 - vSide * vSide;
  edge *= edge;
  float tail = pow(vT, 1.6) * smoothstep(1.0, 0.965, vT);
  vec3 col = mix(uFar, uColor, vDepth) * edge * tail * mix(0.3, 1.0, vDepth) * uAlpha;
  emit(col);
}`;

export const WAVE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aT;      // x: 0..1 around the ring, y: -1..1 across
uniform float uSpec[64];
uniform float uRingR;
uniform float uAmp;
uniform float uWidthPx;
uniform vec2 uRes;
uniform vec2 uProj;
uniform float uWobble;
out float vSide;
out float vLevel;
float spec(float x){
  float f = clamp(x, 0.0, 1.0) * 63.0;
  int i = int(floor(f));
  int j = min(i + 1, 63);
  return mix(uSpec[i], uSpec[j], fract(f));
}
// Soften neighbouring bands so the ring bends instead of forming plateaus,
// and tilt towards higher bands: speech energy falls with frequency, so
// without the tilt the whole voice would pile up at the top of the ring.
float shaped(float u){
  const float d = 1.6 / 63.0;
  float s = spec(u) * 0.28
    + (spec(u - d) + spec(u + d)) * 0.2
    + (spec(u - 2.0 * d) + spec(u + 2.0 * d)) * 0.11
    + (spec(u - 3.0 * d) + spec(u + 3.0 * d)) * 0.05;
  return clamp(s * mix(0.75, 1.7, u), 0.0, 1.0);
}
void main(){
  float th = aT.x * 6.28318530718;
  // Mirror the spectrum left/right so low frequencies sit at the top.
  float x = abs(aT.x * 2.0 - 1.0);
  float s = shaped(1.0 - x);
  float r = uRingR + uAmp * s * 0.34 + 0.006 * sin(th * 6.0 + uWobble);
  vec2 dirv = vec2(sin(th), cos(th));
  vec2 pos = dirv * r * uProj;
  pos += dirv * aT.y * uWidthPx * 2.0 / uRes;
  gl_Position = vec4(pos, 0.0, 1.0);
  vSide = aT.y;
  vLevel = s;
}`;

export const WAVE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uAlpha;
in float vSide;
in float vLevel;
${LIGHT_OUT}
void main(){
  float edge = 1.0 - vSide * vSide;
  edge *= edge;
  emit(mix(uColor, uHot, clamp(vLevel * 1.4, 0.0, 1.0)) * edge * uAlpha * (0.55 + 0.9 * vLevel));
}`;
