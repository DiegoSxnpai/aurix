import { afterEach, describe, expect, it } from 'vitest';
import {
  attachTap,
  channelLevel,
  channelSpectrum,
  detachTap,
  foldSpectrum,
  hasTap,
  pulseTokens,
  SPECTRUM_BINS,
  tokenLevel,
  __resetSignalsForTests,
} from './signals';
import type { SignalTap } from './audio';

function fakeTap(level: number, fill: number): SignalTap & { disposed: boolean } {
  const tap = {
    disposed: false,
    bins: 512,
    samples: 1024,
    level: () => level,
    waveform: (out: Uint8Array) => out.fill(128),
    spectrum: (out: Uint8Array) => out.fill(fill),
    dispose() {
      tap.disposed = true;
    },
  };
  return tap as unknown as SignalTap & { disposed: boolean };
}

afterEach(() => __resetSignalsForTests());

describe('audio channels', () => {
  it('read zero when nothing is attached', () => {
    expect(hasTap('input')).toBe(false);
    expect(channelLevel('input')).toBe(0);
    const out = new Float32Array(SPECTRUM_BINS).fill(1);
    channelSpectrum('output', out);
    expect([...out].every((v) => v === 0)).toBe(true);
  });

  it('read the attached tap and dispose it when replaced or detached', () => {
    const a = fakeTap(0.4, 255);
    attachTap('input', a);
    expect(hasTap('input')).toBe(true);
    expect(channelLevel('input')).toBeCloseTo(0.4);
    const out = new Float32Array(SPECTRUM_BINS);
    channelSpectrum('input', out);
    expect(out[0]).toBe(1);

    const b = fakeTap(0.1, 0);
    attachTap('input', b);
    expect(a.disposed).toBe(true);
    expect(channelLevel('input')).toBeCloseTo(0.1);

    detachTap('input', a); // a stale tap does not detach the current one
    expect(hasTap('input')).toBe(true);
    detachTap('input', b);
    expect(b.disposed).toBe(true);
    expect(hasTap('input')).toBe(false);
  });
});

describe('foldSpectrum', () => {
  it('maps bins onto 0..1 bands and keeps peaks', () => {
    const bins = new Uint8Array(512);
    bins[3] = 255;
    const out = new Float32Array(SPECTRUM_BINS);
    foldSpectrum(bins, out);
    expect(Math.max(...out)).toBe(1);
    expect(out.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('gives low frequencies more bands than high ones', () => {
    // Energy only in the upper half of the usable range lands in few bands.
    const low = new Uint8Array(512);
    low.fill(255, 0, 20);
    const high = new Uint8Array(512);
    high.fill(255, 100, 120);
    const a = new Float32Array(SPECTRUM_BINS);
    const b = new Float32Array(SPECTRUM_BINS);
    foldSpectrum(low, a);
    foldSpectrum(high, b);
    const lit = (x: Float32Array) => x.filter((v) => v > 0).length;
    expect(lit(a)).toBeGreaterThan(lit(b));
  });

  it('clears the output for an empty spectrum', () => {
    const out = new Float32Array(SPECTRUM_BINS).fill(0.5);
    foldSpectrum([], out);
    expect(out.every((v) => v === 0)).toBe(true);
  });
});

describe('token pulses', () => {
  it('rise with arriving text and decay when it stops', () => {
    expect(tokenLevel(0)).toBe(0);
    pulseTokens(20, 1000);
    const peak = tokenLevel(1000);
    expect(peak).toBeGreaterThan(0.2);
    expect(tokenLevel(1200)).toBeLessThan(peak);
    expect(tokenLevel(3000)).toBeLessThan(0.01);
  });

  it('saturate at 1 and ignore empty chunks', () => {
    for (let i = 0; i < 20; i++) pulseTokens(200, 1000);
    expect(tokenLevel(1000)).toBeLessThanOrEqual(1);
    const before = tokenLevel(1000);
    pulseTokens(0, 1000);
    expect(tokenLevel(1000)).toBe(before);
  });
});
