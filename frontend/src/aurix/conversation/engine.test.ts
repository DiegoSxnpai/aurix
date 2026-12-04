import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', new MemoryStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe('conversation engine', () => {
  it('ignores empty input', async () => {
    const { send } = await import('./engine');
    expect(await send('   ')).toBe('empty');
  });

  it('asks for a model instead of sending into nothing', async () => {
    const { send } = await import('./engine');
    const { useAppStore } = await import('../../lib/store');
    const { toast } = await import('sonner');
    useAppStore.setState({ selectedModel: '' });
    expect(await send('Hello')).toBe('no-model');
    expect(toast.error).toHaveBeenCalled();
    expect(useAppStore.getState().conversations).toHaveLength(0);
  });

  it('does not start a second reply while one is streaming', async () => {
    const { send, isBusy } = await import('./engine');
    const { useAppStore } = await import('../../lib/store');
    useAppStore.setState({ selectedModel: 'claude', streamState: { ...useAppStore.getState().streamState, isStreaming: true } });
    expect(isBusy()).toBe(true);
    expect(await send('Hello')).toBe('busy');
  });

  it('sends the turn, streams the reply into the conversation and finishes', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'data: {"choices":[{"delta":{"content":"Hal"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const fetchMock = vi.fn(async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const ch of chunks) c.enqueue(encoder.encode(ch));
            c.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { send, isBusy } = await import('./engine');
    const { useAppStore } = await import('../../lib/store');
    useAppStore.setState({ selectedModel: 'claude' });

    expect(await send('Sag hallo', { via: 'voice' })).toBe('sent');
    await vi.waitFor(() => expect(isBusy()).toBe(false));

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.model).toBe('claude');
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'Sag hallo' });
    const msgs = useAppStore.getState().messages;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[1].content).toBe('Hallo');
  });

  it('says plainly when the backend cannot be reached and puts the Core in error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    const { send, isBusy } = await import('./engine');
    const { useAppStore } = await import('../../lib/store');
    const { useAurixStore } = await import('../state/core');
    useAppStore.setState({ selectedModel: 'claude' });

    await send('Hello');
    await vi.waitFor(() => expect(isBusy()).toBe(false));

    const msgs = useAppStore.getState().messages;
    const reply = msgs[msgs.length - 1];
    expect(reply.role).toBe('assistant');
    expect(reply.content).toMatch(/^AURIX could not reach its backend\./);
    expect(useAurixStore.getState().error?.message).toBe('Could not reach the assistant backend');
    const logs = useAppStore.getState().logEntries.map((e) => e.message);
    expect(logs.some((m) => m.startsWith('Stream error'))).toBe(true);
    expect(logs.some((m) => m.startsWith('Response:'))).toBe(false);
  });
});
