import { useEffect, useRef } from 'react';
import { useAppStore } from '../lib/store';
import { getPlayingAudio } from '../lib/tts';
import { tapMediaElement, tapStream, type SignalTap } from './audio';
import { useJarvisStore, type CoreSignal, type CoreState, type CoreView } from './state';
import { useCoreView } from './useCore';

/*
 * The core is drawn in a 400 x 400 unit space:
 *   r 188     outer scale (static)
 *   r 156+    dial ticks: voice spectrum, or the token cursor while text streams
 *   r 132-142 aperture: six segments that turn while thinking, step amber while executing
 *   r 92      inner trace: live waveform of the microphone or the voice
 * Static layers are SVG. The aperture is its own element so its rotation runs
 * on the compositor. One canvas draws the live signal and only animates while
 * a live signal exists.
 */

const UNIT = 400;
const C = UNIT / 2;
const TICKS = 120;
const TICK_R = 156;
const WAVE_R = 92;
const WAVE_POINTS = 128;
const TOKEN_TRAIL = 22;

function arcPath(r: number, startDeg: number, endDeg: number): string {
  const rad = (d: number) => ((d - 90) * Math.PI) / 180;
  const x1 = C + r * Math.cos(rad(startDeg));
  const y1 = C + r * Math.sin(rad(startDeg));
  const x2 = C + r * Math.cos(rad(endDeg));
  const y2 = C + r * Math.sin(rad(endDeg));
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

const APERTURE = Array.from({ length: 6 }, (_, i) => arcPath(137, i * 60 + 8, i * 60 + 52));
const SCALE_MARKS = Array.from({ length: 24 }, (_, i) => {
  const a = ((i * 15 - 90) * Math.PI) / 180;
  const major = i % 6 === 0;
  const r1 = 188;
  const r2 = major ? 178 : 183;
  return {
    x1: C + r1 * Math.cos(a),
    y1: C + r1 * Math.sin(a),
    x2: C + r2 * Math.cos(a),
    y2: C + r2 * Math.sin(a),
    major,
  };
});

interface Frame {
  ink: string;
  dim: string;
  spectrum: Uint8Array | null;
  wave: Float32Array | null;
  level: number;
  tokenCursor: number;
  tokenEnergy: number;
  tokens: boolean;
}

function spectrumAt(spectrum: Uint8Array, k: number, half: number): number {
  // Log-spaced bins from ~90 Hz to ~10 kHz, mirrored left/right.
  const lo = 2;
  const hi = Math.floor(spectrum.length * 0.45);
  const bin = Math.round(lo * Math.pow(hi / lo, k / (half - 1)));
  return spectrum[Math.min(spectrum.length - 1, bin)] / 255;
}

function draw(ctx: CanvasRenderingContext2D, px: number, f: Frame): void {
  const s = px / UNIT;
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.clearRect(0, 0, UNIT, UNIT);
  ctx.lineCap = 'round';

  // Dial ticks
  const half = TICKS / 2;
  for (let i = 0; i < TICKS; i++) {
    const a = (i / TICKS) * Math.PI * 2 - Math.PI / 2;
    let v = 0;
    if (f.spectrum) {
      const k = i < half ? i : TICKS - 1 - i;
      v = spectrumAt(f.spectrum, k, half);
    } else if (f.tokens) {
      const behind = (f.tokenCursor - i + TICKS * 1000) % TICKS;
      if (behind < TOKEN_TRAIL) v = (1 - behind / TOKEN_TRAIL) * (0.35 + 0.65 * f.tokenEnergy);
    }
    const len = 4 + v * 26;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    ctx.strokeStyle = v > 0.02 ? f.ink : f.dim;
    ctx.globalAlpha = v > 0.02 ? 0.3 + v * 0.7 : 1;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(C + TICK_R * cos, C + TICK_R * sin);
    ctx.lineTo(C + (TICK_R + len) * cos, C + (TICK_R + len) * sin);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Inner trace
  ctx.strokeStyle = f.ink;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  if (f.wave) {
    const step = f.wave.length / WAVE_POINTS;
    for (let j = 0; j <= WAVE_POINTS; j++) {
      const sample = f.wave[Math.floor((j % WAVE_POINTS) * step)] || 0;
      const r = WAVE_R + Math.max(-1, Math.min(1, sample * 2.2)) * 22;
      const a = (j / WAVE_POINTS) * Math.PI * 2 - Math.PI / 2;
      const x = C + r * Math.cos(a);
      const y = C + r * Math.sin(a);
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.globalAlpha = 0.55 + f.level * 0.45;
  } else {
    const r = WAVE_R + (f.tokens ? f.tokenEnergy * 7 : 0);
    ctx.arc(C, C, r, 0, Math.PI * 2);
    ctx.globalAlpha = f.tokens ? 0.4 + f.tokenEnergy * 0.6 : 0.35;
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function useSignalCanvas(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  rootRef: React.RefObject<HTMLDivElement | null>,
  state: CoreState,
  signal: CoreSignal,
) {
  const micStream = useJarvisStore((s) => s.micStream);

  useEffect(() => {
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const css = getComputedStyle(root);
    const ink = css.getPropertyValue('--core-ink').trim() || '#5fe3ff';
    const dim = css.getPropertyValue('--core-dim').trim() || 'rgba(95,227,255,0.18)';

    let px = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.round(canvas.clientWidth * dpr);
      if (size > 0 && size !== px) {
        px = size;
        canvas.width = size;
        canvas.height = size;
      }
    };
    resize();

    let tap: SignalTap | null = null;
    if (signal === 'mic' && micStream) tap = tapStream(micStream);
    if (signal === 'voice') {
      const el = getPlayingAudio();
      if (el) tap = tapMediaElement(el);
    }

    const frame: Frame = {
      ink,
      dim,
      spectrum: tap ? new Uint8Array(tap.bins) : null,
      wave: tap ? new Float32Array(tap.samples) : null,
      level: 0,
      tokenCursor: 0,
      tokenEnergy: 0,
      tokens: signal === 'tokens',
    };

    let raf = 0;
    let running = false;

    const tick = () => {
      if (tap && frame.spectrum && frame.wave) {
        tap.spectrum(frame.spectrum);
        tap.waveform(frame.wave);
        frame.level = tap.level();
      }
      if (frame.tokens) frame.tokenEnergy *= 0.93;
      draw(ctx, px, frame);
      // Token mode idles once the stream goes quiet; a new token restarts it.
      if (!tap && frame.tokens && frame.tokenEnergy < 0.01) {
        running = false;
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(tick);
    };

    let unsubTokens: (() => void) | null = null;
    if (frame.tokens) {
      unsubTokens = useAppStore.subscribe((s, prev) => {
        const delta = s.streamState.content.length - prev.streamState.content.length;
        if (delta <= 0) return;
        frame.tokenEnergy = Math.min(1, frame.tokenEnergy + delta / 48);
        frame.tokenCursor = (frame.tokenCursor + Math.max(1, Math.round(delta / 4))) % TICKS;
        start();
      });
    }

    if (tap) start();
    else draw(ctx, px, frame); // static frame, no loop

    const ro = new ResizeObserver(() => {
      resize();
      if (!running) draw(ctx, px, frame);
    });
    ro.observe(canvas);

    return () => {
      cancelAnimationFrame(raf);
      running = false;
      ro.disconnect();
      unsubTokens?.();
      tap?.dispose();
    };
  }, [canvasRef, rootRef, state, signal, micStream]);
}

function useElapsedSeconds(): number | null {
  return useAppStore((s) =>
    s.streamState.isStreaming ? Math.floor(s.streamState.elapsedMs / 1000) : null,
  );
}

export function CoreGraphic({ view, className = '' }: { view: CoreView; className?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useSignalCanvas(canvasRef, rootRef, view.state, view.signal);

  return (
    <div ref={rootRef} className={`jv-core ${className}`} data-state={view.state} aria-hidden="true">
      <svg className="jv-core__layer" viewBox={`0 0 ${UNIT} ${UNIT}`}>
        <circle className="jv-core__halo" cx={C} cy={C} r={170} />
        <circle className="jv-core__scale" cx={C} cy={C} r={188} />
        {SCALE_MARKS.map((m, i) => (
          <line
            key={i}
            className={m.major ? 'jv-core__mark jv-core__mark--major' : 'jv-core__mark'}
            x1={m.x1}
            y1={m.y1}
            x2={m.x2}
            y2={m.y2}
          />
        ))}
        <circle className="jv-core__inner" cx={C} cy={C} r={116} />
        <circle className="jv-core__lens" cx={C} cy={C} r={6} />
      </svg>
      <svg className="jv-core__layer jv-core__aperture" viewBox={`0 0 ${UNIT} ${UNIT}`}>
        {APERTURE.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </svg>
      <canvas ref={canvasRef} className="jv-core__layer jv-core__signal" />
      <span key={view.state} className="jv-core__flare" />
    </div>
  );
}

/** The core with its readout. `docked` puts the readout beside a small core. */
export function Core({ docked = false }: { docked?: boolean }) {
  const view = useCoreView();
  const elapsed = useElapsedSeconds();
  const showElapsed = elapsed !== null && (view.state === 'thinking' || view.state === 'executing' || view.state === 'speaking');

  return (
    <div className={`jv-core-unit ${docked ? 'jv-core-unit--docked' : ''}`} data-state={view.state}>
      <CoreGraphic view={view} />
      <div className="jv-core-readout" role="status" aria-live="polite">
        <span className="jv-core-readout__label">{view.label}</span>
        <span className="jv-core-readout__detail" title={view.detail}>
          {view.detail}
          {showElapsed && <span className="jv-core-readout__time">{elapsed} s</span>}
        </span>
      </div>
    </div>
  );
}
