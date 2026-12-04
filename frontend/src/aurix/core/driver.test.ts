import { afterEach, describe, expect, it } from 'vitest';
import { readSignal, smoothLevel } from './driver';
import { attachTap, pulseTokens, __resetSignalsForTests } from '../state/signals';
import type { SignalTap } from '../state/audio';

afterEach(() => __resetSignalsForTests());

describe('smoothLevel', () => {
  it('attacks faster than it releases', () => {
    const up = smoothLevel(0, 1, 1 / 60);
    const down = 1 - smoothLevel(1, 0, 1 / 60);
    expect(up).toBeGreaterThan(down);
    expect(up).toBeLessThan(1);
  });

  it('settles on the input', () => {
    let v = 0;
    for (let i = 0; i < 120; i++) v = smoothLevel(v, 0.7, 1 / 60);
    expect(v).toBeCloseTo(0.7, 3);
  });
});

describe('readSignal', () => {
  const tap = (level: number) =>
    ({ level: () => level, spectrum: () => {}, waveform: () => {}, bins: 8, samples: 8, dispose: () => {} }) as unknown as SignalTap;

  it('follows the microphone while listening and the voice while speaking', () => {
    attachTap('input', tap(0.5));
    attachTap('output', tap(0.25));
    expect(readSignal('mic', 0)).toBeCloseTo(0.5);
    expect(readSignal('voice', 0)).toBeCloseTo(0.25);
  });

  it('follows arriving text while thinking, and nothing otherwise', () => {
    expect(readSignal('tokens', 1000)).toBe(0);
    pulseTokens(30, 1000);
    expect(readSignal('tokens', 1000)).toBeGreaterThan(0);
    expect(readSignal(null, 1000)).toBe(0);
  });
});
