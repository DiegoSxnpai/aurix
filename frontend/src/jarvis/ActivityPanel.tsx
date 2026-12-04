import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../lib/store';
import type { LogEntry, ToolCallInfo } from '../types';

const RECENT = 7;

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function ToolRow({ call }: { call: ToolCallInfo }) {
  const status = call.status === 'running' ? 'Running' : call.status === 'success' ? 'Done' : 'Failed';
  return (
    <li className={`jv-tool jv-tool--${call.status}`}>
      <span className="jv-tool__name">{call.tool}</span>
      <span className="jv-tool__status">
        {status}
        {call.latency !== undefined && call.status !== 'running' ? ` in ${call.latency.toFixed(1)} s` : ''}
      </span>
    </li>
  );
}

function LogRow({ entry }: { entry: LogEntry }) {
  return (
    <li className={`jv-log jv-log--${entry.level}`}>
      <time dateTime={new Date(entry.timestamp).toISOString()}>{clock(entry.timestamp)}</time>
      <span className="jv-log__msg" title={entry.message}>
        {entry.message}
      </span>
    </li>
  );
}

export function ActivityPanel() {
  const navigate = useNavigate();
  const toggleSystemPanel = useAppStore((s) => s.toggleSystemPanel);
  const { streaming, tools } = useAppStore(
    useShallow((s) => ({ streaming: s.streamState.isStreaming, tools: s.streamState.activeToolCalls })),
  );
  const logEntries = useAppStore((s) => s.logEntries);
  const recent = logEntries.slice(-RECENT).reverse();

  return (
    <section className="jv-panel jv-panel--grow" aria-labelledby="jv-activity-title">
      <header className="jv-panel__head">
        <h2 id="jv-activity-title">Activity</h2>
        <button type="button" className="jv-link" onClick={() => navigate('/logs')}>
          All logs
        </button>
      </header>

      {streaming && tools.length > 0 && (
        <div className="jv-block">
          <h3 className="jv-block__title">Tools in this reply</h3>
          <ul className="jv-tools">
            {tools.map((t) => (
              <ToolRow key={t.id} call={t} />
            ))}
          </ul>
        </div>
      )}

      {recent.length > 0 ? (
        <ul className="jv-logs">
          {recent.map((e, i) => (
            <LogRow key={`${e.timestamp}-${i}`} entry={e} />
          ))}
        </ul>
      ) : (
        <p className="jv-panel__note">Requests, tool calls and errors from this session appear here.</p>
      )}

      <footer className="jv-panel__foot">
        <button type="button" className="jv-link" onClick={toggleSystemPanel}>
          Energy and cost
        </button>
      </footer>
    </section>
  );
}
