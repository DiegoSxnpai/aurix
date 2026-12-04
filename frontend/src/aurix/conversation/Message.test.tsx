import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../types';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

const msg = (over: Partial<ChatMessage>): ChatMessage => ({ id: 'm1', role: 'assistant', content: '', timestamp: 0, ...over });

describe('Message', () => {
  it('renders the user turn as plain text, never as HTML', async () => {
    const { Message } = await import('./Message');
    const html = renderToStaticMarkup(<Message message={msg({ role: 'user', content: '<b>hi</b> **there**' })} />);
    expect(html).toContain('&lt;b&gt;hi&lt;/b&gt; **there**');
    expect(html).toContain('>You<');
  });

  it('renders AURIX replies as markdown with a copyable code block and hides reasoning', async () => {
    const { Message } = await import('./Message');
    const html = renderToStaticMarkup(
      <Message
        message={msg({
          content: '<think>private reasoning</think>Use **this**:\n\n```python\nprint("ok")\n```',
          telemetry: { model_id: 'claude-sonnet-5-5', total_ms: 2100 } as ChatMessage['telemetry'],
        })}
      />,
    );
    expect(html).toContain('>AURIX<');
    expect(html).toContain('<strong>this</strong>');
    expect(html).toContain('Copy code');
    expect(html).not.toContain('private reasoning');
    expect(html).toContain('claude-sonnet-5-5');
  });

  it('shows a pending indicator only while the reply is live and empty', async () => {
    const { Message } = await import('./Message');
    expect(renderToStaticMarkup(<Message live message={msg({})} />)).toContain('ax-msg__pending');
    expect(renderToStaticMarkup(<Message message={msg({})} />)).not.toContain('ax-msg__pending');
  });

  it('shows each tool run with its state', async () => {
    const { Message } = await import('./Message');
    const html = renderToStaticMarkup(
      <Message
        message={msg({
          content: 'Done.',
          toolCalls: [{ id: 't1', tool: 'web_search', arguments: '{"query":"weather Berlin"}', status: 'success', latency: 420 }],
        })}
      />,
    );
    expect(html).toContain('web_search');
    expect(html).toContain('weather Berlin');
  });
});
