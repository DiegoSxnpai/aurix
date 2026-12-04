import { describe, expect, it } from 'vitest';
import { createSseParser, HISTORY_LENGTH, pushHistory, type SseMessage } from './systemStream';

function collect() {
  const out: SseMessage[] = [];
  const feed = createSseParser((m) => out.push(m));
  return { out, feed };
}

describe('createSseParser', () => {
  it('parses complete events', () => {
    const { out, feed } = collect();
    feed('event: system\ndata: {"a":1}\n\nevent: system\ndata: {"a":2}\n\n');
    expect(out).toEqual([
      { event: 'system', data: '{"a":1}' },
      { event: 'system', data: '{"a":2}' },
    ]);
  });

  it('joins events split across network chunks', () => {
    const { out, feed } = collect();
    feed('event: sys');
    feed('tem\nda');
    feed('ta: {"cpu":');
    expect(out).toEqual([]);
    feed('12}\n\n');
    expect(out).toEqual([{ event: 'system', data: '{"cpu":12}' }]);
  });

  it('accepts CRLF line endings and defaults the event name', () => {
    const { out, feed } = collect();
    feed('data: hello\r\n\r\n');
    expect(out).toEqual([{ event: 'message', data: 'hello' }]);
  });

  it('joins multi-line data and ignores comments', () => {
    const { out, feed } = collect();
    feed(': keep-alive\nevent: error\ndata: line one\ndata: line two\n\n');
    expect(out).toEqual([{ event: 'error', data: 'line one\nline two' }]);
  });
});

describe('pushHistory', () => {
  it('keeps the newest HISTORY_LENGTH values', () => {
    let h: number[] = [];
    for (let i = 0; i < HISTORY_LENGTH + 5; i++) h = pushHistory(h, i);
    expect(h).toHaveLength(HISTORY_LENGTH);
    expect(h[0]).toBe(5);
    expect(h[h.length - 1]).toBe(HISTORY_LENGTH + 4);
  });

  it('skips unknown values instead of inventing zeros', () => {
    const h = [1, 2];
    expect(pushHistory(h, null)).toBe(h);
    expect(pushHistory(h, undefined)).toBe(h);
    expect(pushHistory(h, Number.NaN)).toBe(h);
  });
});
