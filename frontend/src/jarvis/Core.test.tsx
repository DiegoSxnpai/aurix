import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CoreView } from './state';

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

const view = vi.hoisted(() => ({ current: null as CoreView | null }));
vi.mock('./useCore', () => ({ useCoreView: () => view.current }));
vi.mock('../lib/api', () => ({ synthesizeSpeech: vi.fn(), fetchTtsHealth: vi.fn() }));

import { Core, CoreGraphic } from './Core';

const STATES: CoreView[] = [
  { state: 'idle', label: 'Standing by', detail: 'claude-haiku-5-5', signal: null },
  { state: 'listening', label: 'Listening', detail: 'Microphone open', signal: 'mic' },
  { state: 'thinking', label: 'Thinking', detail: 'Generating', signal: null },
  { state: 'speaking', label: 'Responding', detail: 'claude-haiku-5-5', signal: 'tokens' },
  { state: 'executing', label: 'Executing', detail: 'Running web_search', signal: null },
  { state: 'error', label: 'Error', detail: 'Chat request failed: 500', signal: null },
];

describe('Core', () => {
  it.each(STATES)('renders the $state state with its readout', (v) => {
    view.current = v;
    const html = renderToStaticMarkup(<Core />);
    expect(html).toContain(`data-state="${v.state}"`);
    expect(html).toContain(v.label);
    expect(html).toContain(v.detail);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it('draws six aperture segments and one signal canvas', () => {
    const html = renderToStaticMarkup(<CoreGraphic view={STATES[0]} />);
    expect(html.match(/<path /g)).toHaveLength(6);
    expect(html.match(/<canvas/g)).toHaveLength(1);
    expect(html).toContain('aria-hidden="true"');
  });

  it('docks beside the conversation', () => {
    view.current = STATES[0];
    expect(renderToStaticMarkup(<Core docked />)).toContain('jv-core-unit--docked');
    expect(renderToStaticMarkup(<Core />)).not.toContain('jv-core-unit--docked');
  });
});
