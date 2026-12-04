import { useEffect, useState } from 'react';
import { authHeaders, getBase } from '../../lib/api';

export interface GpuReading {
  index: number;
  name: string;
  util_percent: number | null;
  mem_used: number | null;
  mem_total: number | null;
  temp_c: number | null;
  power_w: number | null;
}

export interface SystemReading {
  timestamp: number;
  interval_s: number | null;
  platform: string;
  uptime_s: number;
  cpu: { percent: number | null; per_core: number[] | null; count: number | null; freq_mhz: number | null };
  memory: { total: number; used: number; percent: number };
  disk: {
    path: string;
    total?: number;
    used?: number;
    percent?: number;
    read_bps: number | null;
    write_bps: number | null;
  };
  network: { sent_bps: number | null; recv_bps: number | null };
  gpus: GpuReading[];
  battery: { percent: number; plugged: boolean } | null;
  processes: number | null;
}

export type StreamStatus = 'connecting' | 'live' | 'unavailable';

export interface SystemStreamState {
  status: StreamStatus;
  reading: SystemReading | null;
  /** Last readings' CPU and first-GPU load, oldest first, for the traces. */
  cpuHistory: number[];
  gpuHistory: number[];
  problem: string | null;
}

export const HISTORY_LENGTH = 60;
const MAX_BACKOFF_MS = 30_000;

export interface SseMessage {
  event: string;
  data: string;
}

/** Splits a text/event-stream body into messages. Keeps a partial tail. */
export function createSseParser(onMessage: (m: SseMessage) => void) {
  let buffer = '';
  let event = 'message';
  let data: string[] = [];
  return (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '') {
        if (data.length) onMessage({ event, data: data.join('\n') });
        event = 'message';
        data = [];
      } else if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
  };
}

export function pushHistory(history: number[], value: number | null | undefined): number[] {
  if (value === null || value === undefined || Number.isNaN(value)) return history;
  const next = history.length >= HISTORY_LENGTH ? history.slice(1) : history.slice();
  next.push(value);
  return next;
}

const INITIAL: SystemStreamState = {
  status: 'connecting',
  reading: null,
  cpuHistory: [],
  gpuHistory: [],
  problem: null,
};

/**
 * Live host readings from `/v1/aurix/system/stream`.
 * Connected only while the page is visible; reconnects with backoff.
 */
export function useSystemStream(intervalS = 2): SystemStreamState {
  const [state, setState] = useState<SystemStreamState>(INITIAL);

  useEffect(() => {
    let controller: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = 2000;
    let disposed = false;

    const scheduleRetry = (problem: string, delay = backoff) => {
      setState((s) => ({ ...s, status: 'unavailable', problem }));
      if (disposed || document.hidden) return;
      retryTimer = setTimeout(connect, delay);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    };

    async function connect() {
      retryTimer = null;
      if (disposed || document.hidden) return;
      controller?.abort();
      const ac = new AbortController();
      controller = ac;
      try {
        const res = await fetch(`${getBase()}/v1/aurix/system/stream?interval=${intervalS}`, {
          headers: authHeaders({ Accept: 'text/event-stream' }),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) {
          const problem =
            res.status === 404
              ? 'This backend has no live system endpoint'
              : `System readings failed (HTTP ${res.status})`;
          scheduleRetry(problem, res.status === 404 ? MAX_BACKOFF_MS : backoff);
          return;
        }
        const parse = createSseParser(({ event, data }) => {
          if (event !== 'system') return;
          let reading: SystemReading;
          try {
            reading = JSON.parse(data);
          } catch {
            return;
          }
          backoff = 2000;
          setState((s) => ({
            status: 'live',
            reading,
            problem: null,
            cpuHistory: pushHistory(s.cpuHistory, reading.cpu.percent),
            gpuHistory: pushHistory(s.gpuHistory, reading.gpus[0]?.util_percent),
          }));
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          parse(decoder.decode(value, { stream: true }));
        }
        if (!ac.signal.aborted) scheduleRetry('System readings stopped');
      } catch (err) {
        if (ac.signal.aborted) return;
        scheduleRetry(err instanceof Error ? err.message : 'System readings failed');
      }
    }

    const onVisibility = () => {
      if (document.hidden) {
        controller?.abort();
        controller = null;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
      } else if (!controller && !retryTimer) {
        backoff = 2000;
        void connect();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    void connect();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      controller?.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [intervalS]);

  return state;
}
