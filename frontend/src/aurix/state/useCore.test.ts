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

vi.mock('../../lib/api', () => ({
  synthesizeSpeech: vi.fn(),
  fetchTtsHealth: vi.fn(),
}));

import { useAppStore } from '../../lib/store';
import { useTtsStore, __resetTtsForTests } from '../../lib/tts';
import { __resetAurixForTests, useAurixStore } from './core';
import { shallow } from 'zustand/shallow';
import { connectAurixSignals, selectAurixSignals, selectStreamSignals } from './useCore';

describe('connectAurixSignals', () => {
  let disconnect: () => void;

  beforeEach(() => {
    __resetAurixForTests();
    __resetTtsForTests();
    useAppStore.getState().resetStream();
    disconnect = connectAurixSignals();
  });
  afterEach(() => disconnect());

  it('a new request clears an earlier error', () => {
    useAurixStore.getState().reportError('old failure', 'chat');
    useAppStore.getState().setStreamState({ isStreaming: true, phase: 'Generating...' });
    expect(useAurixStore.getState().error).toBeNull();
  });

  it('progress inside a running request does not clear a fresh error', () => {
    useAppStore.getState().setStreamState({ isStreaming: true });
    useAurixStore.getState().reportError('tool failed', 'chat');
    useAppStore.getState().setStreamState({ content: 'partial' });
    expect(useAurixStore.getState().error?.message).toBe('tool failed');
  });

  it('voice playback errors reach the core', () => {
    useTtsStore.setState({ error: 'Playback failed' });
    expect(useAurixStore.getState().error).toMatchObject({
      message: 'Voice: Playback failed',
      source: 'voice',
    });
  });

  it('stops listening once disconnected', () => {
    disconnect();
    useTtsStore.setState({ error: 'Playback failed' });
    expect(useAurixStore.getState().error).toBeNull();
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
    const jarvis = useAurixStore.getState();
    expect(shallow(selectAurixSignals(jarvis), selectAurixSignals(jarvis))).toBe(true);
  });
});
