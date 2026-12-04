import type { CoreState, CoreSignal } from '../state/core';
import {
  channelLevel,
  channelSpectrum,
  SPECTRUM_BINS,
  tokenLevel,
} from '../state/signals';
import type { CoreFrame, CoreRenderer } from './frame';
import {
  approach,
  cloneParams,
  frameBudget,
  QUALITY,
  targetFor,
  type CoreParams,
  type EffectsLevel,
} from './params';
import { WebGLCoreRenderer } from './webgl';
import { Canvas2DCoreRenderer } from './canvas2d';

export interface CoreInputState {
  state: CoreState;
  signal: CoreSignal;
  runningTools: number;
}

export interface CoreStats {
  renderer: 'webgl2' | 'canvas2d' | 'none';
  particles: number;
  /** Frames drawn in the last second. */
  fps: number;
  /** Average CPU time spent preparing and submitting a frame, in ms. */
  frameMs: number;
  /** Frame-rate cap in force. */
  cap: number;
  running: boolean;
  state: CoreState;
}

/** Smooth a level: fast attack, slower release, like a VU meter. */
export function smoothLevel(current: number, input: number, dt: number): number {
  const rate = input > current ? 18 : 5;
  const k = 1 - Math.exp(-dt * rate);
  return current + (input - current) * k;
}

/** The level the Core follows in this state, from the state's live signal. */
export function readSignal(signal: CoreSignal, now: number): number {
  switch (signal) {
    case 'mic':
      return channelLevel('input');
    case 'voice':
      return channelLevel('output');
    case 'tokens':
      return tokenLevel(now) * 0.65;
    default:
      return 0;
  }
}

function createRenderer(canvas: HTMLCanvasElement, effects: EffectsLevel): CoreRenderer | null {
  const q = QUALITY[effects];
  try {
    return new WebGLCoreRenderer(canvas, q.particles, q.waveSegments);
  } catch (err) {
    console.warn('[AURIX] WebGL2 Core unavailable, using Canvas2D:', err);
  }
  try {
    return new Canvas2DCoreRenderer(canvas, q.particles);
  } catch {
    return null;
  }
}

/**
 * Owns the canvas, the renderer and the frame loop.
 *
 * - The loop runs only while the page is visible and the Core is on screen.
 * - Each state has a frame-rate cap (idle 30 fps); Settings can lower it.
 * - With reduced motion the Core draws one still frame per state change.
 */
export class CoreDriver {
  private renderer: CoreRenderer | null;
  private canvas: HTMLCanvasElement;
  private effects: EffectsLevel;
  private input: CoreInputState = { state: 'idle', signal: null, runningTools: 0 };
  private params: CoreParams;
  private target = targetFor('idle');
  private frame: CoreFrame;
  private raf = 0;
  private last = 0;
  private lastDrawn = 0;
  private visible = true;
  private onScreen = true;
  private reducedMotion = false;
  private disposed = false;
  private stillPending = true;
  private fpsCount = 0;
  private fpsStamp = 0;
  private costSum = 0;
  private costCount = 0;
  readonly stats: CoreStats;

  constructor(canvas: HTMLCanvasElement, effects: EffectsLevel) {
    this.canvas = canvas;
    this.effects = effects;
    this.renderer = createRenderer(canvas, effects);
    this.params = cloneParams(this.target.params);
    this.frame = {
      params: this.params,
      phase: { swirl: 0, breath: 0, noise: 0, arc: 0, wobble: 0 },
      level: 0,
      flare: 0,
      spectrum: new Float32Array(SPECTRUM_BINS),
      activeArcs: 0,
    };
    this.stats = {
      renderer: this.renderer?.kind ?? 'none',
      particles: this.renderer?.particles ?? 0,
      fps: 0,
      frameMs: 0,
      cap: 0,
      running: false,
      state: 'idle',
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.stop();
  };

  private onContextRestored = () => {
    this.renderer = createRenderer(this.canvas, this.effects);
    this.stats.renderer = this.renderer?.kind ?? 'none';
    this.stillPending = true;
    this.resizeToCanvas();
    this.kick();
  };

  private resizeToCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.resize(rect.width, rect.height);
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, QUALITY[this.effects].maxDpr);
    this.renderer?.resize(width, height, dpr);
    this.stillPending = true;
    this.kick();
  }

  setInput(input: CoreInputState): void {
    const enteringError = input.state === 'error' && this.input.state !== 'error';
    this.input = input;
    this.target = targetFor(input.state, input.runningTools);
    this.frame.activeArcs = this.target.activeArcs;
    if (enteringError) this.frame.flare = 1;
    this.stats.state = input.state;
    this.stillPending = true;
    this.kick();
  }

  setVisibility(pageVisible: boolean, onScreen: boolean): void {
    this.visible = pageVisible;
    this.onScreen = onScreen;
    if (this.shouldRun()) this.kick();
    else this.stop();
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.stillPending = true;
    this.kick();
  }

  private shouldRun(): boolean {
    return !this.disposed && this.visible && this.onScreen && this.renderer !== null;
  }

  private kick(): void {
    if (!this.shouldRun() || this.raf) return;
    this.last = performance.now();
    this.stats.running = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.stats.running = false;
    this.stats.fps = 0;
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (!this.shouldRun()) {
      this.stop();
      return;
    }

    if (this.reducedMotion) {
      // Reduced motion: settle on the target and draw one still frame.
      if (this.stillPending) {
        Object.assign(this.params, cloneParams(this.target.params));
        this.frame.level = 0;
        this.frame.flare = 0;
        this.frame.spectrum.fill(0);
        this.draw(now);
        this.stillPending = false;
      }
      this.stats.running = false;
      this.stats.fps = 0;
      return;
    }

    const cap = frameBudget(this.target.fpsCap, QUALITY[this.effects]);
    this.stats.cap = cap;
    const minInterval = 1000 / cap;
    // Allow 2 ms of jitter so a 60 Hz display is not halved by the cap.
    if (now - this.lastDrawn >= minInterval - 2) {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.lastDrawn = now;
      this.step(dt, now);
      this.draw(now);
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private step(dt: number, now: number): void {
    const { params, frame } = this;
    approach(params, this.target.params, dt);
    const raw = readSignal(this.input.signal, now);
    frame.level = smoothLevel(frame.level, raw, dt);
    frame.flare = Math.max(0, frame.flare - dt * 0.9);
    const channel = this.input.signal === 'mic' ? 'input' : this.input.signal === 'voice' ? 'output' : null;
    if (channel) {
      channelSpectrum(channel, frame.spectrum);
    } else if (this.input.signal === 'tokens') {
      // Text has no spectrum: the ring breathes with the token envelope instead.
      const lvl = frame.level;
      for (let i = 0; i < frame.spectrum.length; i++) {
        const target = lvl * (0.35 + 0.65 * Math.abs(Math.sin(i * 0.37 + frame.phase.wobble * 0.5)));
        frame.spectrum[i] += (target - frame.spectrum[i]) * 0.25;
      }
    } else {
      for (let i = 0; i < frame.spectrum.length; i++) frame.spectrum[i] *= Math.exp(-dt * 6);
    }
    const p = frame.phase;
    p.swirl += params.swirl * dt;
    p.breath += params.breathRate * Math.PI * 2 * dt;
    p.noise += (0.08 + params.turbulence * 0.5 + frame.level * 0.6) * dt;
    p.arc += params.arcSpeed * dt;
    p.wobble += dt * 1.3;
  }

  private draw(now: number): void {
    if (!this.renderer) return;
    const t0 = performance.now();
    this.renderer.render(this.frame);
    this.costSum += performance.now() - t0;
    this.costCount++;
    this.fpsCount++;
    if (now - this.fpsStamp >= 1000) {
      this.stats.fps = Math.round((this.fpsCount * 1000) / (now - this.fpsStamp || 1000));
      this.stats.frameMs = this.costCount ? this.costSum / this.costCount : 0;
      this.fpsCount = 0;
      this.costSum = 0;
      this.costCount = 0;
      this.fpsStamp = now;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer?.dispose();
    this.renderer = null;
  }
}
