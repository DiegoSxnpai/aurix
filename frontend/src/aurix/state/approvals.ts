import { useEffect } from 'react';
import { create } from 'zustand';
import { toast } from 'sonner';
import { approveAction, denyAction, fetchPendingApprovals, type PendingApproval } from '../../lib/api';

/**
 * Actions waiting for the user's decision. The backend has no push channel for
 * approvals, so the shell asks every 10 s while the window is visible and
 * immediately when it becomes visible again.
 */
interface ApprovalsState {
  pending: PendingApproval[];
  loaded: boolean;
  error: string | null;
  busy: Record<string, boolean>;
  load: () => Promise<void>;
  decide: (id: string, approve: boolean) => Promise<void>;
}

export const useApprovals = create<ApprovalsState>()((set, get) => ({
  pending: [],
  loaded: false,
  error: null,
  busy: {},
  load: async () => {
    try {
      const next = await fetchPendingApprovals();
      const known = new Set(get().pending.map((a) => a.id));
      const fresh = get().loaded ? next.filter((a) => !known.has(a.id)) : [];
      set({ pending: next, loaded: true, error: null });
      for (const a of fresh) {
        toast(`Approval needed: ${a.description || a.action_type}`, {
          description: 'Open Activity to allow or deny it.',
          duration: 10000,
        });
      }
    } catch (err) {
      set({ loaded: true, error: err instanceof Error ? err.message : 'Approvals unavailable' });
    }
  },
  decide: async (id, approve) => {
    set((s) => ({ busy: { ...s.busy, [id]: true } }));
    try {
      if (approve) await approveAction(id);
      else await denyAction(id);
      set((s) => ({ pending: s.pending.filter((a) => a.id !== id) }));
    } catch (err) {
      toast.error(`Could not ${approve ? 'allow' : 'deny'} the action: ${err instanceof Error ? err.message : err}`);
    } finally {
      set((s) => {
        const busy = { ...s.busy };
        delete busy[id];
        return { busy };
      });
    }
  },
}));

export function useApprovalPolling(intervalMs = 10_000): void {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = () => void useApprovals.getState().load();
    const start = () => {
      if (timer || document.hidden) return;
      load();
      timer = setInterval(load, intervalMs);
    };
    const halt = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.hidden ? halt() : start());
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      halt();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs]);
}
