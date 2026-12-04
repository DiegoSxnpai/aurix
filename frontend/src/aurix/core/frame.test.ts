import { describe, expect, it } from 'vitest';
import { apply3, particleSeeds, sceneRotation } from './frame';

describe('particleSeeds', () => {
  it('is deterministic and puts every direction on the unit sphere', () => {
    const a = particleSeeds(500);
    const b = particleSeeds(500);
    expect(a).toEqual(b);
    for (let i = 0; i < 500; i++) {
      const [x, y, z, r] = a.subarray(i * 4, i * 4 + 4);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    }
  });

  it('spreads particles evenly over the sphere', () => {
    const seeds = particleSeeds(6000);
    let top = 0;
    let mean = 0;
    for (let i = 0; i < 6000; i++) {
      if (seeds[i * 4 + 1] > 0) top++;
      mean += seeds[i * 4 + 1];
    }
    expect(top / 6000).toBeGreaterThan(0.45);
    expect(top / 6000).toBeLessThan(0.55);
    expect(Math.abs(mean / 6000)).toBeLessThan(0.05);
  });
});

describe('sceneRotation', () => {
  it('is a rotation: it keeps lengths', () => {
    const m = sceneRotation(new Float32Array(9));
    const [x, y, z] = apply3(m, 0.3, -0.5, 0.81);
    expect(Math.hypot(x, y, z)).toBeCloseTo(Math.hypot(0.3, -0.5, 0.81), 5);
  });
});

describe('shapedSpectrum', () => {
  it('is zero for silence and stays within 0..1', async () => {
    const { shapedSpectrum } = await import('./frame');
    const silent = new Float32Array(64);
    expect(shapedSpectrum(silent, 0.3)).toBe(0);
    const loud = new Float32Array(64).fill(1);
    for (let u = 0; u <= 1; u += 0.05) {
      const v = shapedSpectrum(loud, u);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('rounds a hard plateau into a slope', async () => {
    const { shapedSpectrum } = await import('./frame');
    const plateau = new Float32Array(64);
    plateau.fill(0.6, 0, 12);
    const inside = shapedSpectrum(plateau, 4 / 63);
    const edge = shapedSpectrum(plateau, 12 / 63);
    const outside = shapedSpectrum(plateau, 16 / 63);
    expect(inside).toBeGreaterThan(edge);
    expect(edge).toBeGreaterThan(outside);
    expect(outside).toBeGreaterThan(0);
  });
});
