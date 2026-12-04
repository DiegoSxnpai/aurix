import { create } from 'zustand';

/**
 * J.A.R.V.I.S. core state.
 *
 * The visible state is never set directly. It is derived from real signals:
 * backend reachability, the microphone, the chat stream, running tools, voice
 * playback and reported errors. `deriveCore` is the single place that decides
 * which one wins, so the HUD cannot show a state nothing caused.
 */

export type CoreState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'executing' | 'error';
export type SpeechPhase = 'idle' | 'recording' | 'transcribing';
export type TtsPhase = 'idle' | 'loading' | 'speaking';
export type ErrorSource = 'chat' | 'speech' | 'voice' | 'backend';

/** Which live signal drives the core's motion in the current state. */
export type CoreSignal = 'mic' | 'voice' | 'tokens' | null;

export interface JarvisError {
  message: string;
  source: ErrorSource;
  at: number;
}

export interface CoreInputs {
  online: boolean | null;
  error: JarvisError | null;
  speech: SpeechPhase;
  streaming: boolean;
  streamHasContent: boolean;
  streamPhase: string;
  runningTools: string[];
  tts: TtsPhase;
  model: string;
}

export interface CoreView {
  state: CoreState;
  label: string;
  detail: string;
  signal: CoreSignal;
}

/** How long a reported error keeps the core in the error state. */
export const ERROR_HOLD_MS = 8000;

function cleanPhase(phase: string): string {
  return phase.replace(/\.{3}$|…$/, '').trim();
}

export function deriveCore(i: CoreInputs): CoreView {
  if (i.online === false) {
    return {
      state: 'error',
      label: 'Offline',
      detail: 'The assistant backend is not reachable',
      signal: null,
    };
  }
  if (i.error) {
    return { state: 'error', label: 'Error', detail: i.error.message, signal: null };
  }
  if (i.speech === 'recording') {
    return { state: 'listening', label: 'Listening', detail: 'Microphone open', signal: 'mic' };
  }
  if (i.runningTools.length > 0) {
    return {
      state: 'executing',
      label: 'Executing',
      detail: `Running ${i.runningTools.join(', ')}`,
      signal: null,
    };
  }
  if (i.tts === 'speaking') {
    return { state: 'speaking', label: 'Speaking', detail: 'Voice output', signal: 'voice' };
  }
  if (i.streaming && i.streamHasContent) {
    return { state: 'speaking', label: 'Responding', detail: i.model, signal: 'tokens' };
  }
  if (i.speech === 'transcribing') {
    return { state: 'thinking', label: 'Thinking', detail: 'Transcribing speech', signal: null };
  }
  if (i.tts === 'loading') {
    return { state: 'thinking', label: 'Thinking', detail: 'Preparing voice', signal: null };
  }
  if (i.streaming) {
    const phase = cleanPhase(i.streamPhase);
    return {
      state: 'thinking',
      label: 'Thinking',
      detail: phase || i.model,
      signal: null,
    };
  }
  return {
    state: 'idle',
    label: 'Standing by',
    detail: i.model || 'No model selected',
    signal: null,
  };
}

interface JarvisSignals {
  online: boolean | null;
  error: JarvisError | null;
  speech: SpeechPhase;
  /** The live microphone stream while recording; read by the core's analyser. */
  micStream: MediaStream | null;
  setOnline: (online: boolean | null) => void;
  reportError: (message: string, source: ErrorSource) => void;
  clearError: () => void;
  setSpeech: (phase: SpeechPhase, stream?: MediaStream | null) => void;
}

let errorTimer: ReturnType<typeof setTimeout> | null = null;

export const useJarvisStore = create<JarvisSignals>()((set, get) => ({
  online: null,
  error: null,
  speech: 'idle',
  micStream: null,

  setOnline: (online) => set({ online }),

  reportError: (message, source) => {
    const error: JarvisError = { message: message || 'Something went wrong', source, at: Date.now() };
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(() => {
      errorTimer = null;
      if (get().error === error) set({ error: null });
    }, ERROR_HOLD_MS);
    set({ error });
  },

  clearError: () => {
    if (errorTimer) {
      clearTimeout(errorTimer);
      errorTimer = null;
    }
    if (get().error) set({ error: null });
  },

  setSpeech: (phase, stream) => {
    // Starting to speak is a new action: an earlier error no longer applies.
    if (phase === 'recording') get().clearError();
    set({ speech: phase, micStream: phase === 'recording' ? stream ?? null : null });
  },
}));

/** Test seam. */
export function __resetJarvisForTests(): void {
  if (errorTimer) clearTimeout(errorTimer);
  errorTimer = null;
  useJarvisStore.setState({ online: null, error: null, speech: 'idle', micStream: null });
}
