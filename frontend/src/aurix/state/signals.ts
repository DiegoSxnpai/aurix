import type { SignalTap } from './audio';

/**
 * The live signals the Core moves with.
 *
 * Two audio channels and one text channel:
 * - `input`: what AURIX hears (the microphone while it listens);
 * - `output`: what AURIX says (its voice while it plays);
 * - token pulses: text arriving from the model while a reply streams.
 *
 * Whoever owns an audio source attaches a tap here and detaches it when the
 * source ends. In Milestone 2 the microphone recorder and the read-aloud
 * player do this; in Milestone 3 the voice engine attaches its own capture and
 * playback taps through the same calls, and the Core needs no change.
 */

export type AudioChannel = 'input' | 'output';

export const SPECTRUM_BINS = 64;

const taps: Record<AudioChannel, SignalTap | null> = { input: null, output: null };
let byteScratch: Uint8Array | null = null;

export function attachTap(channel: AudioChannel, tap: SignalTap | null): void {
  const previous = taps[channel];
  if (previous && previous !== tap) previous.dispose();
  taps[channel] = tap;
}

export function detachTap(channel: AudioChannel, tap?: SignalTap | null): void {
  const current = taps[channel];
  if (!current) return;
  if (tap && current !== tap) return;
  current.dispose();
  taps[channel] = null;
}

export function hasTap(channel: AudioChannel): boolean {
  return taps[channel] !== null;
}

/** RMS level of a channel, 0..1; 0 when nothing is attached. */
export function channelLevel(channel: AudioChannel): number {
  const tap = taps[channel];
  return tap ? tap.level() : 0;
}

/**
 * Fill `out` (SPECTRUM_BINS values, 0..1) with the channel's spectrum, folded
 * onto a roughly logarithmic scale so speech (100 Hz – 4 kHz) fills the ring.
 * Leaves zeros when nothing is attached.
 */
export function channelSpectrum(channel: AudioChannel, out: Float32Array): void {
  out.fill(0);
  const tap = taps[channel];
  if (!tap) return;
  if (!byteScratch || byteScratch.length !== tap.bins) byteScratch = new Uint8Array(tap.bins);
  tap.spectrum(byteScratch);
  foldSpectrum(byteScratch, out);
}

/** Map linear FFT bins (0..255 each) onto `out.length` log-spaced bands (0..1). */
export function foldSpectrum(bins: ArrayLike<number>, out: Float32Array): void {
  const n = out.length;
  const total = bins.length;
  if (total === 0) {
    out.fill(0);
    return;
  }
  // Use the lower ~45 % of the spectrum: above that there is little speech energy.
  const usable = Math.max(n, Math.floor(total * 0.45));
  for (let i = 0; i < n; i++) {
    const a = Math.floor(Math.pow(usable, i / n));
    const b = Math.max(a + 1, Math.floor(Math.pow(usable, (i + 1) / n)));
    let peak = 0;
    for (let j = a; j < b && j < total; j++) if (bins[j] > peak) peak = bins[j];
    out[i] = peak / 255;
  }
}

// ---------------------------------------------------------------------------
// Token pulses
// ---------------------------------------------------------------------------

let tokenEnvelope = 0;
let tokenStamp = 0;
const TOKEN_DECAY_PER_S = 5;

/** Record that `chars` new characters arrived from the model. */
export function pulseTokens(chars: number, now = performance.now()): void {
  if (chars <= 0) return;
  const current = tokenLevel(now);
  // A typical streamed chunk is 2–20 characters; saturate around 40.
  tokenEnvelope = Math.min(1, current + Math.min(1, chars / 40) * 0.6);
  tokenStamp = now;
}

/** Envelope of recent token arrivals, 0..1, decaying when text stops. */
export function tokenLevel(now = performance.now()): number {
  if (tokenEnvelope <= 0) return 0;
  const dt = Math.max(0, now - tokenStamp) / 1000;
  return tokenEnvelope * Math.exp(-dt * TOKEN_DECAY_PER_S);
}

/** Test seam. */
export function __resetSignalsForTests(): void {
  detachTap('input');
  detachTap('output');
  tokenEnvelope = 0;
  tokenStamp = 0;
}
