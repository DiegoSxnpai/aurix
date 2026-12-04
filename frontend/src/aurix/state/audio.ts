/**
 * Read-only taps on real audio for the AURIX Core.
 *
 * A tap analyses a stream without playing it: microphone input is never sent
 * to the speakers, and voice playback keeps its own output path (the tap uses
 * `captureStream()`, which copies the element's audio instead of rerouting it).
 */

export interface SignalTap {
  /** Root-mean-square level of the latest block, 0..1. */
  level(): number;
  /** Time-domain samples (-1..1) of the latest block. */
  waveform(out: Float32Array): void;
  /** Frequency magnitudes (0..255), low to high. */
  spectrum(out: Uint8Array): void;
  readonly bins: number;
  readonly samples: number;
  dispose(): void;
}

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context || context.state === 'closed') context = new Ctor();
  if (context.state === 'suspended') void context.resume().catch(() => {});
  return context;
}

export function tapStream(stream: MediaStream): SignalTap | null {
  if (stream.getAudioTracks().length === 0) return null;
  const ctx = getContext();
  if (!ctx) return null;

  let source: MediaStreamAudioSourceNode;
  try {
    source = ctx.createMediaStreamSource(stream);
  } catch {
    return null;
  }
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.55;
  // Not connected to ctx.destination: analysis only, nothing is played.
  source.connect(analyser);

  const scratch = new Float32Array(analyser.fftSize);

  return {
    bins: analyser.frequencyBinCount,
    samples: analyser.fftSize,
    level() {
      analyser.getFloatTimeDomainData(scratch);
      let sum = 0;
      for (let i = 0; i < scratch.length; i++) sum += scratch[i] * scratch[i];
      return Math.min(1, Math.sqrt(sum / scratch.length) * 3.2);
    },
    waveform(out) {
      analyser.getFloatTimeDomainData(out as Float32Array<ArrayBuffer>);
    },
    spectrum(out) {
      analyser.getByteFrequencyData(out as Uint8Array<ArrayBuffer>);
    },
    dispose() {
      try {
        source.disconnect();
        analyser.disconnect();
      } catch {
        /* already disconnected */
      }
    },
  };
}

type CapturableMedia = HTMLMediaElement & { captureStream?: () => MediaStream };

/** Tap a playing media element. Returns null where captureStream is missing. */
export function tapMediaElement(el: HTMLMediaElement): SignalTap | null {
  const media = el as CapturableMedia;
  if (typeof media.captureStream !== 'function') return null;
  try {
    return tapStream(media.captureStream());
  } catch {
    return null;
  }
}
