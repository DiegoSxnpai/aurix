import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useAppStore } from '../../lib/store';
import { Message } from '../conversation/Message';
import { Composer } from '../conversation/Composer';
import { ConfirmButton, Empty, relativeTime } from '../ui';
import type { Conversation } from '../../types';

interface Hit {
  conv: Conversation;
  snippet: string | null;
}

/** Full-text search over titles and every message, newest first. */
export function searchConversations(list: Conversation[], query: string): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return list.map((conv) => ({ conv, snippet: lastLine(conv) }));
  const hits: Hit[] = [];
  for (const conv of list) {
    if (conv.title.toLowerCase().includes(q)) {
      hits.push({ conv, snippet: lastLine(conv) });
      continue;
    }
    for (const m of conv.messages) {
      const i = m.content.toLowerCase().indexOf(q);
      if (i >= 0) {
        const start = Math.max(0, i - 40);
        const end = Math.min(m.content.length, i + q.length + 60);
        hits.push({
          conv,
          snippet: `${start > 0 ? '…' : ''}${m.content.slice(start, end).replace(/\s+/g, ' ')}${end < m.content.length ? '…' : ''}`,
        });
        break;
      }
    }
  }
  return hits;
}

function lastLine(conv: Conversation): string | null {
  const last = conv.messages[conv.messages.length - 1];
  if (!last) return null;
  const text = last.content.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 110) : null;
}

/** Group label for a timestamp. */
export function dayGroup(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today.getTime() - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return 'This week';
  if (diffDays < 31) return 'This month';
  return 'Earlier';
}

function ConversationList({ activeId }: { activeId: string | null }) {
  const conversations = useAppStore((s) => s.conversations);
  const deleteConversation = useAppStore((s) => s.deleteConversation);
  const streamingId = useAppStore((s) => (s.streamState.isStreaming ? s.streamState.conversationId : null));
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const hits = useMemo(() => searchConversations(conversations, query), [conversations, query]);
  const groups = useMemo(() => {
    const map = new Map<string, Hit[]>();
    for (const h of hits) {
      const g = dayGroup(h.conv.updatedAt);
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(h);
    }
    return [...map.entries()];
  }, [hits]);

  return (
    <div className="ax-split__list">
      <div className="ax-convlist__head">
        <div className="ax-convlist__search">
          <Search size={15} />
          <input
            className="ax-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search all conversations"
            aria-label="Search all conversations"
          />
        </div>
        <button
          type="button"
          className="ax-icon-btn"
          title="New conversation"
          aria-label="New conversation"
          onClick={() => {
            const s = useAppStore.getState();
            const id = s.createConversation(s.selectedModel);
            navigate(`/conversations/${id}`);
          }}
        >
          <Plus size={18} />
        </button>
      </div>
      <div className="ax-convlist__body">
        {hits.length === 0 ? (
          <p className="ax-faint" style={{ padding: '18px 14px', fontSize: 13 }}>
            {query ? `Nothing matches "${query}".` : 'No conversations yet.'}
          </p>
        ) : (
          groups.map(([label, items]) => (
            <section key={label} className="ax-convlist__group">
              <h3 className="ax-convlist__label">{label}</h3>
              {items.map(({ conv, snippet }) => (
                <div key={conv.id} className="ax-convlist__item">
                  <button
                    type="button"
                    className="ax-row"
                    aria-current={conv.id === activeId}
                    onClick={() => navigate(`/conversations/${conv.id}`)}
                  >
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="ax-convlist__title">
                        {conv.id === streamingId && <span className="ax-dot" style={{ color: 'var(--ax-cyan)' }} />}
                        {conv.title}
                      </span>
                      {snippet && <span className="ax-convlist__snippet">{snippet}</span>}
                    </span>
                    <span className="ax-convlist__time ax-num">{relativeTime(conv.updatedAt)}</span>
                  </button>
                  <ConfirmButton
                    className="ax-icon-btn ax-convlist__del"
                    title="Delete conversation"
                    confirmLabel="Delete?"
                    disabled={conv.id === streamingId}
                    onConfirm={() => {
                      deleteConversation(conv.id);
                      if (conv.id === activeId) navigate('/conversations');
                    }}
                  >
                    <Trash2 size={14} />
                  </ConfirmButton>
                </div>
              ))}
            </section>
          ))
        )}
      </div>
    </div>
  );
}

function Title({ conv }: { conv: Conversation }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(conv.title);
  const rename = useAppStore((s) => s.renameConversation);
  useEffect(() => setValue(conv.title), [conv.title]);
  if (editing) {
    return (
      <input
        className="ax-input"
        autoFocus
        value={value}
        aria-label="Conversation title"
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          rename(conv.id, value);
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setValue(conv.title);
            setEditing(false);
          }
        }}
        style={{ maxWidth: 480, fontSize: 16, fontWeight: 600 }}
      />
    );
  }
  return (
    <button type="button" className="ax-thread__title" onClick={() => setEditing(true)} title="Rename">
      {conv.title}
    </button>
  );
}

function Thread({ conv }: { conv: Conversation }) {
  const messages = useAppStore((s) => s.messages);
  const stream = useAppStore((s) => s.streamState);
  const deleteConversation = useAppStore((s) => s.deleteConversation);
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const live = stream.isStreaming && stream.conversationId === conv.id;

  useEffect(() => {
    stick.current = true;
  }, [conv.id]);
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, stream.content, conv.id]);

  return (
    <div className="ax-split__detail">
      <header className="ax-thread__head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <Title conv={conv} />
          <div className="ax-faint ax-num" style={{ fontSize: 12, marginTop: 2 }}>
            {messages.length} messages, started {relativeTime(conv.createdAt)}
          </div>
        </div>
        <ConfirmButton
          className="ax-btn ax-btn--ghost ax-btn--sm"
          confirmLabel="Delete for good?"
          disabled={live}
          onConfirm={() => {
            deleteConversation(conv.id);
            navigate('/conversations');
          }}
        >
          <Trash2 size={14} /> Delete
        </ConfirmButton>
      </header>
      <div
        ref={listRef}
        className="ax-thread__list"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="ax-thread__inner">
          {messages.length === 0 ? (
            <Empty title="An empty conversation">Ask something or press the microphone to speak.</Empty>
          ) : (
            messages.map((m, i) => (
              <Message key={m.id} message={m} live={live && i === messages.length - 1 && m.role === 'assistant'} />
            ))
          )}
        </div>
      </div>
      <div className="ax-thread__composer">
        <Composer voice="insert" variant="thread" autoFocus />
      </div>
    </div>
  );
}

export function Conversations() {
  const { id } = useParams();
  const conversations = useAppStore((s) => s.conversations);
  const activeId = useAppStore((s) => s.activeId);
  const selectConversation = useAppStore((s) => s.selectConversation);
  const navigate = useNavigate();

  // The URL names the open conversation; without one, show the active conversation.
  useEffect(() => {
    if (id && id !== activeId && conversations.some((c) => c.id === id)) selectConversation(id);
    if (!id && activeId && conversations.some((c) => c.id === activeId)) navigate(`/conversations/${activeId}`, { replace: true });
  }, [id, activeId, conversations, selectConversation, navigate]);

  const current = conversations.find((c) => c.id === (id ?? activeId));

  return (
    <div className="ax-split">
      <ConversationList activeId={current?.id ?? null} />
      {current ? (
        <Thread conv={current} />
      ) : (
        <div className="ax-split__detail" style={{ justifyContent: 'center' }}>
          <Empty
            title={id ? 'This conversation no longer exists' : 'No conversation open'}
            action={
              <button
                type="button"
                className="ax-btn ax-btn--primary"
                onClick={() => {
                  const s = useAppStore.getState();
                  navigate(`/conversations/${s.createConversation(s.selectedModel)}`);
                }}
              >
                <Plus size={16} /> New conversation
              </button>
            }
          >
            Pick one on the left or start a new one. Conversations are stored on this device.
          </Empty>
        </div>
      )}
    </div>
  );
}
