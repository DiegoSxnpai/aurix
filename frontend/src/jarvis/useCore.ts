import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../lib/store';
import { useTtsStore } from '../lib/tts';
import { deriveCore, useJarvisStore, type CoreView } from './state';

type AppSnapshot = ReturnType<typeof useAppStore.getState>;
type JarvisSnapshot = ReturnType<typeof useJarvisStore.getState>;

// Selectors return primitives or stored references only: a selector that
// builds a new array on every call never compares equal and loops renders.
export const selectStreamSignals = (s: AppSnapshot) => ({
  streaming: s.streamState.isStreaming,
  streamHasContent: s.streamState.content.length > 0,
  streamPhase: s.streamState.phase,
  toolCalls: s.streamState.activeToolCalls,
  model: s.selectedModel,
});

export const selectJarvisSignals = (s: JarvisSnapshot) => ({
  online: s.online,
  error: s.error,
  speech: s.speech,
});

/** The core's current state, derived from live app, voice and stream signals. */
export function useCoreView(): CoreView {
  const { toolCalls, ...stream } = useAppStore(useShallow(selectStreamSignals));
  const signals = useJarvisStore(useShallow(selectJarvisSignals));
  const tts = useTtsStore((s) => s.state);
  const runningTools = toolCalls.filter((t) => t.status === 'running').map((t) => t.tool);
  return deriveCore({ ...stream, ...signals, runningTools, tts });
}

/**
 * Connects app events to the core and returns a disconnect function:
 * - a new request clears an earlier error;
 * - voice playback errors are reported to the core.
 */
export function connectJarvisSignals(): () => void {
  const unsubApp = useAppStore.subscribe((s, prev) => {
    if (s.streamState.isStreaming && !prev.streamState.isStreaming) {
      useJarvisStore.getState().clearError();
    }
  });
  const unsubTts = useTtsStore.subscribe((s, prev) => {
    if (s.error && s.error !== prev.error) {
      useJarvisStore.getState().reportError(`Voice: ${s.error}`, 'voice');
    }
  });
  return () => {
    unsubApp();
    unsubTts();
  };
}

/** Mount once (in the layout). */
export function useJarvisBridge(): void {
  useEffect(() => connectJarvisSignals(), []);
}
