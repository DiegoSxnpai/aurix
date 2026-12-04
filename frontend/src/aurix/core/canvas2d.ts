import {
  apply3,
  arcBasis,
  corePulse,
  LAYOUT,
  particleSeeds,
  sceneRotation,
  scatterAmount,
  shapedSpectrum,
  shellRadius,
  type CoreFrame,
  type CoreRenderer,
} from './frame';
import type { RGB } from './params';

function rgba(c: RGB, a: number): string {
  const f = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgba(${f(c[0])},${f(c[1])},${f(c[2])},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

/**
 * The Core drawn with Canvas2D, for machines without WebGL2. Same states and
 * signals as the WebGL renderer, with fewer particles and no noise field.
 */
export class Canvas2DCoreRenderer implements CoreRenderer {
  readonly kind = 'canvas2d' as const;
  readonly particles: number;
  private ctx: CanvasRenderingContext2D;
  private seeds: Float32Array;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private rot = new Float32Array(9);
  private basis = new Float32Array(9);

  constructor(canvas: HTMLCanvasElement, particleCount: number) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D is not available');
    this.ctx = ctx;
    this.particles = Math.min(particleCount, 900);
    this.seeds = particleSeeds(this.particles);
  }

  resize(width: number, height: number, dpr: number): void {
    const canvas = this.ctx.canvas;
    this.width = Math.max(1, Math.round(width * dpr));
    this.height = Math.max(1, Math.round(height * dpr));
    this.dpr = dpr;
    if (canvas.width !== this.width) canvas.width = this.width;
    if (canvas.height !== this.height) canvas.height = this.height;
  }

  render(frame: CoreFrame): void {
    const { ctx } = this;
    const { params, phase } = frame;
    const w = this.width;
    const h = this.height;
    const cx = w / 2;
    const cy = h / 2;
    const unit = Math.min(w, h) * LAYOUT.shellFraction;
    const cam = LAYOUT.cameraDistance;
    const radius = shellRadius(frame);
    const project = (x: number, y: number, z: number): [number, number, number] => {
      const p = cam / (cam - z);
      return [cx + x * p * unit, cy - y * p * unit, p];
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    // Light core and halo.
    const rc = params.coreRadius * (1 + corePulse(frame)) * unit;
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, rc * 4.2);
    halo.addColorStop(0, rgba(params.primary, 0.75 * params.coreIntensity));
    halo.addColorStop(0.25, rgba(params.primary, 0.32 * params.coreIntensity));
    halo.addColorStop(0.6, rgba(params.secondary, 0.06 * params.coreIntensity));
    halo.addColorStop(1, rgba(params.secondary, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(cx - rc * 4.2, cy - rc * 4.2, rc * 8.4, rc * 8.4);
    const body = ctx.createRadialGradient(cx, cy, 0, cx, cy, rc);
    const hot: RGB = [
      params.primary[0] * 0.4 + 0.6,
      params.primary[1] * 0.4 + 0.6,
      params.primary[2] * 0.4 + 0.6,
    ];
    body.addColorStop(0, rgba(hot, params.coreIntensity));
    body.addColorStop(0.7, rgba(params.primary, 0.55 * params.coreIntensity));
    body.addColorStop(1, rgba(params.primary, 0));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(cx, cy, rc, 0, Math.PI * 2);
    ctx.fill();

    // Wave ring.
    if (params.waveAlpha > 0.01) {
      const steps = 128;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const th = t * Math.PI * 2;
        const x = Math.abs(t * 2 - 1);
        const s = shapedSpectrum(frame.spectrum, 1 - x);
        const r = (LAYOUT.waveRadius + params.waveAmp * s * 0.34) * unit;
        const px = cx + Math.sin(th) * r;
        const py = cy - Math.cos(th) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = rgba(params.primary, params.waveAlpha * 0.8);
      ctx.lineWidth = 1.2 * this.dpr;
      ctx.stroke();
    }

    // Arcs: short segments with a fading tail.
    LAYOUT.arcs.forEach((arc, i) => {
      const active = i < frame.activeArcs;
      const alpha = active ? 1 : params.arcAlpha * (i < 2 ? 1 : 0.6);
      if (alpha < 0.01) return;
      const m = arcBasis(i, frame, this.basis);
      const r = arc.radius * (0.92 + 0.08 * radius);
      const start = arc.offset + phase.arc * arc.speed;
      const len = active ? arc.length * 1.2 : arc.length;
      const steps = 36;
      ctx.lineWidth = (active ? 2.1 : 1.15) * this.dpr;
      let prev: [number, number, number] | null = null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const a = start + t * len;
        const [x, y, z] = apply3(m, Math.cos(a) * r, Math.sin(a) * r, 0);
        const pt = project(x, y, z);
        if (prev) {
          const depth = Math.max(0, Math.min(1, z * 0.5 + 0.5));
          ctx.strokeStyle = rgba(active ? [0.55, 1, 0.96] : params.primary, alpha * Math.pow(t, 1.6) * (0.3 + 0.7 * depth));
          ctx.beginPath();
          ctx.moveTo(prev[0], prev[1]);
          ctx.lineTo(pt[0], pt[1]);
          ctx.stroke();
        }
        prev = pt;
      }
    });

    // Particles.
    const rot = sceneRotation(this.rot);
    const scatter = scatterAmount(frame);
    const size = 1.6 * this.dpr;
    for (let i = 0; i < this.particles; i++) {
      const o = i * 4;
      const r0 = this.seeds[o + 3];
      const h1 = (r0 * 7.31) % 1;
      const h2 = (r0 * 13.17) % 1;
      const h3 = (r0 * 3.71) % 1;
      let x = this.seeds[o];
      const y = this.seeds[o + 1];
      let z = this.seeds[o + 2];
      const ang = phase.swirl * (0.35 + 0.95 * h1) * (1.15 - 0.5 * Math.abs(y));
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const nx = c * x + s * z;
      z = -s * x + c * z;
      x = nx;
      let rad = radius * (0.8 + 0.36 * h2);
      rad *= 1 - params.inward * (0.2 + 0.75 * h3);
      rad += scatter * (0.25 + 1.2 * h1 * h2);
      const [px, py, pz] = apply3(rot, x * rad, y * rad, z * rad);
      const [sx, sy, p] = project(px, py, pz);
      const depth = Math.max(0, Math.min(1, pz * 0.45 + 0.5));
      const color = h2 > 0.6 ? params.secondary : params.primary;
      ctx.fillStyle = rgba(color, params.particleBrightness * (0.18 + 0.82 * depth) * (0.35 + 0.65 * h1));
      const d = size * p * (0.6 + h3);
      ctx.fillRect(sx - d / 2, sy - d / 2, d, d);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  dispose(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }
}
