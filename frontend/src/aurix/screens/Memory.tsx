import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderPlus, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  forgetMemory,
  getMemoryConfig,
  getMemoryStats,
  indexMemoryPath,
  listMemoryItems,
  searchMemory,
  storeMemory,
  type MemoryConfig,
  type MemoryItem,
  type MemorySearchResult,
} from '../../lib/api';
import { ConfirmButton, Empty, Field, Notice, ScreenHead, relativeTime } from '../ui';

const PAGE = 40;

function sourceLabel(item: { source?: string; metadata?: Record<string, unknown> }): string {
  const s = item.source || (typeof item.metadata?.source === 'string' ? (item.metadata.source as string) : '');
  if (!s) return 'Added by hand or in conversation';
  const parts = s.split(/[\\/]/);
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : s;
}

function RememberForm({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="ax-panel ax-memory__form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        try {
          await storeMemory(text.trim(), { source: 'manual', added_via: 'aurix-memory' });
          toast.success('Remembered.');
          setText('');
          onDone();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Could not store it');
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field
        label="Something AURIX should remember"
        hint="For example where you live, how you like answers, or names it should know."
      >
        <textarea className="ax-textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      </Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="ax-btn ax-btn--ghost" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="ax-btn ax-btn--primary" disabled={busy || !text.trim()}>
          Remember
        </button>
      </div>
    </form>
  );
}

function RecallTest() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<MemorySearchResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="ax-panel ax-memory__side">
      <h2 className="ax-h3">Try recall</h2>
      <p className="ax-faint" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
        Type a question to see which memories AURIX would bring into its answer.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!q.trim()) return;
          setBusy(true);
          try {
            setResults(await searchMemory(q.trim(), 5));
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Recall failed');
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: 'flex', gap: 8 }}
      >
        <input className="ax-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Where do I live?" />
        <button type="submit" className="ax-btn" disabled={busy || !q.trim()}>
          Recall
        </button>
      </form>
      {results &&
        (results.length === 0 ? (
          <p className="ax-faint" style={{ fontSize: 13 }}>
            Nothing relevant is stored.
          </p>
        ) : (
          <ol className="ax-memory__recall">
            {results.map((r, i) => (
              <li key={i}>
                <span className="ax-num ax-faint">{r.score.toFixed(2)}</span>
                <span>{r.content.length > 220 ? `${r.content.slice(0, 220)}…` : r.content}</span>
              </li>
            ))}
          </ol>
        ))}
    </section>
  );
}

function IndexFolder({ onDone }: { onDone: () => void }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section className="ax-panel ax-memory__side">
      <h2 className="ax-h3">Learn from files</h2>
      <p className="ax-faint" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
        Index a file or folder on the computer AURIX runs on. Sensitive files such as keys and .env are skipped.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!path.trim()) return;
          setBusy(true);
          try {
            const r = await indexMemoryPath(path.trim());
            toast.success(`Indexed ${r.chunks_indexed} passages.`);
            setPath('');
            onDone();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Indexing failed');
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: 'flex', gap: 8 }}
      >
        <input
          className="ax-input"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="C:\Users\you\Documents\notes"
        />
        <button type="submit" className="ax-btn" disabled={busy || !path.trim()}>
          <FolderPlus size={15} /> {busy ? 'Indexing…' : 'Index'}
        </button>
      </form>
    </section>
  );
}

export function Memory() {
  const [config, setConfig] = useState<MemoryConfig | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);

  const load = useCallback(async (q: string) => {
    const mine = ++request.current;
    try {
      const page = await listMemoryItems(q, PAGE, 0);
      if (mine !== request.current) return;
      setItems(page.items);
      setTotal(page.total);
      setProblem(null);
    } catch (err) {
      if (mine !== request.current) return;
      setItems([]);
      setTotal(0);
      setProblem(err instanceof Error ? err.message : 'Memory is unavailable');
    }
  }, []);

  useEffect(() => {
    getMemoryConfig()
      .then(setConfig)
      .catch(() => setConfig(null));
    getMemoryStats().catch((err) => setProblem(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(filter), filter ? 220 : 0);
    return () => clearTimeout(t);
  }, [filter, load]);

  const more = async () => {
    if (!items) return;
    setLoadingMore(true);
    try {
      const page = await listMemoryItems(filter, PAGE, items.length);
      setItems([...items, ...page.items]);
      setTotal(page.total);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load more');
    } finally {
      setLoadingMore(false);
    }
  };

  const forget = async (id: string) => {
    try {
      await forgetMemory(id);
      setItems((prev) => prev?.filter((i) => i.id !== id) ?? null);
      setTotal((t) => Math.max(0, t - 1));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not forget it');
    }
  };

  const unavailable = config?.available === false;

  return (
    <div className="ax-screen">
      <div className="ax-screen__inner">
        <ScreenHead
          title="Memory"
          lede="What AURIX remembers. When you ask something, it recalls the closest memories and uses them in its answer."
          actions={
            <button type="button" className="ax-btn ax-btn--primary" onClick={() => setAdding(true)} disabled={unavailable}>
              <Plus size={16} /> Remember something
            </button>
          }
        />
        {unavailable && (
          <Notice tone="fault">
            <strong>Memory cannot run on this backend.</strong>{' '}
            {(config?.detail || 'Its storage engine is missing.')
              .replace(/^Memory backend unavailable:\s*/i, '')
              .replace(/^./, (c) => c.toUpperCase())}
          </Notice>
        )}
        {!unavailable && problem && <Notice tone="fault">{problem}</Notice>}

        <div className="ax-memory" style={unavailable ? { marginTop: 18 } : undefined}>
          {!unavailable && (
            <div className="ax-memory__main">
              {adding && (
                <RememberForm
                  onDone={() => {
                    setAdding(false);
                    void load(filter);
                  }}
                />
              )}
              <div className="ax-memory__toolbar">
                <div className="ax-convlist__search" style={{ flex: 1 }}>
                  <Search size={15} />
                  <input
                    className="ax-input"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Find a memory by its words or source"
                    aria-label="Find a memory"
                  />
                </div>
                <span className="ax-faint ax-num" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                  {items ? `${total.toLocaleString()} ${filter ? 'found' : 'stored'}` : ''}
                </span>
              </div>
              {items === null ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="ax-skeleton" style={{ height: 64 }} />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <Empty title={filter ? 'No memory matches' : 'Nothing remembered yet'}>
                  {filter
                    ? 'Try other words, or ask AURIX in a conversation.'
                    : 'Tell AURIX something to remember, index a folder, or let it store facts while you talk.'}
                </Empty>
              ) : (
                <ul className="ax-memory__list">
                  {items.map((m) => (
                    <li key={m.id} className="ax-memory__item">
                      <p className="ax-memory__content" dir="auto">
                        {m.content}
                      </p>
                      <div className="ax-memory__meta">
                        <span className="ax-tag">{sourceLabel(m)}</span>
                        <span className="ax-faint ax-num">{m.created_at ? relativeTime(m.created_at * 1000) : ''}</span>
                        <span style={{ flex: 1 }} />
                        <ConfirmButton onConfirm={() => void forget(m.id)} confirmLabel="Forget for good?">
                          Forget
                        </ConfirmButton>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {items && items.length < total && (
                <button
                  type="button"
                  className="ax-btn ax-btn--ghost"
                  onClick={() => void more()}
                  disabled={loadingMore}
                  style={{ justifySelf: 'center' }}
                >
                  {loadingMore ? 'Loading…' : `Show more (${(total - items.length).toLocaleString()} left)`}
                </button>
              )}
            </div>
          )}
          <aside className="ax-memory__aside">
            {!unavailable && <RecallTest />}
            {!unavailable && <IndexFolder onDone={() => void load(filter)} />}
            {config && (
              <section className="ax-panel ax-memory__side">
                <h2 className="ax-h3">How recall works</h2>
                <dl className="ax-kv">
                  <dt>Storage</dt>
                  <dd>{config.backend || (config as unknown as { backend_type?: string }).backend_type || 'unknown'}</dd>
                  <dt>Used in answers</dt>
                  <dd>{config.context_from_memory ? `Yes, up to ${config.context_top_k} memories` : 'No'}</dd>
                  <dt>Minimum match</dt>
                  <dd className="ax-num">{config.context_min_score}</dd>
                </dl>
              </section>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
