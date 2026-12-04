import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../lib/store';
import { useTtsStore } from '../../lib/tts';
import { deriveCore, useAurixStore, type CoreView } from './core';

type AppSnapshot = ReturnType<typeof useAppStore.getState>;
type AurixSnapshot = ReturnType<typeof useAurixStore.getState>;

// Selectors return primitives or stored references only: a selector that
// builds a new array on every call never compares equal and loops renders.
export const selectStreamSignals = (s: AppSnapshot) => ({
  streaming: s.streamState.isStreaming,
  streamHasContent: s.streamState.content.length > 0,
  streamPhase: s.streamState.phase,
  toolCalls: s.streamState.activeToolCalls,
  model: s.selectedModel,
});

export const selectAurixSignals = (s: AurixSnapshot) => ({
  online: s.online,
  error: s.error,
  speech: s.speech,
});

/** The core's current state, derived from live app, voice and stream signals. */
export function useCoreView(): CoreView {
  const { toolCalls, ...stream } = useAppStore(useShallow(selectStreamSignals));
  const signals = useAurixStore(useShallow(selectAurixSignals));
  const tts = useTtsStore((s) => s.state);
  const runningTools = toolCalls.filter((t) => t.status === 'running').map((t) => t.tool);
  return deriveCore({ ...stream, ...signals, runningTools, tts });
}

/**
 * Connects app events to the core and returns a disconnect function:
 * - a new request clears an earlier error;
 * - voice playback errors are reported to the core.
 */
export function connectAurixSignals(): () => void {
  const unsubApp = useAppStore.subscribe((s, prev) => {
    if (s.streamState.isStreaming && !prev.streamState.isStreaming) {
      useAurixStore.getState().clearError();
    }
  });
  const unsubTts = useTtsStore.subscribe((s, prev) => {
    if (s.error && s.error !== prev.error) {
      useAurixStore.getState().reportError(`Voice: ${s.error}`, 'voice');
    }
  });
  return () => {
    unsubApp();
    unsubTts();
  };
}

/** Mount once (in the shell). */
export function useAurixBridge(): void {
  useEffect(() => connectAurixSignals(), []);
}
