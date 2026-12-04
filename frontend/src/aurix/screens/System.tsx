import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchModels, fetchSavings, getBase } from '../../lib/api';
import { useAppStore } from '../../lib/store';
import { useAurixStore } from '../state/core';
import { useSystemStream } from '../system/systemStream';
import { Hardware } from '../system/Hardware';
import { formatUptime } from '../system/format';
import { Notice, ScreenHead } from '../ui';

function StreamTag({ status }: { status: 'connecting' | 'live' | 'unavailable' }) {
  if (status === 'live')
    return (
      <span className="ax-tag ax-tag--ok">
        <span className="ax-dot" /> Live, every 2 s
      </span>
    );
  if (status === 'connecting') return <span className="ax-tag">Connecting…</span>;
  return <span className="ax-tag ax-tag--fault">Unavailable</span>;
}

function Models() {
  const models = useAppStore((s) => s.models);
  const loading = useAppStore((s) => s.modelsLoading);
  const selected = useAppStore((s) => s.selectedModel);
  const setSelected = useAppStore((s) => s.setSelectedModel);
  const setModels = useAppStore((s) => s.setModels);
  const serverInfo = useAppStore((s) => s.serverInfo);
  const [refreshing, setRefreshing] = useState(false);

  const groups = new Map<string, typeof models>();
  for (const m of models) {
    const owner = m.owned_by || 'other';
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner)!.push(m);
  }

  return (
    <section className="ax-panel ax-system__block">
      <header className="ax-system__blockhead">
        <h2 className="ax-h2">Models</h2>
        <button
          type="button"
          className="ax-btn ax-btn--ghost ax-btn--sm"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            try {
              setModels(await fetchModels());
            } finally {
              setRefreshing(false);
            }
          }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </header>
      {serverInfo && (
        <dl className="ax-kv" style={{ marginBottom: 14 }}>
          <dt>Engine</dt>
          <dd>{serverInfo.engine}</dd>
          <dt>Backend default</dt>
          <dd>{serverInfo.model || 'none'}</dd>
          {serverInfo.agent && (
            <>
              <dt>Agent</dt>
              <dd>{serverInfo.agent}</dd>
            </>
          )}
        </dl>
      )}
      {loading && models.length === 0 ? (
        <p className="ax-faint">Loading models…</p>
      ) : models.length === 0 ? (
        <p className="ax-faint">The backend reports no models. Add a provider key or a local model in Settings.</p>
      ) : (
        <div className="ax-models">
          {[...groups.entries()].map(([owner, list]) => (
            <div key={owner} className="ax-models__group">
              {groups.size > 1 && (
                <h3 className="ax-faint" style={{ fontSize: 12, fontWeight: 500 }}>
                  {owner}
                </h3>
              )}
              {list.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="ax-row"
                  aria-current={m.id === selected}
                  onClick={() => setSelected(m.id)}
                  title={m.id === selected ? 'In use' : 'Use this model'}
                >
                  <span className="ax-dot" style={{ color: m.id === selected ? 'var(--ax-cyan)' : 'var(--ax-g4)' }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.id}</span>
                  {m.id === selected && <span className="ax-tag ax-tag--cyan">In use</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Usage() {
  const savings = useAppStore((s) => s.savings);
  const setSavings = useAppStore((s) => s.setSavings);
  const [error, setError] = useState(false);
  useEffect(() => {
    fetchSavings()
      .then((d) => {
        setSavings(d);
        setError(false);
      })
      .catch(() => setError(true));
  }, [setSavings]);
  return (
    <section className="ax-panel ax-system__block">
      <header className="ax-system__blockhead">
        <h2 className="ax-h2">Local models</h2>
      </header>
      <p className="ax-faint" style={{ fontSize: 12.5, lineHeight: 1.5, marginTop: -6, marginBottom: 14 }}>
        Requests answered on this computer since the backend started. Cloud models are not counted here.
      </p>
      {error && !savings ? (
        <p className="ax-faint">These figures are not available from this backend.</p>
      ) : !savings ? (
        <p className="ax-faint">Loading…</p>
      ) : (
        <dl className="ax-stats">
          <div>
            <dt>Requests</dt>
            <dd className="ax-num">{savings.total_calls.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Tokens in</dt>
            <dd className="ax-num">{savings.total_prompt_tokens.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Tokens out</dt>
            <dd className="ax-num">{savings.total_completion_tokens.toLocaleString()}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

export function System() {
  const { status, reading, cpuHistory, gpuHistory, problem } = useSystemStream(2);
  const online = useAurixStore((s) => s.online);

  return (
    <div className="ax-screen">
      <div className="ax-screen__inner">
        <ScreenHead
          title="System"
          lede={
            reading
              ? `${reading.platform}, up ${formatUptime(reading.uptime_s)}${reading.processes ? `, ${reading.processes} processes` : ''}.`
              : 'The computer AURIX runs on, measured live, and the models it can use.'
          }
          actions={<StreamTag status={status} />}
        />
        {status === 'unavailable' && problem && (
          <div style={{ marginBottom: 16 }}>
            <Notice tone="fault">{problem}. AURIX retries on its own.</Notice>
          </div>
        )}
        {reading ? (
          <Hardware r={reading} cpuHistory={cpuHistory} gpuHistory={gpuHistory} />
        ) : (
          <div className="ax-tiles">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`ax-skeleton ${i < 2 ? 'ax-tile--wide' : ''}`} style={{ height: 160 }} />
            ))}
          </div>
        )}

        <div className="ax-system__lower">
          <Models />
          <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
            <Usage />
            <section className="ax-panel ax-system__block">
              <header className="ax-system__blockhead">
                <h2 className="ax-h2">Backend</h2>
                {online === true ? (
                  <span className="ax-tag ax-tag--ok">
                    <span className="ax-dot" /> Reachable
                  </span>
                ) : online === false ? (
                  <span className="ax-tag ax-tag--fault">Not reachable</span>
                ) : (
                  <span className="ax-tag">Checking</span>
                )}
              </header>
              <dl className="ax-kv">
                <dt>Address</dt>
                <dd className="ax-num">{getBase() || window.location.origin}</dd>
              </dl>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
