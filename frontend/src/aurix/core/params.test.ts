import { describe, expect, it } from 'vitest';
import { approach, cloneParams, frameBudget, QUALITY, targetFor } from './params';
import type { CoreState } from '../state/core';

const STATES: CoreState[] = ['idle', 'listening', 'thinking', 'speaking', 'executing', 'error'];

describe('targetFor', () => {
  it('gives every state its own look', () => {
    const looks = STATES.map((s) => JSON.stringify(targetFor(s).params));
    expect(new Set(looks).size).toBe(STATES.length);
  });

  it('caps idle and error at 30 fps and the active states at 60', () => {
    expect(targetFor('idle').fpsCap).toBe(30);
    expect(targetFor('error').fpsCap).toBe(30);
    for (const s of ['listening', 'thinking', 'speaking', 'executing'] as const) expect(targetFor(s).fpsCap).toBe(60);
  });

  it('draws one arc per running tool while executing, between 1 and 4', () => {
    expect(targetFor('executing', 0).activeArcs).toBe(1);
    expect(targetFor('executing', 3).activeArcs).toBe(3);
    expect(targetFor('executing', 9).activeArcs).toBe(4);
    expect(targetFor('thinking', 3).activeArcs).toBe(0);
  });

  it('turns the light red only on error', () => {
    const red = (s: CoreState) => targetFor(s).params.primary[0] > 0.9;
    expect(STATES.filter(red)).toEqual(['error']);
  });
});

describe('approach', () => {
  it('eases toward the target and converges without overshoot', () => {
    const current = cloneParams(targetFor('idle').params);
    const target = targetFor('speaking').params;
    const start = current.waveAmp;
    let prev = start;
    for (let i = 0; i < 120; i++) {
      approach(current, target, 1 / 60);
      expect(current.waveAmp).toBeGreaterThanOrEqual(prev);
      expect(current.waveAmp).toBeLessThanOrEqual(target.waveAmp + 1e-9);
      prev = current.waveAmp;
    }
    expect(Math.abs(current.waveAmp - target.waveAmp)).toBeLessThan(0.01 * Math.max(1, target.waveAmp));
  });

  it('does not move on a zero or negative time step', () => {
    const current = cloneParams(targetFor('idle').params);
    const before = JSON.stringify(current);
    approach(current, targetFor('error').params, 0);
    approach(current, targetFor('error').params, -1);
    expect(JSON.stringify(current)).toBe(before);
  });

  it('never mutates the shared state targets', () => {
    const idleBefore = JSON.stringify(targetFor('idle').params);
    const current = cloneParams(targetFor('error').params);
    approach(current, targetFor('idle').params, 0.5);
    expect(JSON.stringify(targetFor('idle').params)).toBe(idleBefore);
  });
});

describe('quality profiles', () => {
  it('scale particles down with the effects level', () => {
    expect(QUALITY.full.particles).toBeGreaterThan(QUALITY.balanced.particles);
    expect(QUALITY.balanced.particles).toBeGreaterThan(QUALITY.minimal.particles);
    expect(QUALITY.full.particles).toBeGreaterThanOrEqual(5000);
  });

  it('let the lower of state cap and profile win', () => {
    expect(frameBudget(60, QUALITY.full)).toBe(60);
    expect(frameBudget(60, QUALITY.minimal)).toBe(QUALITY.minimal.maxFps);
    expect(frameBudget(30, QUALITY.full)).toBe(30);
  });
});
