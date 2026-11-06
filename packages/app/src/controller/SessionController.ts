import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { Session } from "../models/SessionModel";
import { SessionModel } from "../models/SessionModel";
import { apiUrl } from "../utils/apiUrl";

/**
 * Controller — subscribes a SessionModel instance and returns snapshot fields
 * plus bound actions.
 *
 * Ownership: per-mount. Each SessionListPanel gets its own SessionModel.
 */

const fetchSessions = async (): Promise<Session[]> => {
  const res = await fetch(apiUrl("/api/sessions?pageSize=100&pageNumber=1"));
  if (!res.ok) throw new Error(`Failed to fetch sessions: ${res.status}`);
  const data = await res.json();
  return data.sessions || [];
};

const createSessionApi = async (name: string): Promise<void> => {
  const res = await fetch(apiUrl("/api/sessions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok && res.status !== 409) {
    throw new Error(`Failed to create session: ${res.status}`);
  }
};

const deleteSessionApi = async (name: string): Promise<void> => {
  const res = await fetch(apiUrl(`/api/sessions/${encodeURIComponent(name)}`), {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Failed to delete session: ${res.status}`);
};

export function useSessionController() {
  const [model] = useState(() => new SessionModel());

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  // Start polling on mount, stop on unmount.
  useEffect(() => {
    model.startPolling(fetchSessions);
    return () => model.stopPolling();
  }, [model]);

  const actions = useMemo(
    () => ({
      refresh: () => void model.refresh(),
      createSession: (name: string) =>
        void model.createSession(name, createSessionApi),
      deleteSession: (name: string) =>
        void model.deleteSession(name, deleteSessionApi),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
