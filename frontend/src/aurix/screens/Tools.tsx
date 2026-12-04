import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { KeyRound, Plug, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  deleteToolCredential,
  fetchAvailableTools,
  saveToolCredentials,
  type ToolInfo,
} from '../../lib/api';
import {
  disconnectSourceUntilComplete,
  getSyncStatus,
  listConnectors,
  triggerSync,
} from '../../lib/connectors-api';
import type { ConnectorInfo, SyncStatus } from '../../types/connectors';
import { ConfirmButton, Empty, Notice, ScreenHead, relativeTime } from '../ui';

function CredentialForm({ tool, onSaved }: { tool: ToolInfo; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const filled = Object.values(values).some((v) => v.trim());
  return (
    <form
      className="ax-tool__creds"
      onSubmit={async (e) => {
        e.preventDefault();
        const creds = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
        if (Object.keys(creds).length === 0) return;
        setBusy(true);
        try {
          await saveToolCredentials(tool.name, creds);
          toast.success(`Saved the keys for ${tool.name}.`);
          setValues({});
          onSaved();
        } catch (err) {
          toast.error(`Could not save: ${err instanceof Error ? err.message : err}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      {tool.credential_keys.map((k) => (
        <label key={k} className="ax-field">
          <span className="ax-field__label">{k}</span>
          <input
            className="ax-input"
            type="password"
            autoComplete="off"
            value={values[k] ?? ''}
            placeholder={tool.configured ? 'Saved. Type to replace it' : 'Paste the key'}
            onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
          />
        </label>
      ))}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {tool.configured && (
          <ConfirmButton
            confirmLabel="Remove the keys?"
            onConfirm={async () => {
              try {
                for (const k of tool.credential_keys) await deleteToolCredential(tool.name, k);
                toast.success(`Removed the keys for ${tool.name}.`);
                onSaved();
              } catch (err) {
                toast.error(`Could not remove: ${err instanceof Error ? err.message : err}`);
              }
            }}
          >
            Remove keys
          </ConfirmButton>
        )}
        <button type="submit" className="ax-btn ax-btn--primary ax-btn--sm" disabled={busy || !filled}>
          Save
        </button>
      </div>
    </form>
  );
}

function ToolsList() {
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTools(await fetchAvailableTools());
      setError(null);
    } catch (err) {
      setTools([]);
      setError(err instanceof Error ? err.message : 'unavailable');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, ToolInfo[]>();
    for (const t of tools ?? []) {
      if (q && !`${t.name} ${t.description} ${t.category}`.toLowerCase().includes(q)) continue;
      const cat = t.category || 'other';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(t);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [tools, query]);

  if (tools === null) return <div className="ax-skeleton" style={{ height: 200 }} />;
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {error && <Notice tone="fault">Tools could not be loaded: {error}</Notice>}
      <div className="ax-convlist__search" style={{ maxWidth: 420 }}>
        <Search size={15} />
        <input className="ax-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a tool" aria-label="Find a tool" />
      </div>
      {groups.length === 0 ? (
        <Empty title="No tools found">{query ? 'Try another word.' : 'The backend reports no tools.'}</Empty>
      ) : (
        groups.map(([cat, list]) => (
          <section key={cat}>
            <h2 className="ax-tools__cat">
              {cat.replace(/[_-]/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}
              <span className="ax-faint ax-num"> {list.length}</span>
            </h2>
            <ul className="ax-tools__grid">
              {list.map((t) => {
                const needsKeys = t.requires_credentials && t.credential_keys.length > 0;
                return (
                  <li key={t.name} className="ax-panel ax-tool">
                    <div className="ax-tool__head">
                      <span className="ax-tool__name">{t.name}</span>
                      {t.source === 'channel' && <span className="ax-tag ax-tag--violet">Channel</span>}
                      {needsKeys ? (
                        t.configured ? (
                          <span className="ax-tag ax-tag--ok">Ready</span>
                        ) : (
                          <span className="ax-tag">Needs a key</span>
                        )
                      ) : (
                        <span className="ax-tag ax-tag--ok">Ready</span>
                      )}
                    </div>
                    <p className="ax-tool__desc">{t.description || 'No description.'}</p>
                    {needsKeys && (
                      <>
                        <button
                          type="button"
                          className="ax-btn ax-btn--ghost ax-btn--sm"
                          style={{ justifySelf: 'start', marginLeft: -8 }}
                          aria-expanded={open === t.name}
                          onClick={() => setOpen(open === t.name ? null : t.name)}
                        >
                          <KeyRound size={13} /> {t.configured ? 'Change keys' : 'Add keys'}
                        </button>
                        {open === t.name && (
                          <CredentialForm
                            tool={t}
                            onSaved={() => {
                              setOpen(null);
                              void load();
                            }}
                          />
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Sources() {
  const [list, setList] = useState<ConnectorInfo[] | null>(null);
  const [status, setStatus] = useState<Record<string, SyncStatus | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const all = await listConnectors();
      setList(all);
      setError(null);
      const connected = all.filter((c) => c.connected);
      const entries = await Promise.all(
        connected.map(async (c) => [c.connector_id, await getSyncStatus(c.connector_id).catch(() => null)] as const),
      );
      setStatus(Object.fromEntries(entries));
    } catch (err) {
      setList([]);
      setError(err instanceof Error ? err.message : 'unavailable');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const connected = (list ?? []).filter((c) => c.connected);
  const available = (list ?? []).filter((c) => !c.connected);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {error && <Notice tone="fault">Sources could not be loaded: {error}</Notice>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <p className="ax-faint" style={{ fontSize: 13, flex: 1 }}>
          Sources are indexed on this computer so AURIX can search them while it answers.
        </p>
        <button type="button" className="ax-btn ax-btn--primary" onClick={() => navigate('/tools/sources')}>
          <Plug size={15} /> Connect a source
        </button>
      </div>
      {list === null ? (
        <div className="ax-skeleton" style={{ height: 140 }} />
      ) : connected.length === 0 ? (
        <Empty title="No sources connected">
          {available.length > 0
            ? `${available.length} kinds of source can be connected, for example ${available
                .slice(0, 3)
                .map((c) => c.display_name)
                .join(', ')}.`
            : 'This backend offers no sources.'}
        </Empty>
      ) : (
        <ul className="ax-tools__grid">
          {connected.map((c) => {
            const s = status[c.connector_id];
            return (
              <li key={c.connector_id} className="ax-panel ax-tool">
                <div className="ax-tool__head">
                  <span className="ax-tool__name">{c.display_name}</span>
                  {s?.state === 'syncing' ? (
                    <span className="ax-tag ax-tag--cyan">Syncing</span>
                  ) : s?.state === 'error' ? (
                    <span className="ax-tag ax-tag--fault">Sync failed</span>
                  ) : (
                    <span className="ax-tag ax-tag--ok">Connected</span>
                  )}
                </div>
                <p className="ax-tool__desc ax-num">
                  {s
                    ? `${s.items_synced.toLocaleString()} items indexed${s.last_sync ? `, last sync ${relativeTime(new Date(s.last_sync).getTime())}` : ''}`
                    : `${(c.chunks ?? 0).toLocaleString()} passages indexed`}
                </p>
                {s?.error && <p className="ax-tool__desc" style={{ color: 'var(--ax-fault)' }}>{s.error}</p>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="ax-btn ax-btn--sm"
                    disabled={!!busy[c.connector_id]}
                    onClick={async () => {
                      setBusy((b) => ({ ...b, [c.connector_id]: 'sync' }));
                      try {
                        const r = await triggerSync(c.connector_id);
                        toast.success(`${c.display_name}: ${r.chunks_indexed} passages indexed.`);
                      } catch (err) {
                        toast.error(`Sync failed: ${err instanceof Error ? err.message : err}`);
                      } finally {
                        setBusy((b) => ({ ...b, [c.connector_id]: '' }));
                        void load();
                      }
                    }}
                  >
                    <RefreshCw size={13} /> {busy[c.connector_id] === 'sync' ? 'Syncing…' : 'Sync now'}
                  </button>
                  <ConfirmButton
                    confirmLabel="Disconnect?"
                    disabled={!!busy[c.connector_id]}
                    onConfirm={async () => {
                      setBusy((b) => ({ ...b, [c.connector_id]: 'disconnect' }));
                      try {
                        await disconnectSourceUntilComplete(c.connector_id);
                        toast.success(`${c.display_name} disconnected.`);
                      } catch (err) {
                        toast.error(`Could not disconnect: ${err instanceof Error ? err.message : err}`);
                      } finally {
                        setBusy((b) => ({ ...b, [c.connector_id]: '' }));
                        void load();
                      }
                    }}
                  >
                    Disconnect
                  </ConfirmButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type Tab = 'tools' | 'sources';

export function Tools() {
  const [tab, setTab] = useState<Tab>('tools');
  return (
    <div className="ax-screen">
      <div className="ax-screen__inner">
        <ScreenHead
          title="Tools"
          lede="What AURIX can use while it works: its tools, the keys they need and the sources it may search. Actions that change something ask you first in Activity."
        />
        <div className="ax-tabs" role="tablist" aria-label="Tools">
          <button type="button" role="tab" aria-selected={tab === 'tools'} className="ax-tabs__tab" onClick={() => setTab('tools')}>
            Tools
          </button>
          <button type="button" role="tab" aria-selected={tab === 'sources'} className="ax-tabs__tab" onClick={() => setTab('sources')}>
            Sources
          </button>
        </div>
        <div style={{ marginTop: 22 }}>{tab === 'tools' ? <ToolsList /> : <Sources />}</div>
      </div>
    </div>
  );
}
