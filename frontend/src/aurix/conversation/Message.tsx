import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { Check, ChevronRight, Copy, Square, Volume2 } from 'lucide-react';
import { rehypeCitations } from '../../lib/rehype-citations';
import { stripThinkTags } from '../../lib/message-text';
import { serializeToolCallArguments } from '../../lib/tool-call';
import { useAppStore } from '../../lib/store';
import { useTtsStore } from '../../lib/tts';
import { ResearchTimeline } from '../../components/Chat/ResearchTimeline';
import { AudioPlayer } from '../../components/Chat/AudioPlayer';
import type { ChatMessage, ToolCallInfo } from '../../types';

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  const n = node as { props?: { children?: unknown } } | null;
  return n?.props?.children ? textOf(n.props.children) : '';
}

function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      });
    },
  ];
}

function CodeBlock({ children, ...props }: React.HTMLAttributes<HTMLPreElement>) {
  const [copied, copy] = useCopy();
  const code = Array.isArray(children) ? children[0] : children;
  const cls = (code as { props?: { className?: string } })?.props?.className ?? '';
  const lang = /language-([\w-]+)/.exec(cls)?.[1] ?? '';
  const text = textOf((code as { props?: { children?: unknown } })?.props?.children).replace(/\n$/, '');
  return (
    <div className="ax-code" dir="ltr">
      <div className="ax-code__bar">
        <span>{lang || 'text'}</span>
        <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" aria-label="Copy code" onClick={() => copy(text)}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre {...props}>{children}</pre>
    </div>
  );
}

const AUTO_DIR = ['p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'th', 'td'] as const;
const components = {
  ...Object.fromEntries(
    AUTO_DIR.map((Tag) => [Tag, ({ node: _n, ...p }: { node?: unknown }) => <Tag dir="auto" {...(p as object)} />]),
  ),
  pre: CodeBlock,
  a: ({ node: _n, ...p }: { node?: unknown } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...p} target="_blank" rel="noreferrer noopener" />
  ),
};

export const Markdown = memo(function Markdown({
  text,
  sources,
}: {
  text: string;
  sources?: ChatMessage['researchSources'];
}) {
  const plugins = useMemo(() => {
    const list: unknown[] = [[rehypeHighlight, { detect: true }], rehypeKatex];
    if (sources && sources.length > 0) {
      const map = new Map<number, NonNullable<ChatMessage['researchSources']>[number]>();
      for (const s of sources) if (typeof s.ref === 'number') map.set(s.ref, s);
      list.push([rehypeCitations, { sources: map }]);
    }
    return list;
  }, [sources]);
  return (
    <div className="ax-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={plugins as never}
        components={components as never}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

function previewArgs(raw: string): string {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const entries = Object.entries(parsed);
      if (entries.length === 0) return '';
      const [k, v] = entries[0];
      const s = typeof v === 'string' ? v : JSON.stringify(v);
      return `${k}: ${s.length > 48 ? `${s.slice(0, 48)}…` : s}${entries.length > 1 ? ', …' : ''}`;
    }
  } catch {
    /* not JSON */
  }
  return raw.length > 64 ? `${raw.slice(0, 64)}…` : raw;
}

export function ToolRun({ call }: { call: ToolCallInfo }) {
  const [open, setOpen] = useState(false);
  const args = serializeToolCallArguments(call.arguments);
  const status =
    call.status === 'running' ? 'Running' : call.status === 'success' ? 'Done' : 'Failed';
  return (
    <div className="ax-toolrun" data-status={call.status}>
      <button type="button" className="ax-toolrun__head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight size={13} className="ax-toolrun__chev" />
        <span className="ax-toolrun__name">{call.tool}</span>
        <span className="ax-toolrun__args">{previewArgs(args)}</span>
        <span className="ax-toolrun__status">
          {status}
          {call.latency !== undefined && call.status !== 'running' && (
            <span className="ax-num"> in {call.latency < 1 ? `${Math.round(call.latency * 1000)} ms` : `${call.latency.toFixed(1)} s`}</span>
          )}
        </span>
      </button>
      {open && (
        <div className="ax-toolrun__body">
          {args && (
            <>
              <div className="ax-faint">Arguments</div>
              <pre>{args}</pre>
            </>
          )}
          {call.result && (
            <>
              <div className="ax-faint">Result</div>
              <pre>{call.result.length > 4000 ? `${call.result.slice(0, 4000)}\n…` : call.result}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ReadAloud({ id, text }: { id: string; text: string }) {
  const enabled = useAppStore((s) => s.settings.voiceOutputEnabled);
  const available = useTtsStore((s) => s.available);
  const speakingId = useTtsStore((s) => s.speakingId);
  const state = useTtsStore((s) => s.state);
  if (!enabled || available !== true) return null;
  const mine = speakingId === id && state !== 'idle';
  return (
    <button
      type="button"
      className="ax-icon-btn"
      title={mine ? (state === 'loading' ? 'Preparing voice… (press to cancel)' : 'Stop speaking') : 'Read aloud'}
      aria-label={mine ? 'Stop speaking' : 'Read aloud'}
      aria-pressed={mine}
      onClick={() => (mine ? useTtsStore.getState().stop() : void useTtsStore.getState().speak(id, text))}
    >
      {mine ? <Square size={14} /> : <Volume2 size={15} />}
    </button>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, copy] = useCopy();
  return (
    <button type="button" className="ax-icon-btn" title="Copy" aria-label="Copy message" onClick={() => copy(text)}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

function Telemetry({ message }: { message: ChatMessage }) {
  const t = message.telemetry;
  const u = message.usage;
  if (!t && !u) return null;
  const parts: string[] = [];
  if (t?.model_id) parts.push(t.model_id);
  if (t?.total_ms !== undefined) parts.push(`${(t.total_ms / 1000).toFixed(1)} s`);
  if (t?.ttft_ms !== undefined) parts.push(`first word after ${(t.ttft_ms / 1000).toFixed(1)} s`);
  if (u?.total_tokens) parts.push(`${u.total_tokens.toLocaleString()} tokens`);
  if (t?.tokens_per_sec) parts.push(`${t.tokens_per_sec.toFixed(0)} tokens/s`);
  return (
    <span className="ax-msg__meta ax-num">
      {parts.map((p, i) => (
        <span key={i}>{p}</span>
      ))}
    </span>
  );
}

export const Message = memo(function Message({ message, live = false }: { message: ChatMessage; live?: boolean }) {
  const text = useMemo(() => stripThinkTags(message.content), [message.content]);
  if (message.role === 'user') {
    return (
      <article className="ax-msg ax-msg--user">
        <div className="ax-msg__who">You</div>
        <div className="ax-msg__user" dir="auto">
          {message.content}
        </div>
        <div className="ax-msg__actions">
          <CopyButton text={message.content} />
        </div>
      </article>
    );
  }
  return (
    <article className="ax-msg ax-msg--aurix" aria-busy={live}>
      <div className="ax-msg__who">AURIX</div>
      {(message.isResearch || (message.researchTraces?.length ?? 0) > 0) && (
        <ResearchTimeline traces={message.researchTraces ?? []} isLive={live} hasContent={text.length > 0} />
      )}
      {message.toolCalls && message.toolCalls.length > 0 && (
        <div className="ax-msg__tools">
          {message.toolCalls.map((tc) => (
            <ToolRun key={tc.id} call={tc} />
          ))}
        </div>
      )}
      {message.audio?.url && <AudioPlayer src={message.audio.url} />}
      {text ? (
        <Markdown text={text} sources={message.researchSources} />
      ) : live ? (
        <div className="ax-msg__pending">
          <span />
          <span />
          <span />
        </div>
      ) : null}
      {!live && text && (
        <div className="ax-msg__actions">
          <CopyButton text={text} />
          <ReadAloud id={message.id} text={text} />
          <Telemetry message={message} />
        </div>
      )}
    </article>
  );
});
