import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, Mic, Square, VolumeX } from 'lucide-react';
import { useAppStore } from '../../lib/store';
import { useTtsStore } from '../../lib/tts';
import { send, stop } from './engine';
import { useVoiceInput } from './useVoiceInput';

interface Props {
  /** 'send': a spoken turn is sent at once (Home). 'insert': it lands in the box for editing. */
  voice: 'send' | 'insert';
  placeholder?: string;
  autoFocus?: boolean;
  variant?: 'dock' | 'thread';
}

/** Text box, voice button and the stop controls: the one way to talk to AURIX. */
export function Composer({ voice, placeholder, autoFocus, variant = 'thread' }: Props) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const streaming = useAppStore((s) => s.streamState.isStreaming);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setPalette = useAppStore((s) => s.setCommandPaletteOpen);
  const deepResearch = useAppStore((s) => s.deepResearch);
  const setDeepResearch = useAppStore((s) => s.setDeepResearch);
  const tts = useTtsStore((s) => s.state);

  const mic = useVoiceInput((spoken) => {
    if (voice === 'send') void send(spoken, { via: 'voice' });
    else setText((prev) => (prev ? `${prev} ${spoken}` : spoken));
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, variant === 'dock' ? 132 : 220)}px`;
  }, [text, variant]);

  // The box clears as soon as the turn starts; if it could not start, the text comes back.
  const onSubmit = () => {
    const value = text.trim();
    if (!value || streaming || !selectedModel) {
      if (!selectedModel) setPalette(true);
      return;
    }
    setText('');
    void send(value).then((r) => {
      if (r !== 'sent') setText(value);
    });
  };

  const recording = mic.state === 'recording';
  const transcribing = mic.state === 'transcribing';
  const speaking = tts !== 'idle';

  return (
    <div className={`ax-composer ax-composer--${variant}`}>
      <button
        type="button"
        className="ax-composer__mic"
        data-state={mic.state}
        onClick={() => void mic.toggle()}
        disabled={!!mic.disabledReason && !recording}
        aria-pressed={recording}
        aria-label={recording ? 'Stop and send what you said' : transcribing ? 'Transcribing' : 'Speak'}
        title={
          mic.disabledReason && !recording
            ? mic.disabledReason
            : recording
              ? voice === 'send'
                ? 'Stop and send'
                : 'Stop and insert the text'
              : transcribing
                ? 'Transcribing…'
                : 'Speak'
        }
      >
        {transcribing ? <Loader2 size={18} className="ax-spin" /> : recording ? <Square size={16} /> : <Mic size={18} />}
      </button>

      <div className="ax-composer__box">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={
            recording
              ? 'Listening…'
              : !selectedModel
                ? 'Choose a model in the title bar to start'
                : (placeholder ?? 'Message AURIX')
          }
          aria-label="Message AURIX"
          dir="auto"
        />
        {variant === 'thread' && (
          <button
            type="button"
            className="ax-composer__opt"
            aria-pressed={deepResearch}
            onClick={() => setDeepResearch(!deepResearch)}
            title="Deep research searches your connected sources before answering"
          >
            Deep research
          </button>
        )}
        {streaming ? (
          <button type="button" className="ax-composer__send is-stop" onClick={stop} aria-label="Stop the reply" title="Stop the reply">
            <Square size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="ax-composer__send"
            onClick={onSubmit}
            disabled={!text.trim()}
            aria-label="Send"
            title="Send (Enter)"
          >
            <ArrowUp size={17} />
          </button>
        )}
      </div>

      {speaking && (
        <button
          type="button"
          className="ax-btn ax-btn--sm"
          onClick={() => useTtsStore.getState().stop()}
          title="Stop speaking"
        >
          <VolumeX size={14} /> Stop speaking
        </button>
      )}
    </div>
  );
}
