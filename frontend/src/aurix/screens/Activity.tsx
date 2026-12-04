import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Copy, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { authHeaders, getBase } from '../../lib/api';
import { useAppStore } from '../../lib/store';
import { useApprovals } from '../state/approvals';
import { Empty, Notice, ScreenHead, Segmented, relativeTime } from '../ui';
import type { LogEntry } from '../../types';

interface TraceStep {
  step_type: string;
  duration_ms?: number;
  data?: Record<string, unknown>;
}
interface TraceRun {
  id: string;
  query: string;
  steps: TraceStep[];
  created_at: string | null;
  duration_ms?: number;
  agent?: string;
  model?: string;
  outcome?: string;
}

const TIER: Record<string, { label: string; cls: string }> = {
  trivial: { label: 'Trivial', cls: 'ax-tag' },
  low: { label: 'Low risk', cls: 'ax-tag' },
  medium: { label: 'Medium risk', cls: 'ax-tag ax-tag--violet' },
  high: { label: 'High risk', cls: 'ax-tag ax-tag--fault' },
};

function Approvals() {
  const { pending, loaded, error, busy, decide, load } = useApprovals();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!loaded) return <div className="ax-skeleton" style={{ height: 88 }} />;
  if (error && pending.length === 0)
    return <Notice tone="fault">Approvals could not be loaded: {error}</Notice>;
  if (pending.length === 0)
    return (
      <Empty title="Nothing is waiting for you">
        When an agent or tool wants to do something that needs your permission, it waits here until you allow or deny it.
      </Empty>
    );
  return (
    <ul className="ax-approvals">
      {pending.map((a) => {
        const tier = TIER[a.tier] ?? TIER.low;
        return (
          <li key={a.id} className="ax-panel ax-approval">
            <div className="ax-approval__main">
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className={tier.cls}>{tier.label}</span>
                <span className="ax-faint" style={{ fontSize: 12.5 }}>
                  {a.action_type}, asked {relativeTime(new Date(a.created_at).getTime())}
                  {a.expires_at ? `, expires ${new Date(a.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
              </div>
              <p className="ax-approval__desc">{a.description || a.action_type}</p>
              <button
                type="button"
                className="ax-btn ax-btn--ghost ax-btn--sm"
                aria-expanded={!!open[a.id]}
                onClick={() => setOpen((o) => ({ ...o, [a.id]: !o[a.id] }))}
                style={{ justifySelf: 'start', marginLeft: -10 }}
              >
                <ChevronRight size={13} style={{ transform: open[a.id] ? 'rotate(90deg)' : undefined }} /> Details
              </button>
              {open[a.id] && <pre className="ax-approval__payload">{JSON.stringify(a.payload, null, 2)}</pre>}
            </div>
            <div className="ax-approval__actions">
              <button type="button" className="ax-btn" disabled={busy[a.id]} onClick={() => void decide(a.id, false).then(load)}>
                Deny
              </button>
              <button type="button" className="ax-btn ax-btn--primary" disabled={busy[a.id]} onClick={() => void decide(a.id, true).then(load)}>
                Allow
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

type LogFilter = 'all' | 'chat' | 'tool' | 'errors';

function SessionLog() {
  const entries = useAppStore((s) => s.logEntries);
  const clear = useAppStore((s) => s.clearLogs);
  const [filter, setFilter] = useState<LogFilter>('all');
  const shown = useMemo(() => {
    const list = entries.filter((e: LogEntry) =>
      filter === 'all' ? true : filter === 'errors' ? e.level === 'error' : e.category === filter,
    );
    return [...list].reverse();
  }, [entries, filter]);
  return (
    <section>
      <div className="ax-activity__bar">
        <Segmented<LogFilter>
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Everything' },
            { value: 'chat', label: 'Requests' },
            { value: 'tool', label: 'Tools' },
            { value: 'errors', label: 'Errors' },
          ]}
        />
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="ax-btn ax-btn--ghost ax-btn--sm"
          disabled={entries.length === 0}
          onClick={async () => {
            const text = entries
              .map((e) => `${new Date(e.timestamp).toISOString()} [${e.level}] [${e.category}] ${e.message}`)
              .join('\n');
            await navigator.clipboard?.writeText(text);
            toast.success('Copied the log.');
          }}
        >
          <Copy size={13} /> Copy
        </button>
        <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" disabled={entries.length === 0} onClick={clear}>
          <Trash2 size={13} /> Clear
        </button>
      </div>
      {shown.length === 0 ? (
        <Empty title={entries.length === 0 ? 'Nothing has happened yet' : 'Nothing of this kind'}>
          Requests, tool runs and errors of this session appear here as they happen.
        </Empty>
      ) : (
        <ol className="ax-log">
          {shown.map((e, i) => (
            <li key={`${e.timestamp}-${i}`} data-level={e.level}>
              <time className="ax-num">{new Date(e.timestamp).toLocaleTimeString([], { hour12: false })}</time>
              <span className="ax-log__cat">{e.category === 'chat' ? 'Request' : e.category === 'tool' ? 'Tool' : e.category === 'model' ? 'Model' : 'Server'}</span>
              <span className="ax-log__msg">{e.message}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Runs() {
  const [runs, setRuns] = useState<TraceRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const load = async () => {
    try {
      const res = await fetch(`${getBase()}/v1/traces?limit=40`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setRuns(data.traces ?? []);
      setError(data.error ?? null);
    } catch (err) {
      setRuns([]);
      setError(err instanceof Error ? err.message : 'unavailable');
    }
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <section>
      <div className="ax-activity__bar">
        <p className="ax-faint" style={{ fontSize: 13 }}>
          Each agent run the backend recorded, with its steps and timings.
        </p>
        <span style={{ flex: 1 }} />
        <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" onClick={() => void load()}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>
      {error && <Notice tone="fault">Runs could not be loaded: {error}</Notice>}
      {runs === null ? (
        <div className="ax-skeleton" style={{ height: 120 }} />
      ) : runs.length === 0 ? (
        !error && <Empty title="No recorded runs">Runs appear here when tracing is on in the backend and an agent has answered.</Empty>
      ) : (
        <ul className="ax-runs">
          {runs.map((r) => {
            const total = r.duration_ms ?? r.steps.reduce((s, x) => s + (x.duration_ms ?? 0), 0);
            const open = openId === r.id;
            return (
              <li key={r.id} className="ax-panel">
                <button type="button" className="ax-runs__head" aria-expanded={open} onClick={() => setOpenId(open ? null : r.id)}>
                  <ChevronRight size={14} style={{ transform: open ? 'rotate(90deg)' : undefined, flexShrink: 0 }} />
                  <span className="ax-runs__q">{r.query || 'Untitled run'}</span>
                  <span className="ax-faint ax-num" style={{ fontSize: 12 }}>
                    {r.steps.length} steps, {(total / 1000).toFixed(1)} s
                    {r.created_at ? `, ${relativeTime(new Date(r.created_at).getTime())}` : ''}
                  </span>
                </button>
                {open && (
                  <ol className="ax-runs__steps">
                    {r.steps.map((s, i) => {
                      const share = total > 0 ? Math.max(1, ((s.duration_ms ?? 0) / total) * 100) : 0;
                      const tool = typeof s.data?.tool === 'string' ? (s.data.tool as string) : null;
                      const model = typeof s.data?.model === 'string' ? (s.data.model as string) : null;
                      return (
                        <li key={i}>
                          <span className="ax-runs__type">{s.step_type.replace(/_/g, ' ')}</span>
                          <span className="ax-runs__detail">{tool || model || ''}</span>
                          <span className="ax-runs__bar">
                            <span style={{ width: `${share}%` }} />
                          </span>
                          <span className="ax-num ax-faint">{s.duration_ms ?? 0} ms</span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

type Tab = 'approvals' | 'session' | 'runs';

export function Activity() {
  const waiting = useApprovals((s) => s.pending.length);
  const [tab, setTab] = useState<Tab>(waiting > 0 ? 'approvals' : 'session');
  return (
    <div className="ax-screen">
      <div className="ax-screen__inner">
        <ScreenHead
          title="Activity"
          lede="What AURIX did and what is waiting for your decision. Nothing that needs permission runs until you allow it."
        />
        <div className="ax-tabs" role="tablist" aria-label="Activity">
          {(
            [
              ['approvals', `Waiting for you${waiting ? ` (${waiting})` : ''}`],
              ['session', 'This session'],
              ['runs', 'Agent runs'],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className="ax-tabs__tab" onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div style={{ marginTop: 20 }}>
          {tab === 'approvals' ? <Approvals /> : tab === 'session' ? <SessionLog /> : <Runs />}
        </div>
      </div>
    </div>
  );
}
