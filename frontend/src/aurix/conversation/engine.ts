import { toast } from 'sonner';
import { useAppStore, generateId } from '../../lib/store';
import { streamChat, streamResearch } from '../../lib/sse';
import { fetchSavings } from '../../lib/api';
import { serializeToolCallArguments } from '../../lib/tool-call';
import { audioFromCompletionChunk, engineFromCompletionChunk, resolveChatEngine } from '../../lib/chat-telemetry';
import { useAurixStore } from '../state/core';
import type {
  ChatMessage,
  MessageTelemetry,
  ResearchSearchTrace,
  ResearchSource,
  TokenUsage,
  ToolCallInfo,
} from '../../types';

/**
 * The conversation engine: one place that sends a turn to the backend, streams
 * the reply into the shared store and can stop it. Home, Conversations and (in
 * Milestone 3) the voice engine all call `send`, so text and voice share one
 * conversation and one state machine.
 */

let controller: AbortController | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;

const app = () => useAppStore.getState();
const log = (level: 'info' | 'error', category: 'chat' | 'tool', message: string) =>
  app().addLogEntry({ timestamp: Date.now(), level, category, message });

function clearTimer(): void {
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

/** True while a reply is streaming. */
export function isBusy(): boolean {
  return app().streamState.isStreaming;
}

/** Stop the reply in flight; what arrived so far is kept. */
export function stop(): void {
  controller?.abort();
  controller = null;
  clearTimer();
  app().resetStream();
}

export type SendResult = 'sent' | 'empty' | 'busy' | 'no-model';

export interface SendOptions {
  /** Where the text came from; spoken turns are logged as such. */
  via?: 'text' | 'voice';
}

/**
 * Send `text` as the user's next turn in the active conversation (a new one
 * is created when none is open) and stream the reply.
 */
export async function send(text: string, options: SendOptions = {}): Promise<SendResult> {
  const content = text.trim();
  if (!content) return 'empty';
  const state = app();
  if (state.streamState.isStreaming) return 'busy';
  const selectedModel = state.selectedModel;
  if (!selectedModel) {
    toast.error('Choose a model first: open the model menu in the title bar.');
    return 'no-model';
  }
  const deepResearch = state.deepResearch;
  const { temperature, maxTokens } = state.settings;

  let convId = state.activeId;
  if (!convId) convId = state.createConversation(selectedModel);

  const userMsg: ChatMessage = { id: generateId(), role: 'user', content, timestamp: Date.now() };
  app().addMessage(convId, userMsg);
  const apiMessages = app().messages.map((m) => ({ role: m.role, content: m.content }));

  const assistantMsg: ChatMessage = {
    id: generateId(),
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    isResearch: deepResearch || undefined,
  };
  app().addMessage(convId, assistantMsg);

  const startTime = Date.now();
  clearTimer();
  elapsedTimer = setInterval(() => app().setStreamState({ elapsedMs: Date.now() - startTime }), 100);
  const ac = new AbortController();
  controller = ac;

  let accumulated = '';
  let usage: TokenUsage | undefined;
  let complexity: { score: number; tier: string; suggested_max_tokens: number } | undefined;
  let audioMeta: { url: string } | undefined;
  let routedEngine: string | undefined;
  const toolCalls: ToolCallInfo[] = [];
  const researchTraces: ResearchSearchTrace[] = [];
  const sourcesByRef = new Map<number, ResearchSource>();
  const sources = () => Array.from(sourcesByRef.values()).sort((a, b) => a.ref - b.ref);
  let lastFlush = 0;
  let failed = false;
  let ttftMs: number | undefined;
  const update = app().updateLastAssistant;

  app().setStreamState({
    conversationId: convId,
    isStreaming: true,
    phase: deepResearch ? 'Researching...' : 'Generating...',
    elapsedMs: 0,
    activeToolCalls: [],
    content: '',
  });
  const preview = `${content.slice(0, 80)}${content.length > 80 ? '...' : ''}`;
  log(
    'info',
    'chat',
    deepResearch
      ? `Research: "${preview}"`
      : `${options.via === 'voice' ? 'Spoken request' : 'Request'}: "${preview}" → ${selectedModel}`,
  );

  try {
    if (deepResearch) {
      for await (const ev of streamResearch(content, selectedModel, ac.signal)) {
        if (ev.type === 'search_call') {
          const trace: ResearchSearchTrace = {
            id: generateId(),
            query: ev.arguments?.query ?? '',
            person: ev.arguments?.person,
            timeRange: ev.arguments?.time_range,
            status: 'pending',
          };
          researchTraces.push(trace);
          app().setStreamState({ phase: `Searching: ${trace.query}` });
          update(convId, accumulated, undefined, undefined, undefined, undefined, [...researchTraces], sources());
          log('info', 'tool', `Search: "${trace.query}"${trace.person ? ` (person: ${trace.person})` : ''}`);
        } else if (ev.type === 'search_result') {
          const pending = [...researchTraces].reverse().find((t) => t.status === 'pending');
          if (pending) {
            pending.status = 'complete';
            pending.numHits = ev.num_hits;
            pending.topTitles = ev.top_titles;
          }
          for (const src of ev.sources ?? []) {
            if (src && typeof src.ref === 'number' && !sourcesByRef.has(src.ref)) sourcesByRef.set(src.ref, src);
          }
          update(convId, accumulated, undefined, undefined, undefined, undefined, [...researchTraces], sources());
        } else if (ev.type === 'synthesis') {
          if (!ttftMs) ttftMs = Date.now() - startTime;
          accumulated += ev.text;
          app().setStreamState({ content: accumulated, phase: '' });
          const now = Date.now();
          if (now - lastFlush >= 80) {
            update(convId, accumulated, undefined, undefined, undefined, undefined, [...researchTraces], sources());
            lastFlush = now;
          }
        } else if (ev.type === 'system_metrics') {
          app().setLiveEnergy({ power_w: ev.power_w, energy_j: ev.energy_j, duration_s: ev.duration_s });
        } else if (ev.type === 'error') {
          const msg = ev.message || 'Research failed (no detail provided)';
          accumulated = accumulated ? `${accumulated}\n\n**Research stopped:** ${msg}` : `**Research failed:** ${msg}`;
          app().setStreamState({ content: accumulated, phase: '' });
          log('error', 'chat', `Deep research error: ${msg}`);
          toast.error(msg, { duration: 8000 });
          useAurixStore.getState().reportError(msg, 'chat');
        } else if (ev.type === 'done') {
          if (ev.usage) {
            usage = {
              prompt_tokens: ev.usage.prompt_tokens ?? 0,
              completion_tokens: ev.usage.completion_tokens ?? 0,
              total_tokens: ev.usage.total_tokens ?? (ev.usage.prompt_tokens ?? 0) + (ev.usage.completion_tokens ?? 0),
            };
            app().incrementSavings(usage);
          }
          window.setTimeout(() => app().setLiveEnergy(null), 1500);
          break;
        }
      }
    } else {
      for await (const sse of streamChat(
        { model: selectedModel, messages: apiMessages, stream: true, temperature, max_tokens: maxTokens },
        ac.signal,
      )) {
        const name = sse.event;
        if (name === 'agent_turn_start') {
          app().setStreamState({ phase: 'Agent thinking...' });
        } else if (name === 'inference_start') {
          app().setStreamState({ phase: 'Generating...' });
          log('info', 'chat', `Generating with ${selectedModel}...`);
        } else if (name === 'tool_call_start') {
          try {
            const data = JSON.parse(sse.data);
            const tc: ToolCallInfo = {
              id: generateId(),
              tool: data.tool,
              arguments: serializeToolCallArguments(data.arguments),
              status: 'running',
            };
            toolCalls.push(tc);
            app().setStreamState({ phase: `Calling ${data.tool}...`, activeToolCalls: [...toolCalls] });
            update(convId, accumulated, [...toolCalls]);
            log('info', 'tool', `Calling ${data.tool}(${serializeToolCallArguments(data.arguments)})`);
          } catch {
            /* malformed event: ignore */
          }
        } else if (name === 'tool_call_end') {
          try {
            const data = JSON.parse(sse.data);
            const tc = toolCalls.find((t) => t.tool === data.tool && t.status === 'running');
            if (tc) {
              tc.status = data.success ? 'success' : 'error';
              tc.latency = data.latency;
              tc.result = data.result;
            }
            app().setStreamState({ phase: 'Generating...', activeToolCalls: [...toolCalls] });
            update(convId, accumulated, [...toolCalls]);
          } catch {
            /* malformed event: ignore */
          }
        } else {
          try {
            const data = JSON.parse(sse.data);
            const delta = data.choices?.[0]?.delta;
            if (data.usage) usage = data.usage;
            if (data.complexity) complexity = data.complexity;
            audioMeta = audioFromCompletionChunk(data) ?? audioMeta;
            routedEngine = engineFromCompletionChunk(data) ?? routedEngine;
            if (delta?.content) {
              if (!ttftMs) ttftMs = Date.now() - startTime;
              accumulated += delta.content;
              app().setStreamState({ content: accumulated, phase: '' });
              const now = Date.now();
              if (now - lastFlush >= 80) {
                update(convId, accumulated, toolCalls.length > 0 ? [...toolCalls] : undefined);
                lastFlush = now;
              }
            }
            if (data.choices?.[0]?.finish_reason === 'stop') break;
          } catch {
            /* keep-alive or malformed chunk */
          }
        }
      }
    }
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string };
    if (e?.name === 'AbortError') {
      if (!accumulated) accumulated = '(Generation stopped)';
    } else {
      const msg = e?.message || String(err);
      failed = true;
      const unreachable = err instanceof TypeError;
      const reason = unreachable
        ? 'AURIX could not reach its backend. Check that it is running and the connection in Settings, then send again.'
        : `The reply failed: ${msg}`;
      accumulated = accumulated ? `${accumulated}\n\n**Stopped.** ${reason}` : reason;
      log('error', 'chat', `Stream error: ${msg}`);
      useAurixStore.getState().reportError(unreachable ? 'Could not reach the assistant backend' : msg, 'chat');
    }
    app().setLiveEnergy(null);
  } finally {
    if (!accumulated) accumulated = 'No response was generated. Please try again.';
    const totalMs = Date.now() - startTime;
    const s = app();
    const owner = s.models.find((m) => m.id === selectedModel)?.owned_by;
    const telemetry: MessageTelemetry = {
      engine: resolveChatEngine({
        routedEngine,
        serverEngine: s.serverInfo?.engine,
        selectedModel,
        selectedOwner: owner,
      }),
      model_id: selectedModel,
      total_ms: totalMs,
      ttft_ms: ttftMs,
      tokens_per_sec: usage?.completion_tokens ? usage.completion_tokens / (totalMs / 1000) : undefined,
      complexity_score: complexity?.score,
      complexity_tier: complexity?.tier,
      suggested_max_tokens: complexity?.suggested_max_tokens,
    };
    update(
      convId,
      accumulated,
      toolCalls.length > 0 ? toolCalls : undefined,
      usage,
      telemetry,
      audioMeta,
      researchTraces.length > 0 ? researchTraces : undefined,
      sourcesByRef.size > 0 ? sources() : undefined,
    );
    if (controller === ac) {
      clearTimer();
      controller = null;
      app().resetStream();
    }
    if (!failed) log('info', 'chat', `Response: ${accumulated.length} chars`);
    if (!deepResearch) {
      fetchSavings()
        .then((data) => app().setSavings(data))
        .catch(() => {});
    }
  }
  return 'sent';
}

/** Stop a reply when the model changes under it (a stale model cannot continue). */
export function connectModelGuard(): () => void {
  return useAppStore.subscribe((s, prev) => {
    if (s.selectedModel !== prev.selectedModel && s.streamState.isStreaming) stop();
  });
}
