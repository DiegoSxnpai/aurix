import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowUp, Pause, Play, Plus, RotateCcw, Settings2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  createManagedAgent,
  deleteManagedAgent,
  fetchAgentMessages,
  fetchAgentTasks,
  fetchAgentTraces,
  fetchManagedAgents,
  fetchTemplates,
  pauseManagedAgent,
  recoverManagedAgent,
  resumeManagedAgent,
  runManagedAgent,
  sendAgentMessage,
  type AgentMessage,
  type AgentTask,
  type AgentTemplate,
  type AgentTrace,
  type ManagedAgent,
} from '../../lib/api';
import { Markdown } from '../conversation/Message';
import { ConfirmButton, Empty, Field, Notice, relativeTime } from '../ui';

const STATUS: Record<ManagedAgent['status'], { label: string; cls: string; color: string }> = {
  idle: { label: 'Idle', cls: 'ax-tag', color: 'var(--ax-text-3)' },
  running: { label: 'Running', cls: 'ax-tag ax-tag--cyan', color: 'var(--ax-cyan)' },
  paused: { label: 'Paused', cls: 'ax-tag', color: 'var(--ax-warn)' },
  error: { label: 'Failed', cls: 'ax-tag ax-tag--fault', color: 'var(--ax-fault)' },
  archived: { label: 'Archived', cls: 'ax-tag', color: 'var(--ax-text-3)' },
  needs_attention: { label: 'Needs you', cls: 'ax-tag ax-tag--violet', color: 'var(--ax-violet)' },
  budget_exceeded: { label: 'Over budget', cls: 'ax-tag ax-tag--fault', color: 'var(--ax-fault)' },
  stalled: { label: 'Stalled', cls: 'ax-tag ax-tag--fault', color: 'var(--ax-fault)' },
};

function schedule(a: ManagedAgent): string {
  const t = a.config?.schedule_type;
  const v = a.config?.schedule_value;
  if (!t || t === 'manual') return 'Runs when you start it';
  if (t === 'interval' && v) return `Every ${Math.round(Number(v) / 60)} min`;
  if (t === 'cron' && v) return `On schedule ${v}`;
  return `${t}${v ? ` ${v}` : ''}`;
}

function CreateAgent({ onCreated, onCancel }: { onCreated: (a: ManagedAgent) => void; onCancel: () => void }) {
  const [templates, setTemplates] = useState<AgentTemplate[] | null>(null);
  const [template, setTemplate] = useState<string>('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetchTemplates()
      .then((t) => {
        setTemplates(t);
        if (t[0]) setTemplate(t[0].id);
      })
      .catch(() => setTemplates([]));
  }, []);
  const chosen = templates?.find((t) => t.id === template);
  return (
    <form
      className="ax-panel ax-agents__create"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        try {
          const a = await createManagedAgent({
            name: name.trim(),
            template_id: template || undefined,
            agent_type: chosen?.agent_type,
          });
          toast.success(`Created ${a.name}.`);
          onCreated(a);
        } catch (err) {
          toast.error(`Could not create the agent: ${err instanceof Error ? err.message : err}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="ax-h2">New agent</h2>
      <Field label="Name">
        <input className="ax-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Morning briefing" autoFocus />
      </Field>
      <Field label="Start from" hint={chosen?.description}>
        {templates === null ? (
          <div className="ax-skeleton" style={{ height: 38 }} />
        ) : templates.length === 0 ? (
          <span className="ax-faint" style={{ fontSize: 13 }}>No templates are available; the agent starts empty.</span>
        ) : (
          <select className="ax-select" value={template} onChange={(e) => setTemplate(e.target.value)}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="ax-btn ax-btn--ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="ax-btn ax-btn--primary" disabled={busy || !name.trim()}>
          Create
        </button>
      </div>
    </form>
  );
}

function Talk({ agent }: { agent: ManagedAgent }) {
  const [messages, setMessages] = useState<AgentMessage[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [partial, setPartial] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    fetchAgentMessages(agent.id)
      .then(setMessages)
      .catch(() => setMessages([]));
  }, [agent.id]);
  useEffect(() => {
    setMessages(null);
    load();
  }, [load]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, partial]);

  const submit = async () => {
    const content = text.trim();
    if (!content || busy) return;
    setText('');
    setBusy(true);
    setPartial('');
    setMessages((m) => [
      ...(m ?? []),
      {
        id: `local-${Date.now()}`,
        agent_id: agent.id,
        direction: 'user_to_agent',
        content,
        mode: 'immediate',
        status: 'pending',
        created_at: Date.now() / 1000,
      },
    ]);
    try {
      await sendAgentMessage(agent.id, content, 'immediate', {
        onProgress: setProgress,
        onContentDelta: (_d, full) => setPartial(full),
      });
    } catch (err) {
      toast.error(`The agent did not answer: ${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
      setProgress('');
      setPartial('');
      load();
    }
  };

  return (
    <div className="ax-agent__talk">
      <div ref={listRef} className="ax-agent__msgs">
        {messages === null ? (
          <div className="ax-skeleton" style={{ height: 80 }} />
        ) : messages.length === 0 && !busy ? (
          <Empty title={`Nothing said to ${agent.name} yet`}>Ask it something or give it an instruction below.</Empty>
        ) : (
          messages.map((m) =>
            m.direction === 'user_to_agent' ? (
              <article key={m.id} className="ax-msg ax-msg--user">
                <div className="ax-msg__who">
                  You <span style={{ fontWeight: 400 }}>{relativeTime(m.created_at * 1000)}</span>
                </div>
                <div className="ax-msg__user">{m.content}</div>
              </article>
            ) : (
              <article key={m.id} className="ax-msg ax-msg--aurix">
                <div className="ax-msg__who">{agent.name}</div>
                <Markdown text={m.content} />
              </article>
            ),
          )
        )}
        {busy && (
          <article className="ax-msg ax-msg--aurix" aria-busy="true">
            <div className="ax-msg__who">{agent.name}</div>
            {partial ? <Markdown text={partial} /> : <p className="ax-faint" style={{ fontSize: 13 }}>{progress || 'Working…'}</p>}
          </article>
        )}
      </div>
      <form
        className="ax-composer__box"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder={`Message ${agent.name}`}
          aria-label={`Message ${agent.name}`}
        />
        <button type="submit" className="ax-composer__send" disabled={busy || !text.trim()} aria-label="Send">
          <ArrowUp size={17} />
        </button>
      </form>
    </div>
  );
}

function Tasks({ agent }: { agent: ManagedAgent }) {
  const [tasks, setTasks] = useState<AgentTask[] | null>(null);
  useEffect(() => {
    fetchAgentTasks(agent.id)
      .then(setTasks)
      .catch(() => setTasks([]));
  }, [agent.id, agent.updated_at]);
  if (tasks === null) return <div className="ax-skeleton" style={{ height: 80 }} />;
  if (tasks.length === 0) return <Empty title="No tasks">Tasks appear when the agent plans its work.</Empty>;
  return (
    <ul className="ax-agent__list">
      {tasks.map((t) => (
        <li key={t.id}>
          <span className={t.status === 'completed' ? 'ax-tag ax-tag--ok' : t.status === 'failed' ? 'ax-tag ax-tag--fault' : t.status === 'active' ? 'ax-tag ax-tag--cyan' : 'ax-tag'}>
            {t.status === 'completed' ? 'Done' : t.status === 'failed' ? 'Failed' : t.status === 'active' ? 'Working' : 'Waiting'}
          </span>
          <span style={{ flex: 1 }}>{t.description}</span>
          <span className="ax-faint ax-num">{relativeTime(t.created_at * 1000)}</span>
        </li>
      ))}
    </ul>
  );
}

function Runs({ agent }: { agent: ManagedAgent }) {
  const [runs, setRuns] = useState<AgentTrace[] | null>(null);
  useEffect(() => {
    fetchAgentTraces(agent.id, 30)
      .then(setRuns)
      .catch(() => setRuns([]));
  }, [agent.id, agent.updated_at]);
  if (runs === null) return <div className="ax-skeleton" style={{ height: 80 }} />;
  if (runs.length === 0) return <Empty title="No runs yet">Start the agent to see its runs here.</Empty>;
  return (
    <ul className="ax-agent__list">
      {runs.map((r) => (
        <li key={r.id}>
          <span className={r.outcome === 'success' ? 'ax-tag ax-tag--ok' : r.outcome === 'error' || r.outcome === 'failure' ? 'ax-tag ax-tag--fault' : 'ax-tag'}>
            {r.outcome || 'unknown'}
          </span>
          <span style={{ flex: 1 }} className="ax-num">
            {r.steps} steps in {r.duration.toFixed(1)} s{r.error_message ? `: ${r.error_message}` : ''}
          </span>
          <span className="ax-faint ax-num">{relativeTime(r.started_at * 1000)}</span>
        </li>
      ))}
    </ul>
  );
}

type Tab = 'talk' | 'tasks' | 'runs';

function Detail({ agent, onChanged, onDeleted }: { agent: ManagedAgent; onChanged: () => void; onDeleted: () => void }) {
  const [tab, setTab] = useState<Tab>('talk');
  const [busy, setBusy] = useState(false);
  const st = STATUS[agent.status] ?? STATUS.idle;
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(`${label} failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <div className="ax-split__detail">
      <header className="ax-agent__head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 className="ax-h2" style={{ fontSize: 18 }}>
              {agent.name}
            </h2>
            <span className={st.cls}>{st.label}</span>
          </div>
          <p className="ax-faint" style={{ fontSize: 12.5, marginTop: 3 }}>
            {agent.agent_type}, {schedule(agent).toLowerCase()}
            {agent.last_run_at ? `, last run ${relativeTime(agent.last_run_at * 1000)}` : ''}
          </p>
          {agent.status === 'running' && agent.current_activity && (
            <p style={{ fontSize: 13, marginTop: 6, color: 'var(--ax-cyan)' }}>{agent.current_activity}</p>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <button type="button" className="ax-btn ax-btn--sm" disabled={busy || agent.status === 'running'} onClick={() => void act('Start', () => runManagedAgent(agent.id))}>
            <Play size={13} /> Run now
          </button>
          {agent.status === 'paused' ? (
            <button type="button" className="ax-btn ax-btn--sm" disabled={busy} onClick={() => void act('Resume', () => resumeManagedAgent(agent.id))}>
              <Play size={13} /> Resume
            </button>
          ) : (
            <button type="button" className="ax-btn ax-btn--sm" disabled={busy} onClick={() => void act('Pause', () => pauseManagedAgent(agent.id))}>
              <Pause size={13} /> Pause
            </button>
          )}
          {(agent.status === 'error' || agent.status === 'stalled' || agent.status === 'needs_attention') && (
            <button type="button" className="ax-btn ax-btn--sm" disabled={busy} onClick={() => void act('Recovery', () => recoverManagedAgent(agent.id))}>
              <RotateCcw size={13} /> Recover
            </button>
          )}
          <ConfirmButton
            className="ax-btn ax-btn--ghost ax-btn--sm"
            confirmLabel="Delete for good?"
            disabled={busy}
            onConfirm={() =>
              void deleteManagedAgent(agent.id)
                .then(() => {
                  toast.success(`Deleted ${agent.name}.`);
                  onDeleted();
                })
                .catch((err) => toast.error(`Could not delete: ${err instanceof Error ? err.message : err}`))
            }
          >
            <Trash2 size={13} />
          </ConfirmButton>
        </div>
      </header>
      <dl className="ax-stats ax-agent__stats">
        <div>
          <dt>Runs</dt>
          <dd className="ax-num">{(agent.total_runs ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Tokens</dt>
          <dd className="ax-num">{(agent.total_tokens ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd className="ax-num">{agent.total_cost ? `$${agent.total_cost.toFixed(2)}` : '$0.00'}</dd>
        </div>
      </dl>
      <div className="ax-tabs" role="tablist" aria-label={agent.name} style={{ padding: '0 24px' }}>
        {(
          [
            ['talk', 'Talk'],
            ['tasks', 'Tasks'],
            ['runs', 'Runs'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className="ax-tabs__tab" onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="ax-agent__body">
        {tab === 'talk' ? <Talk agent={agent} /> : tab === 'tasks' ? <Tasks agent={agent} /> : <Runs agent={agent} />}
      </div>
    </div>
  );
}

export function Agents() {
  const [agents, setAgents] = useState<ManagedAgent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const list = (await fetchManagedAgents()).filter((a) => a.status !== 'archived');
      setAgents(list);
      setError(null);
      setSelected((cur) => (cur && list.some((a) => a.id === cur) ? cur : list[0]?.id ?? null));
    } catch (err) {
      setAgents([]);
      setError(err instanceof Error ? err.message : 'unavailable');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // While an agent runs, refresh every 3 s so its status and activity stay current.
  const anyRunning = agents?.some((a) => a.status === 'running') ?? false;
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 3000);
    return () => clearInterval(id);
  }, [anyRunning, load]);

  const current = agents?.find((a) => a.id === selected) ?? null;

  return (
    <div className="ax-split">
      <div className="ax-split__list">
        <div className="ax-convlist__head" style={{ justifyContent: 'space-between' }}>
          <h1 className="ax-h2">Agents</h1>
          <div style={{ display: 'flex', gap: 2 }}>
            <button type="button" className="ax-icon-btn" title="Channels, learning and credentials" aria-label="Agent workshop" onClick={() => navigate('/agents/advanced')}>
              <Settings2 size={16} />
            </button>
            <button type="button" className="ax-icon-btn" title="New agent" aria-label="New agent" onClick={() => setCreating(true)}>
              <Plus size={18} />
            </button>
          </div>
        </div>
        <div className="ax-convlist__body">
          {error && <Notice tone="fault">Agents could not be loaded: {error}</Notice>}
          {agents === null ? (
            <div className="ax-skeleton" style={{ height: 60, margin: 8 }} />
          ) : agents.length === 0 ? (
            <p className="ax-faint" style={{ padding: '12px 14px', fontSize: 13, lineHeight: 1.55 }}>
              No agents yet. An agent is a helper that works on one job on its own, on a schedule or when you ask.
            </p>
          ) : (
            agents.map((a) => {
              const st = STATUS[a.status] ?? STATUS.idle;
              return (
                <button
                  key={a.id}
                  type="button"
                  className="ax-row"
                  aria-current={a.id === selected && !creating}
                  onClick={() => {
                    setCreating(false);
                    setSelected(a.id);
                  }}
                >
                  <span className="ax-dot" style={{ color: st.color }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="ax-convlist__title">{a.name}</span>
                    <span className="ax-convlist__snippet">
                      {st.label}
                      {a.last_run_at ? `, ran ${relativeTime(a.last_run_at * 1000)}` : ''}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
      {creating ? (
        <div className="ax-split__detail" style={{ padding: 28, overflowY: 'auto' }}>
          <CreateAgent
            onCancel={() => setCreating(false)}
            onCreated={(a) => {
              setCreating(false);
              setSelected(a.id);
              void load();
            }}
          />
        </div>
      ) : current ? (
        <Detail key={current.id} agent={current} onChanged={() => void load()} onDeleted={() => void load()} />
      ) : (
        <div className="ax-split__detail" style={{ justifyContent: 'center' }}>
          <Empty
            title="No agent selected"
            action={
              <button type="button" className="ax-btn ax-btn--primary" onClick={() => setCreating(true)}>
                <Plus size={16} /> New agent
              </button>
            }
          >
            Agents run jobs on their own, such as a daily briefing or watching an inbox, and report back.
          </Empty>
        </div>
      )}
    </div>
  );
}
