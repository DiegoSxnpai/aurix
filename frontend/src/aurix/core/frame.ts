import type { CoreParams } from './params';

/** Everything a renderer needs to draw one frame of the Core. */
export interface CoreFrame {
  params: CoreParams;
  /** Integrated phases, so speed changes never make the motion jump. */
  phase: { swirl: number; breath: number; noise: number; arc: number; wobble: number };
  /** Smoothed live level of the state's signal, 0..1. */
  level: number;
  /** Error flare impulse, 1 on entering the error state, decaying to 0. */
  flare: number;
  /** Live spectrum, SPECTRUM_BINS values 0..1. */
  spectrum: Float32Array;
  /** Highlighted arcs (one per running tool). */
  activeArcs: number;
}

export interface CoreRenderer {
  readonly kind: 'webgl2' | 'canvas2d';
  readonly particles: number;
  /** Size in CSS pixels and the device-pixel ratio to render at. */
  resize(width: number, height: number, dpr: number): void;
  render(frame: CoreFrame): void;
  dispose(): void;
}

/** Layout shared by both renderers, in shell radii. */
export const LAYOUT = {
  /** Shell radius as a fraction of the smaller canvas side. */
  shellFraction: 0.25,
  cameraDistance: 5,
  waveRadius: 1.24,
  pitch: 0.34,
  arcs: [
    { radius: 1.34, tilt: 1.05, offset: 0.0, length: 2.3, speed: 1.0, precession: 0.21 },
    { radius: 1.42, tilt: -0.75, offset: 2.1, length: 1.6, speed: -1.35, precession: -0.17 },
    { radius: 1.5, tilt: 0.42, offset: 4.0, length: 1.25, speed: 0.8, precession: 0.29 },
    { radius: 1.27, tilt: -1.3, offset: 1.1, length: 1.0, speed: 1.7, precession: -0.12 },
  ],
} as const;

/** Shell radius this frame: breathing plus the live level. */
export function shellRadius(frame: CoreFrame): number {
  const { params, phase, level } = frame;
  return 1 + params.breath * Math.sin(phase.breath) + params.swell * level;
}

/** Light-core pulse this frame. */
export function corePulse(frame: CoreFrame): number {
  const { params, phase, level } = frame;
  return params.breath * 0.8 * Math.sin(phase.breath + 0.6) + level * (0.12 + params.swell * 0.6);
}

/** Outward scatter this frame (steady part plus the decaying flare). */
export function scatterAmount(frame: CoreFrame): number {
  return frame.params.scatter * 0.35 + frame.flare * 0.55;
}

/** Column-major 3×3 rotation for an arc's plane. */
export function arcBasis(index: number, frame: CoreFrame, out: Float32Array): Float32Array {
  const arc = LAYOUT.arcs[index];
  const tilt = arc.tilt * (0.35 + 0.65 * frame.params.arcSpread);
  const yaw = arc.offset + frame.phase.arc * arc.precession;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(LAYOUT.pitch);
  const sp = Math.sin(LAYOUT.pitch);
  // R = Rx(pitch) · Ry(yaw) · Rx(tilt + π/2): the arc plane starts horizontal.
  const t2 = tilt + Math.PI / 2;
  const c2 = Math.cos(t2);
  const s2 = Math.sin(t2);
  // Rx(t2)
  const a = [1, 0, 0, 0, c2, s2, 0, -s2, c2];
  // Ry(yaw)
  const b = [cy, 0, -sy, 0, 1, 0, sy, 0, cy];
  // Rx(pitch)
  const c = [1, 0, 0, 0, cp, sp, 0, -sp, cp];
  const ba = mul3(b, a);
  const m = mul3(c, ba);
  out.set(m);
  return out;
}

/** Column-major scene rotation: a fixed pitch so the shell is seen from slightly above. */
export function sceneRotation(out: Float32Array): Float32Array {
  const cp = Math.cos(LAYOUT.pitch);
  const sp = Math.sin(LAYOUT.pitch);
  out.set([1, 0, 0, 0, cp, sp, 0, -sp, cp]);
  return out;
}

/** Column-major 3×3 multiply: a · b. */
function mul3(a: number[], b: number[]): number[] {
  const o = new Array<number>(9);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      o[col * 3 + row] =
        a[0 * 3 + row] * b[col * 3 + 0] + a[1 * 3 + row] * b[col * 3 + 1] + a[2 * 3 + row] * b[col * 3 + 2];
    }
  }
  return o;
}

/** Apply a column-major 3×3 matrix to a vector. */
export function apply3(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
}

/** Deterministic particle seeds: unit directions plus a random 0..1 per particle. */
export function particleSeeds(count: number, seed = 1337): Float32Array {
  const out = new Float32Array(count * 4);
  let s = seed >>> 0;
  const rand = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    // Uniform on the sphere.
    const z = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    out[i * 4] = r * Math.cos(a);
    out[i * 4 + 1] = z;
    out[i * 4 + 2] = r * Math.sin(a);
    out[i * 4 + 3] = rand();
  }
  return out;
}

function sampleSpectrum(spec: ArrayLike<number>, u: number): number {
  const f = Math.min(1, Math.max(0, u)) * (spec.length - 1);
  const i = Math.floor(f);
  const j = Math.min(i + 1, spec.length - 1);
  return spec[i] + (spec[j] - spec[i]) * (f - i);
}

/**
 * The wave ring's displacement at band position `u` (0 = lowest band): a small
 * blur over neighbouring bands plus a tilt towards higher bands. Same formula
 * as `shaped()` in the WebGL wave shader.
 */
export function shapedSpectrum(spec: ArrayLike<number>, u: number): number {
  if (spec.length === 0) return 0;
  const d = 1.6 / 63;
  const s =
    sampleSpectrum(spec, u) * 0.28 +
    (sampleSpectrum(spec, u - d) + sampleSpectrum(spec, u + d)) * 0.2 +
    (sampleSpectrum(spec, u - 2 * d) + sampleSpectrum(spec, u + 2 * d)) * 0.11 +
    (sampleSpectrum(spec, u - 3 * d) + sampleSpectrum(spec, u + 3 * d)) * 0.05;
  return Math.min(1, Math.max(0, s * (0.75 + 0.95 * u)));
}
