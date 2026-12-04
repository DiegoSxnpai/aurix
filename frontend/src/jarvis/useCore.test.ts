import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The app store reads localStorage at import time; tests run under node.
vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage ??= {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
});

vi.mock('../lib/api', () => ({
  synthesizeSpeech: vi.fn(),
  fetchTtsHealth: vi.fn(),
}));

import { useAppStore } from '../lib/store';
import { useTtsStore, __resetTtsForTests } from '../lib/tts';
import { __resetJarvisForTests, useJarvisStore } from './state';
import { shallow } from 'zustand/shallow';
import { connectJarvisSignals, selectJarvisSignals, selectStreamSignals } from './useCore';

describe('connectJarvisSignals', () => {
  let disconnect: () => void;

  beforeEach(() => {
    __resetJarvisForTests();
    __resetTtsForTests();
    useAppStore.getState().resetStream();
    disconnect = connectJarvisSignals();
  });
  afterEach(() => disconnect());

  it('a new request clears an earlier error', () => {
    useJarvisStore.getState().reportError('old failure', 'chat');
    useAppStore.getState().setStreamState({ isStreaming: true, phase: 'Generating...' });
    expect(useJarvisStore.getState().error).toBeNull();
  });

  it('progress inside a running request does not clear a fresh error', () => {
    useAppStore.getState().setStreamState({ isStreaming: true });
    useJarvisStore.getState().reportError('tool failed', 'chat');
    useAppStore.getState().setStreamState({ content: 'partial' });
    expect(useJarvisStore.getState().error?.message).toBe('tool failed');
  });

  it('voice playback errors reach the core', () => {
    useTtsStore.setState({ error: 'Playback failed' });
    expect(useJarvisStore.getState().error).toMatchObject({
      message: 'Voice: Playback failed',
      source: 'voice',
    });
  });

  it('stops listening once disconnected', () => {
    disconnect();
    useTtsStore.setState({ error: 'Playback failed' });
    expect(useJarvisStore.getState().error).toBeNull();
    disconnect = () => {};
  });
});

describe('core selectors', () => {
  // A selector that builds new objects or arrays on every call makes React
  // re-render forever (React error #185). Same state in, equal value out.
  it('return equal values for the same state', () => {
    useAppStore.getState().setStreamState({
      isStreaming: true,
      activeToolCalls: [{ id: '1', tool: 'calculator', arguments: '{}', status: 'running' }],
    });
    const app = useAppStore.getState();
    expect(shallow(selectStreamSignals(app), selectStreamSignals(app))).toBe(true);
    const jarvis = useJarvisStore.getState();
    expect(shallow(selectJarvisSignals(jarvis), selectJarvisSignals(jarvis))).toBe(true);
  });
});
