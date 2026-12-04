import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const input = (html: string, placeholder: string) =>
  html.match(new RegExp(`<input[^>]*placeholder="${placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`))?.[0];

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', new MemoryStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe('Settings', () => {
  it('renders every section with the anchors the title bar and notices link to', async () => {
    const { Settings } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    );
    for (const id of ['models', 'voice', 'appearance', 'connection', 'memory', 'data', 'about']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('AURIX Core effects');
    expect(html).not.toContain('J.A.R.V.I.S');
  });

  it('in a browser, shows which providers the backend offers and lets tool keys be saved', async () => {
    const { Settings } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    );
    expect(input(html, 'sk-ant-…')).toBeUndefined();
    // Provider status comes from the backend's model list (loading at first render).
    expect(html).toContain('Checking…');
    expect(input(html, 'tvly-…')).not.toContain('disabled');
    // The desktop-only model source is not offered in a browser.
    expect(html).not.toContain('Save model source');
  });

  it('on the desktop, offers secure storage for every provider including Atlas Cloud', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    const { Settings } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    );
    const atlas = input(html, 'Atlas Cloud API key');
    expect(atlas).toBeDefined();
    expect(atlas).not.toContain('disabled');
    expect(input(html, 'sk-ant-…')).not.toContain('disabled');
    expect(html).toContain('Save model source');
  });
});

describe('providerModelCount', () => {
  it('counts the models the backend lists for a provider', async () => {
    const { providerModelCount } = await import('./Settings');
    const models = [{ id: 'claude-haiku-5-5' }, { id: 'claude-opus-5-5' }, { id: 'qwen3.5:2b' }, { id: 'atlascloud/qwen/qwen3.5-35b-a3b' }];
    expect(providerModelCount(models, ['claude-'])).toBe(2);
    expect(providerModelCount(models, ['atlascloud/'])).toBe(1);
    expect(providerModelCount(models, ['gemini-'])).toBe(0);
  });
});

describe('MemoryStatusLine', () => {
  it('shows the real failure and a retry', async () => {
    const { MemoryStatusLine } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryStatusLine status={{ kind: 'error', message: 'openjarvis_rust extension is not installed' }} onRetry={() => {}} />,
    );
    expect(html).toContain('Unavailable');
    expect(html).toContain('openjarvis_rust extension is not installed');
    expect(html).toContain('Retry');
  });

  it('shows the backend and count when memory works', async () => {
    const { MemoryStatusLine } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryStatusLine status={{ kind: 'ready', stats: { backend: 'sqlite', entries: 3 } }} onRetry={() => {}} />,
    );
    expect(html).toContain('sqlite, 3 memories');
  });

  it('says so when no memory backend is configured', async () => {
    const { MemoryStatusLine } = await import('./Settings');
    const html = renderToStaticMarkup(
      <MemoryStatusLine status={{ kind: 'ready', stats: { backend: 'none', entries: 0 } }} onRetry={() => {}} />,
    );
    expect(html).toContain('Not configured');
  });
});
