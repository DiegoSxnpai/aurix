import { useCallback } from 'react';
import { toast } from 'sonner';
import { useSpeech } from '../../hooks/useSpeech';
import { useAppStore } from '../../lib/store';

/**
 * Milestone 2 voice input: press to record, press again to stop; the recording
 * is transcribed by the backend and handed to `onText`. Milestone 3 replaces
 * this with the streaming voice engine (voice activity detection, push-to-talk,
 * continuous mode, barge-in).
 */
export function useVoiceInput(onText: (text: string) => void) {
  const speech = useSpeech();
  const enabled = useAppStore((s) => s.settings.speechEnabled);
  const streaming = useAppStore((s) => s.streamState.isStreaming);

  const disabledReason = !enabled
    ? 'Voice input is off. Turn it on in Settings, Voice.'
    : !speech.available
      ? 'No speech-to-text engine is running on the AURIX backend.'
      : streaming && speech.state === 'idle'
        ? 'Wait for the reply to finish, or stop it.'
        : null;

  const toggle = useCallback(async () => {
    if (speech.state === 'recording') {
      try {
        const text = (await speech.stopRecording()).trim();
        if (text) onText(text);
        else toast('Nothing was heard. Try again a little closer to the microphone.');
      } catch {
        /* reported by useSpeech */
      }
    } else if (speech.state === 'idle') {
      await speech.startRecording();
    }
  }, [speech, onText]);

  return { state: speech.state, error: speech.error, disabledReason, toggle };
}
