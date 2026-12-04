import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../../types';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const conv = (id: string, title: string, messages: string[]): Conversation => ({
  id,
  title,
  createdAt: 0,
  updatedAt: 0,
  model: 'm',
  messages: messages.map((content, i) => ({ id: `${id}-${i}`, role: i % 2 ? 'assistant' : 'user', content, timestamp: i })),
});

describe('searchConversations', () => {
  it('lists every conversation with its last line when there is no query', async () => {
    const { searchConversations } = await import('./Conversations');
    const hits = searchConversations([conv('a', 'Trip', ['Plan a trip', '<think>x</think>Here is a plan'])], '  ');
    expect(hits).toHaveLength(1);
    expect(hits[0].snippet).toBe('Here is a plan');
  });

  it('matches titles and message text, case-insensitively, with a snippet around the match', async () => {
    const { searchConversations } = await import('./Conversations');
    const long = `${'a'.repeat(80)} the Raspberry Pi needs a fan ${'b'.repeat(120)}`;
    const list = [conv('a', 'Groceries', ['milk']), conv('b', 'Hardware', ['hello', long]), conv('c', 'Pi setup', [])];
    const hits = searchConversations(list, 'raspberry');
    expect(hits.map((h) => h.conv.id)).toEqual(['b']);
    expect(hits[0].snippet).toMatch(/^….*Raspberry Pi needs a fan.*…$/);
    expect(searchConversations(list, 'PI SETUP').map((h) => h.conv.id)).toEqual(['c']);
    expect(searchConversations(list, 'nothing like this')).toEqual([]);
  });
});

describe('dayGroup', () => {
  it('groups by calendar day relative to now', async () => {
    const { dayGroup } = await import('./Conversations');
    const now = new Date(2026, 11, 4, 9, 0).getTime();
    expect(dayGroup(new Date(2026, 11, 4, 0, 5).getTime(), now)).toBe('Today');
    expect(dayGroup(new Date(2026, 11, 3, 23, 59).getTime(), now)).toBe('Yesterday');
    expect(dayGroup(new Date(2026, 11, 1).getTime(), now)).toBe('This week');
    expect(dayGroup(new Date(2026, 10, 10).getTime(), now)).toBe('This month');
    expect(dayGroup(new Date(2026, 5, 1).getTime(), now)).toBe('Earlier');
  });
});
