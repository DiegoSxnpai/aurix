import { useEffect, useRef } from 'react';
import { Outlet, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { checkHealth, getBase } from '../../lib/api';
import { useAppStore } from '../../lib/store';
import { shouldAutoplayFinishedReply, useTtsStore } from '../../lib/tts';
import { stripThinkTags } from '../../lib/message-text';
import { useAurixStore } from '../state/core';
import { useAurixBridge } from '../state/useCore';
import { useSignalSources } from '../state/sources';
import { useApprovalPolling } from '../state/approvals';
import { connectModelGuard } from '../conversation/engine';
import { TitleBar } from './TitleBar';

/** Ask the backend whether it is up: every 30 s, and when the window regains focus. */
function useBackendHealth(): void {
  useEffect(() => {
    let alive = true;
    const check = () =>
      checkHealth().then((ok) => {
        if (alive) useAurixStore.getState().setOnline(ok);
      });
    check();
    const id = setInterval(() => {
      if (!document.hidden) check();
    }, 30_000);
    window.addEventListener('focus', check);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener('focus', check);
    };
  }, []);
}

/**
 * Speak a finished reply when read-aloud autoplay is on. Only on the falling
 * edge of a stream in the open conversation, never for history on screen.
 */
function useReplyAutoplay(): void {
  const streamingConversation = useRef<string | null>(null);
  const voiceOutputEnabled = useAppStore((s) => s.settings.voiceOutputEnabled);
  useEffect(() => {
    if (voiceOutputEnabled) void useTtsStore.getState().ensureHealth();
  }, [voiceOutputEnabled]);
  // A reply that could not be spoken says why instead of staying silent.
  useEffect(
    () =>
      useTtsStore.subscribe((s, prev) => {
        if (s.error && (s.error !== prev.error || s.errorId !== prev.errorId)) toast.error(`AURIX could not speak: ${s.error}`);
      }),
    [],
  );
  useEffect(
    () =>
      useAppStore.subscribe((s) => {
        const last = s.messages[s.messages.length - 1];
        const tts = useTtsStore.getState();
        const justFinished = shouldAutoplayFinishedReply(
          streamingConversation.current,
          s.activeId,
          s.streamState.isStreaming,
          last,
          tts.autoSpokenId,
        );
        streamingConversation.current =
          s.streamState.isStreaming && s.streamState.conversationId === s.activeId ? s.activeId : null;
        if (!justFinished || !s.settings.voiceOutputEnabled || !s.settings.voiceAutoplay) return;
        if (!last || last.role !== 'assistant' || s.activeId === null) return;
        const conv = s.activeId;
        const id = last.id;
        void tts.ensureHealth().then(() => {
          const a = useAppStore.getState();
          const t = useTtsStore.getState();
          const current = a.messages[a.messages.length - 1];
          if (a.activeId !== conv || a.streamState.isStreaming) return;
          if (current?.id !== id || t.available !== true || t.autoSpokenId === id) return;
          const text = stripThinkTags(current.content);
          if (!text) return;
          t.markAutoSpoken(id);
          void t.speak(id, text);
        });
      }),
    [],
  );
}

function OfflineBanner() {
  const online = useAurixStore((s) => s.online);
  const navigate = useNavigate();
  if (online !== false) return null;
  return (
    <div className="ax-offline" role="status">
      <span className="ax-dot" style={{ color: 'var(--ax-fault)' }} />
      <span>
        AURIX cannot reach its backend at <span className="ax-num">{getBase() || window.location.origin}</span>. Text,
        voice and tools are unavailable until it answers.
      </span>
      <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" onClick={() => navigate('/settings#connection')}>
        Check connection
      </button>
    </div>
  );
}

export function Shell() {
  useAurixBridge();
  useSignalSources();
  useBackendHealth();
  useApprovalPolling();
  useReplyAutoplay();
  useEffect(() => connectModelGuard(), []);

  return (
    <div className="ax-app">
      <TitleBar />
      <OfflineBanner />
      <main className="ax-main">
        <Outlet />
      </main>
    </div>
  );
}
