import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../lib/store';
import { stripThinkTags } from '../../lib/message-text';
import { AurixCore } from '../core/AurixCore';
import { useCoreView } from '../state/useCore';
import { Composer } from '../conversation/Composer';
import { Markdown, ToolRun } from '../conversation/Message';
import { relativeTime } from '../ui';
import type { ChatMessage } from '../../types';

function lastExchange(messages: ChatMessage[]): { user?: ChatMessage; reply?: ChatMessage } {
  let reply: ChatMessage | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && !reply) reply = m;
    if (m.role === 'user') return { user: m, reply: reply && reply.timestamp >= m.timestamp ? reply : undefined };
  }
  return { reply };
}

function Exchange() {
  const messages = useAppStore((s) => s.messages);
  const activeId = useAppStore((s) => s.activeId);
  const stream = useAppStore(
    useShallow((s) => ({ on: s.streamState.isStreaming, conv: s.streamState.conversationId, content: s.streamState.content })),
  );
  const navigate = useNavigate();
  const { user, reply } = useMemo(() => lastExchange(messages), [messages]);
  const live = stream.on && stream.conv === activeId;
  const replyText = stripThinkTags(live ? stream.content || reply?.content || '' : reply?.content ?? '');

  if (!user && !reply) {
    return (
      <div className="ax-home__hello">
        <p className="ax-home__hello-title">Hello. I'm AURIX.</p>
        <p className="ax-muted">
          Speak with the microphone below or type a message. Everything you say here is kept in Conversations.
        </p>
      </div>
    );
  }
  return (
    <div className="ax-exchange">
      {user && (
        <section className="ax-exchange__turn">
          <h2 className="ax-exchange__who">
            You <span className="ax-faint">{relativeTime(user.timestamp)}</span>
          </h2>
          <p className="ax-exchange__you" dir="auto">
            {user.content}
          </p>
        </section>
      )}
      <section className="ax-exchange__turn">
        <h2 className="ax-exchange__who">AURIX</h2>
        {replyText ? (
          <div className="ax-exchange__reply">
            <Markdown text={replyText} />
          </div>
        ) : live ? (
          <div className="ax-msg__pending">
            <span />
            <span />
            <span />
          </div>
        ) : (
          <p className="ax-faint">No reply yet.</p>
        )}
      </section>
      {activeId && (
        <button
          type="button"
          className="ax-btn ax-btn--ghost ax-btn--sm"
          style={{ justifySelf: 'start', marginLeft: -10, marginTop: 6 }}
          onClick={() => navigate(`/conversations/${activeId}`)}
        >
          Open the whole conversation
        </button>
      )}
    </div>
  );
}

function Now() {
  const messages = useAppStore((s) => s.messages);
  const stream = useAppStore(
    useShallow((s) => ({
      on: s.streamState.isStreaming,
      tools: s.streamState.activeToolCalls,
      elapsed: s.streamState.elapsedMs,
      phase: s.streamState.phase,
    })),
  );
  const logs = useAppStore((s) => s.logEntries);
  const last = useMemo(() => [...messages].reverse().find((m) => m.role === 'assistant'), [messages]);
  const tools = stream.on ? stream.tools : last?.toolCalls ?? [];
  const recent = useMemo(() => logs.slice(-5).reverse(), [logs]);
  const navigate = useNavigate();

  return (
    <div className="ax-now">
      <section>
        <h2 className="ax-now__title">Now</h2>
        {stream.on ? (
          <p className="ax-now__line">
            {stream.phase ? stream.phase.replace(/\.\.\.$/, '…') : 'Answering'}{' '}
            <span className="ax-faint ax-num">{(stream.elapsed / 1000).toFixed(1)} s</span>
          </p>
        ) : (
          <p className="ax-now__line ax-faint">Nothing running.</p>
        )}
        {tools.length > 0 && (
          <div className="ax-now__tools">
            <div className="ax-faint" style={{ fontSize: 12 }}>
              {stream.on ? 'Tools in this reply' : 'Tools in the last reply'}
            </div>
            {tools.map((t) => (
              <ToolRun key={t.id} call={t} />
            ))}
          </div>
        )}
      </section>
      <section>
        <h2 className="ax-now__title">Recently</h2>
        {recent.length === 0 ? (
          <p className="ax-faint ax-now__line">Nothing yet in this session.</p>
        ) : (
          <ul className="ax-now__log">
            {recent.map((e, i) => (
              <li key={`${e.timestamp}-${i}`} data-level={e.level}>
                <span className="ax-num ax-faint">
                  {new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span>{e.message}</span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="ax-btn ax-btn--ghost ax-btn--sm"
          style={{ marginLeft: -10, marginTop: 6 }}
          onClick={() => navigate('/activity')}
        >
          All activity
        </button>
      </section>
    </div>
  );
}

export function Home() {
  const view = useCoreView();
  const running = useAppStore((s) => s.streamState.activeToolCalls.filter((t) => t.status === 'running').length);

  return (
    <div className="ax-home" data-state={view.state}>
      <div className="ax-home__stage" aria-hidden="true">
        <AurixCore view={view} runningTools={running} />
      </div>
      <aside className="ax-home__left" aria-label="Current exchange">
        <Exchange />
      </aside>
      <div className="ax-home__status" role="status" aria-live="polite">
        <div className="ax-home__state">{view.label}</div>
        <div className="ax-home__detail">{view.detail}</div>
      </div>
      <aside className="ax-home__right" aria-label="What AURIX is doing">
        <Now />
      </aside>
      <div className="ax-home__dock">
        <Composer voice="send" variant="dock" placeholder="Type to AURIX instead" />
      </div>
    </div>
  );
}
