import { useEffect } from 'react';
import { useAppStore } from '../../lib/store';
import { getPlayingAudio, useTtsStore } from '../../lib/tts';
import { tapMediaElement, tapStream } from './audio';
import { useAurixStore } from './core';
import { attachTap, detachTap, pulseTokens } from './signals';

/**
 * Connect today's audio and text sources to the Core's signal channels:
 * - the microphone stream while recording → `input`;
 * - the read-aloud player while it plays → `output`;
 * - characters arriving from the model → token pulses.
 *
 * Returns a disconnect function. The Milestone 3 voice engine replaces the
 * first two by attaching its own taps; the Core reads the same channels.
 */
export function connectSignalSources(): () => void {
  let micStream: MediaStream | null = null;
  const syncMic = (stream: MediaStream | null) => {
    if (stream === micStream) return;
    micStream = stream;
    if (stream) attachTap('input', tapStream(stream));
    else detachTap('input');
  };
  syncMic(useAurixStore.getState().micStream);
  const unsubMic = useAurixStore.subscribe((s) => syncMic(s.micStream));

  let speaking = false;
  const syncVoice = (state: string) => {
    const now = state === 'speaking';
    if (now === speaking) return;
    speaking = now;
    const el = now ? getPlayingAudio() : null;
    if (el) attachTap('output', tapMediaElement(el));
    else detachTap('output');
  };
  syncVoice(useTtsStore.getState().state);
  const unsubTts = useTtsStore.subscribe((s) => syncVoice(s.state));

  let length = 0;
  const unsubTokens = useAppStore.subscribe((s) => {
    const next = s.streamState.content.length;
    if (next > length) pulseTokens(next - length);
    length = next;
  });

  return () => {
    unsubMic();
    unsubTts();
    unsubTokens();
    detachTap('input');
    detachTap('output');
  };
}

/** Mount once, in the shell. */
export function useSignalSources(): void {
  useEffect(() => connectSignalSources(), []);
}
