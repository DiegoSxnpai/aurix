import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetJarvisForTests,
  deriveCore,
  ERROR_HOLD_MS,
  useJarvisStore,
  type CoreInputs,
} from './state';

const quiet: CoreInputs = {
  online: true,
  error: null,
  speech: 'idle',
  streaming: false,
  streamHasContent: false,
  streamPhase: '',
  runningTools: [],
  tts: 'idle',
  model: 'claude-haiku-5-5',
};

const err = { message: 'Chat request failed: 500', source: 'chat' as const, at: 1 };

describe('deriveCore: each state comes from a real signal', () => {
  it('idle when nothing is happening, naming the model', () => {
    expect(deriveCore(quiet)).toEqual({
      state: 'idle',
      label: 'Standing by',
      detail: 'claude-haiku-5-5',
      signal: null,
    });
    expect(deriveCore({ ...quiet, model: '' }).detail).toBe('No model selected');
  });

  it('idle while backend reachability is still unknown', () => {
    expect(deriveCore({ ...quiet, online: null }).state).toBe('idle');
  });

  it('listening while the microphone records, driven by the mic', () => {
    const v = deriveCore({ ...quiet, speech: 'recording' });
    expect(v.state).toBe('listening');
    expect(v.signal).toBe('mic');
  });

  it('thinking while a request waits for its first token', () => {
    const v = deriveCore({ ...quiet, streaming: true, streamPhase: 'Generating...' });
    expect(v).toMatchObject({ state: 'thinking', detail: 'Generating', signal: null });
  });

  it('thinking while speech is transcribed or voice is synthesised', () => {
    expect(deriveCore({ ...quiet, speech: 'transcribing' })).toMatchObject({
      state: 'thinking',
      detail: 'Transcribing speech',
    });
    expect(deriveCore({ ...quiet, tts: 'loading' })).toMatchObject({
      state: 'thinking',
      detail: 'Preparing voice',
    });
  });

  it('speaking (responding) while text streams, driven by tokens', () => {
    const v = deriveCore({ ...quiet, streaming: true, streamHasContent: true });
    expect(v).toMatchObject({ state: 'speaking', label: 'Responding', signal: 'tokens' });
  });

  it('speaking while voice plays, driven by the voice signal', () => {
    const v = deriveCore({ ...quiet, tts: 'speaking' });
    expect(v).toMatchObject({ state: 'speaking', label: 'Speaking', signal: 'voice' });
  });

  it('executing while tools run, naming them', () => {
    const v = deriveCore({
      ...quiet,
      streaming: true,
      streamHasContent: true,
      runningTools: ['web_search', 'calculator'],
    });
    expect(v).toMatchObject({ state: 'executing', detail: 'Running web_search, calculator' });
  });

  it('error when the backend is unreachable', () => {
    expect(deriveCore({ ...quiet, online: false })).toMatchObject({ state: 'error', label: 'Offline' });
  });

  it('error with the reported message', () => {
    expect(deriveCore({ ...quiet, error: err })).toMatchObject({
      state: 'error',
      detail: 'Chat request failed: 500',
    });
  });
});

describe('deriveCore priorities', () => {
  it('offline outranks everything', () => {
    const v = deriveCore({ ...quiet, online: false, speech: 'recording', streaming: true, tts: 'speaking' });
    expect(v.label).toBe('Offline');
  });

  it('an error outranks activity', () => {
    expect(deriveCore({ ...quiet, error: err, streaming: true }).state).toBe('error');
  });

  it('listening outranks a running tool and playback', () => {
    expect(deriveCore({ ...quiet, speech: 'recording', runningTools: ['x'], tts: 'speaking' }).state).toBe(
      'listening',
    );
  });

  it('executing outranks voice playback and token streaming', () => {
    expect(deriveCore({ ...quiet, runningTools: ['x'], tts: 'speaking' }).state).toBe('executing');
  });

  it('voice playback outranks text streaming', () => {
    expect(deriveCore({ ...quiet, tts: 'speaking', streaming: true, streamHasContent: true }).signal).toBe('voice');
  });
});

describe('signal store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetJarvisForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a reported error for ERROR_HOLD_MS, then clears it', () => {
    useJarvisStore.getState().reportError('boom', 'chat');
    expect(useJarvisStore.getState().error?.message).toBe('boom');
    vi.advanceTimersByTime(ERROR_HOLD_MS - 1);
    expect(useJarvisStore.getState().error).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(useJarvisStore.getState().error).toBeNull();
  });

  it('a newer error restarts the hold', () => {
    const s = useJarvisStore.getState();
    s.reportError('first', 'chat');
    vi.advanceTimersByTime(ERROR_HOLD_MS - 100);
    s.reportError('second', 'speech');
    vi.advanceTimersByTime(200);
    expect(useJarvisStore.getState().error?.message).toBe('second');
  });

  it('starting to record clears an error and publishes the stream', () => {
    const stream = {} as MediaStream;
    const s = useJarvisStore.getState();
    s.reportError('boom', 'speech');
    s.setSpeech('recording', stream);
    expect(useJarvisStore.getState()).toMatchObject({ error: null, speech: 'recording', micStream: stream });
  });

  it('drops the stream when recording ends', () => {
    const s = useJarvisStore.getState();
    s.setSpeech('recording', {} as MediaStream);
    s.setSpeech('transcribing');
    expect(useJarvisStore.getState()).toMatchObject({ speech: 'transcribing', micStream: null });
  });

  it('an empty error message still explains itself', () => {
    useJarvisStore.getState().reportError('', 'chat');
    expect(useJarvisStore.getState().error?.message).toBe('Something went wrong');
  });
});
