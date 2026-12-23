import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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

/** What a session creation names beyond its own name. */
export interface CreateSessionRequest {
  /** The project the session belongs to; the server validates its cwd. */
  project?: string;
  /** Directory inside the project the shell starts in; "" is its root. */
  cwd?: string;
}

/** The server's sentence for a refused creation, or a status fallback. */
async function refusalOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message !== "") {
      return body.message;
    }
  } catch {
    // A proxy may answer with a non-JSON body; the status still carries.
  }
  return `Failed to create session: ${res.status}`;
}

const createSessionApi = async (
  name: string,
  request?: CreateSessionRequest,
): Promise<void> => {
  const res = await fetch(apiUrl("/api/sessions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, ...request }),
  });
  if (!res.ok) throw new Error(await refusalOf(res));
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
      createSession: (name: string, request?: CreateSessionRequest) =>
        model.createSession(name, (sessionName) =>
          createSessionApi(sessionName, request),
        ),
      deleteSession: (name: string) =>
        void model.deleteSession(name, deleteSessionApi),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
