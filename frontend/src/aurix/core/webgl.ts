import {
  ARC_FS,
  ARC_VS,
  CORE_FS,
  FULLSCREEN_VS,
  PARTICLE_FS,
  PARTICLE_VS,
  WAVE_FS,
  WAVE_VS,
} from './shaders';
import {
  arcBasis,
  corePulse,
  LAYOUT,
  particleSeeds,
  sceneRotation,
  scatterAmount,
  shellRadius,
  type CoreFrame,
  type CoreRenderer,
} from './frame';
import { SPECTRUM_BINS } from '../state/signals';

const ARC_SEGMENTS = 96;

type Uniforms = Record<string, WebGLUniformLocation | null>;

interface Program {
  program: WebGLProgram;
  u: Uniforms;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string, names: string[]): Program {
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create program');
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(program, v);
  gl.attachShader(program, f);
  gl.linkProgram(program);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Program link failed: ${gl.getProgramInfoLog(program)}`);
  }
  const u: Uniforms = {};
  for (const name of names) u[name] = gl.getUniformLocation(program, name);
  return { program, u };
}

/**
 * A triangle strip of (t, side) pairs from t = 0 to t = 1, two vertices per
 * step. For the ring, t = 1 lands on t = 0, which closes it.
 */
function stripGeometry(steps: number): Float32Array {
  const out = new Float32Array((steps + 1) * 4);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    out.set([t, -1, t, 1], i * 4);
  }
  return out;
}

/**
 * The AURIX Core drawn with WebGL2. Throws from the constructor when WebGL2 is
 * unavailable or a shader fails, so the caller can fall back to Canvas2D.
 */
export class WebGLCoreRenderer implements CoreRenderer {
  readonly kind = 'webgl2' as const;
  readonly particles: number;
  private gl: WebGL2RenderingContext;
  private core: Program;
  private points: Program;
  private arc: Program;
  private wave: Program;
  private particleVao: WebGLVertexArrayObject;
  private arcVao: WebGLVertexArrayObject;
  private waveVao: WebGLVertexArrayObject;
  private emptyVao: WebGLVertexArrayObject;
  private buffers: WebGLBuffer[] = [];
  private waveVertices: number;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private rot = new Float32Array(9);
  private basis = new Float32Array(9);

  constructor(canvas: HTMLCanvasElement, particleCount: number, waveSegments: number) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.particles = particleCount;

    this.core = link(gl, FULLSCREEN_VS, CORE_FS, [
      'uRes', 'uUnit', 'uNoise', 'uIntensity', 'uCoreR', 'uPulse', 'uPrimary', 'uSecondary',
    ]);
    this.points = link(gl, PARTICLE_VS, PARTICLE_FS, [
      'uRot', 'uNoise', 'uSwirl', 'uTurb', 'uInward', 'uScatter', 'uRadius', 'uPointPx', 'uBright',
      'uProj', 'uCam', 'uPrimary', 'uSecondary',
    ]);
    this.arc = link(gl, ARC_VS, ARC_FS, [
      'uBasis', 'uArcR', 'uStart', 'uLen', 'uWidthPx', 'uRes', 'uProj', 'uCam', 'uColor', 'uFar', 'uAlpha',
    ]);
    this.wave = link(gl, WAVE_VS, WAVE_FS, [
      'uSpec', 'uRingR', 'uAmp', 'uWidthPx', 'uRes', 'uProj', 'uWobble', 'uColor', 'uHot', 'uAlpha',
    ]);

    this.particleVao = this.vao(particleSeeds(particleCount), 4);
    this.arcVao = this.vao(stripGeometry(ARC_SEGMENTS), 2);
    const wave = stripGeometry(waveSegments);
    this.waveVertices = wave.length / 2;
    this.waveVao = this.vao(wave, 2);
    const empty = gl.createVertexArray();
    if (!empty) throw new Error('Could not create vertex array');
    this.emptyVao = empty;

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  private vao(data: Float32Array, size: number): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    if (!vao || !buffer) throw new Error('Could not create geometry');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.buffers.push(buffer);
    return vao;
  }

  resize(width: number, height: number, dpr: number): void {
    const canvas = this.gl.canvas as HTMLCanvasElement;
    this.width = Math.max(1, Math.round(width * dpr));
    this.height = Math.max(1, Math.round(height * dpr));
    this.dpr = dpr;
    if (canvas.width !== this.width) canvas.width = this.width;
    if (canvas.height !== this.height) canvas.height = this.height;
    this.gl.viewport(0, 0, this.width, this.height);
  }

  render(frame: CoreFrame): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const { params, phase } = frame;
    const unit = Math.min(this.width, this.height) * LAYOUT.shellFraction;
    const projX = (unit * 2) / this.width;
    const projY = (unit * 2) / this.height;
    const radius = shellRadius(frame);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Light core and halo.
    gl.useProgram(this.core.program);
    gl.bindVertexArray(this.emptyVao);
    const cu = this.core.u;
    gl.uniform2f(cu.uRes, this.width, this.height);
    gl.uniform1f(cu.uUnit, unit);
    gl.uniform1f(cu.uNoise, phase.noise);
    gl.uniform1f(cu.uIntensity, params.coreIntensity);
    gl.uniform1f(cu.uCoreR, params.coreRadius);
    gl.uniform1f(cu.uPulse, corePulse(frame));
    gl.uniform3fv(cu.uPrimary, params.primary);
    gl.uniform3fv(cu.uSecondary, params.secondary);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Wave ring: a bright line and a softer echo inside it.
    if (params.waveAlpha > 0.01) {
      gl.useProgram(this.wave.program);
      gl.bindVertexArray(this.waveVao);
      const wu = this.wave.u;
      gl.uniform1fv(wu.uSpec, frame.spectrum, 0, SPECTRUM_BINS);
      gl.uniform2f(wu.uRes, this.width, this.height);
      gl.uniform2f(wu.uProj, projX, projY);
      gl.uniform1f(wu.uWobble, phase.wobble);
      gl.uniform3fv(wu.uColor, params.primary);
      gl.uniform3f(wu.uHot, 0.9, 1.0, 1.0);
      gl.uniform1f(wu.uRingR, LAYOUT.waveRadius);
      gl.uniform1f(wu.uAmp, params.waveAmp);
      gl.uniform1f(wu.uWidthPx, 1.1 * this.dpr);
      gl.uniform1f(wu.uAlpha, params.waveAlpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.waveVertices);
      gl.uniform1f(wu.uRingR, LAYOUT.waveRadius - 0.05);
      gl.uniform1f(wu.uAmp, params.waveAmp * 0.55);
      gl.uniform1f(wu.uWidthPx, 2.2 * this.dpr);
      gl.uniform1f(wu.uAlpha, params.waveAlpha * 0.28);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.waveVertices);
    }

    // 3. Orbiting arcs; the first `activeArcs` carry a running tool each.
    gl.useProgram(this.arc.program);
    gl.bindVertexArray(this.arcVao);
    const au = this.arc.u;
    gl.uniform2f(au.uRes, this.width, this.height);
    gl.uniform2f(au.uProj, projX, projY);
    gl.uniform1f(au.uCam, LAYOUT.cameraDistance);
    gl.uniform3fv(au.uFar, params.secondary);
    LAYOUT.arcs.forEach((arc, i) => {
      const active = i < frame.activeArcs;
      const alpha = active ? 1.25 : params.arcAlpha * (i < 2 ? 1 : 0.6);
      if (alpha < 0.01) return;
      gl.uniformMatrix3fv(au.uBasis, false, arcBasis(i, frame, this.basis));
      gl.uniform1f(au.uArcR, arc.radius * (0.92 + 0.08 * radius));
      gl.uniform1f(au.uStart, arc.offset + phase.arc * arc.speed);
      gl.uniform1f(au.uLen, active ? arc.length * 1.2 : arc.length);
      gl.uniform1f(au.uWidthPx, (active ? 2.1 : 1.15) * this.dpr);
      gl.uniform3fv(au.uColor, active ? [0.55, 1.0, 0.96] : params.primary);
      gl.uniform1f(au.uAlpha, alpha);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, (ARC_SEGMENTS + 1) * 2);
    });

    // 4. Particle shell.
    gl.useProgram(this.points.program);
    gl.bindVertexArray(this.particleVao);
    const pu = this.points.u;
    gl.uniformMatrix3fv(pu.uRot, false, sceneRotation(this.rot));
    gl.uniform1f(pu.uNoise, phase.noise);
    gl.uniform1f(pu.uSwirl, phase.swirl);
    gl.uniform1f(pu.uTurb, params.turbulence);
    gl.uniform1f(pu.uInward, params.inward);
    gl.uniform1f(pu.uScatter, scatterAmount(frame));
    gl.uniform1f(pu.uRadius, radius);
    gl.uniform1f(pu.uPointPx, 2.3 * this.dpr);
    gl.uniform1f(pu.uBright, params.particleBrightness);
    gl.uniform2f(pu.uProj, projX, projY);
    gl.uniform1f(pu.uCam, LAYOUT.cameraDistance);
    gl.uniform3fv(pu.uPrimary, params.primary);
    gl.uniform3fv(pu.uSecondary, params.secondary);
    gl.drawArrays(gl.POINTS, 0, this.particles);

    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    for (const b of this.buffers) gl.deleteBuffer(b);
    for (const v of [this.particleVao, this.arcVao, this.waveVao, this.emptyVao]) gl.deleteVertexArray(v);
    for (const p of [this.core, this.points, this.arc, this.wave]) gl.deleteProgram(p.program);
    this.buffers = [];
  }
}
