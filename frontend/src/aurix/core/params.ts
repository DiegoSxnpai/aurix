import type { CoreState } from '../state/core';

/**
 * What the Core looks like in each state, as numbers the renderers read.
 *
 * The renderers never pick a look themselves: `targetParams` maps the derived
 * state (plus the live signal levels) to a target, and `approach` eases the
 * current look towards it every frame, so every change of state is a smooth
 * transition rather than a cut.
 */

export type RGB = [number, number, number];

export interface CoreParams {
  /** Colour of the light core and the inner particles. */
  primary: RGB;
  /** Colour of the outer particles and the arcs' far side. */
  secondary: RGB;
  /** Brightness of the light core, 0..2. */
  coreIntensity: number;
  /** Radius of the light core relative to the shell. */
  coreRadius: number;
  /** Breathing: amplitude and rate (Hz). */
  breath: number;
  breathRate: number;
  /** How far the shell grows with the live level. */
  swell: number;
  /** Noise displacement of the particle shell. */
  turbulence: number;
  /** Tangential speed of the particles (radians per second). */
  swirl: number;
  /** 0 = on the shell, 1 = pulled towards the centre. */
  inward: number;
  /** Outward scatter (error flare). */
  scatter: number;
  /** Particle brightness. */
  particleBrightness: number;
  /** Arc angular speed (radians per second) and visibility. */
  arcSpeed: number;
  arcAlpha: number;
  /** How far the arcs' planes tilt apart (0 = stacked, 1 = interleaved). */
  arcSpread: number;
  /** How strongly the live spectrum moves the wave ring, and its visibility. */
  waveAmp: number;
  waveAlpha: number;
}

export interface CoreTarget {
  params: CoreParams;
  /** Highest frame rate this state needs. */
  fpsCap: number;
  /** Number of highlighted arc segments (one per running tool). */
  activeArcs: number;
}

export const AURIX_CYAN: RGB = [0.243, 0.902, 0.851]; // #3EE6D9
export const AURIX_VIOLET: RGB = [0.557, 0.482, 1.0]; // #8E7BFF
export const AURIX_FAULT: RGB = [1.0, 0.431, 0.498]; // #FF6E7F
const PALE_CYAN: RGB = [0.62, 0.96, 0.95];
const DEEP_BLUE: RGB = [0.26, 0.47, 0.98];

const BASE: CoreParams = {
  primary: AURIX_CYAN,
  secondary: AURIX_VIOLET,
  coreIntensity: 0.85,
  coreRadius: 0.32,
  breath: 0.06,
  breathRate: 0.18,
  swell: 0,
  turbulence: 0.12,
  swirl: 0.06,
  inward: 0,
  scatter: 0,
  particleBrightness: 0.75,
  arcSpeed: 0.12,
  arcAlpha: 0.35,
  arcSpread: 0.35,
  waveAmp: 0,
  waveAlpha: 0.12,
};

const STATE_PARAMS: Record<CoreState, Partial<CoreParams>> = {
  idle: {},
  listening: {
    primary: PALE_CYAN,
    secondary: AURIX_CYAN,
    coreIntensity: 1.0,
    breath: 0.02,
    swell: 0.34,
    turbulence: 0.18,
    swirl: 0.1,
    particleBrightness: 0.95,
    arcSpeed: 0.2,
    arcAlpha: 0.45,
    waveAmp: 1,
    waveAlpha: 0.85,
  },
  thinking: {
    primary: [0.45, 0.72, 1.0],
    secondary: AURIX_VIOLET,
    coreIntensity: 0.95,
    coreRadius: 0.27,
    breath: 0.03,
    breathRate: 0.6,
    turbulence: 0.22,
    swirl: 0.75,
    inward: 0.38,
    particleBrightness: 0.9,
    arcSpeed: 1.3,
    arcAlpha: 0.75,
    arcSpread: 1,
    waveAlpha: 0.05,
  },
  speaking: {
    primary: AURIX_CYAN,
    secondary: DEEP_BLUE,
    coreIntensity: 1.15,
    breath: 0.015,
    swell: 0.16,
    turbulence: 0.14,
    swirl: 0.18,
    particleBrightness: 1.0,
    arcSpeed: 0.35,
    arcAlpha: 0.5,
    arcSpread: 0.55,
    waveAmp: 1,
    waveAlpha: 0.9,
  },
  executing: {
    primary: AURIX_CYAN,
    secondary: AURIX_VIOLET,
    coreIntensity: 0.95,
    turbulence: 0.15,
    swirl: 0.35,
    inward: 0.12,
    particleBrightness: 0.9,
    arcSpeed: 0.9,
    arcAlpha: 0.95,
    arcSpread: 0.75,
    waveAlpha: 0.06,
  },
  error: {
    primary: AURIX_FAULT,
    secondary: [0.55, 0.32, 0.42],
    coreIntensity: 0.7,
    breath: 0.04,
    breathRate: 0.35,
    turbulence: 0.3,
    swirl: 0.04,
    scatter: 0.22,
    particleBrightness: 0.6,
    arcSpeed: 0.05,
    arcAlpha: 0.2,
    arcSpread: 0.2,
    waveAlpha: 0.04,
  },
};

/** Frame-rate needs per state: idle and error are slow, everything live runs at 60. */
const FPS_CAP: Record<CoreState, number> = {
  idle: 30,
  listening: 60,
  thinking: 60,
  speaking: 60,
  executing: 60,
  error: 30,
};

export function targetFor(state: CoreState, runningTools = 0): CoreTarget {
  return {
    params: { ...BASE, ...STATE_PARAMS[state] },
    fpsCap: FPS_CAP[state],
    activeArcs: state === 'executing' ? Math.max(1, Math.min(4, runningTools)) : 0,
  };
}

export function cloneParams(p: CoreParams): CoreParams {
  return { ...p, primary: [...p.primary] as RGB, secondary: [...p.secondary] as RGB };
}

const SCALAR_KEYS = (Object.keys(BASE) as (keyof CoreParams)[]).filter(
  (k) => k !== 'primary' && k !== 'secondary',
) as Exclude<keyof CoreParams, 'primary' | 'secondary'>[];

/**
 * Ease `current` towards `target` in place. `rate` is per second: after
 * 1/rate seconds about 63 % of the distance is covered, independent of the
 * frame rate.
 */
export function approach(current: CoreParams, target: CoreParams, dt: number, rate = 3.2): CoreParams {
  const k = 1 - Math.exp(-Math.max(0, dt) * rate);
  for (const key of SCALAR_KEYS) {
    current[key] += (target[key] - current[key]) * k;
  }
  for (let i = 0; i < 3; i++) {
    current.primary[i] += (target.primary[i] - current.primary[i]) * k;
    current.secondary[i] += (target.secondary[i] - current.secondary[i]) * k;
  }
  return current;
}

/** Effects levels the user can choose in Settings → Appearance. */
export type EffectsLevel = 'full' | 'balanced' | 'minimal';

export interface QualityProfile {
  particles: number;
  /** Highest device-pixel ratio the canvas renders at. */
  maxDpr: number;
  /** Overall frame-rate ceiling (states may ask for less). */
  maxFps: number;
  waveSegments: number;
}

export const QUALITY: Record<EffectsLevel, QualityProfile> = {
  full: { particles: 6000, maxDpr: 2, maxFps: 60, waveSegments: 256 },
  balanced: { particles: 3200, maxDpr: 1.5, maxFps: 60, waveSegments: 192 },
  // Minimal also draws at three quarters of the window's resolution: the light
  // core is a full-window pass, so its cost follows pixels, not particles.
  minimal: { particles: 1200, maxDpr: 0.75, maxFps: 30, waveSegments: 128 },
};

/** The frame rate the loop should hold right now. */
export function frameBudget(stateCap: number, quality: QualityProfile): number {
  return Math.min(stateCap, quality.maxFps);
}
