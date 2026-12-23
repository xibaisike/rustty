import { useMemo } from "react";
import { useStore } from "zustand";
import type { SessionMetadata } from "../../components/terminal/xterm/protocol/types";
import { workspaceSearchApi } from "../../controller/WorkspaceSearchController";
import { activeProjectId } from "../../projects/projectsStore";
import { resolveFileNavigation } from "../../utils/fileApi";
import type {
  ActiveSessionApi,
  ActiveSessionState,
} from "../models/ActiveSessionModel";
import { ActiveSessionModel } from "../models/ActiveSessionModel";

/**
 * Controller — subscribes the ActiveSessionModel and returns its snapshot
 * plus bound actions.
 *
 * Ownership: one lazily created, app-wide singleton. Panel content across
 * the whole shell follows the one active session (terminals, Info, Git,
 * file explorer), the wire layer publishes to it from outside React
 * (`activeSessionApi`), and the facts must survive panel unmounts — a
 * genuine shared-state requirement, not a default. Created lazily so
 * importing this module stays side-effect free.
 *
 * The former `ActiveSessionProvider` context is gone: every consumer
 * subscribes through `useActiveSession` directly (finer-grained renders),
 * and non-hook call sites use `activeSessionApi`.
 *
 * The singleton is also wired to the workspace search model: a fetched cwd
 * for the active session becomes the filename-search scope (see
 * `followActiveSessionCwd`).
 */

let sharedModel: ActiveSessionModel | undefined;

export function getSharedActiveSessionModel(): ActiveSessionModel {
  if (sharedModel === undefined) {
    sharedModel = new ActiveSessionModel();
    followActiveSessionCwd(sharedModel);
  }
  return sharedModel;
}

/**
 * Cross-model seam: the workspace search panel's filename scope follows the
 * active session's cwd. Every cwd fetched for the session the shell is
 * currently following (a server ';' frame or an explicit publish) is pushed
 * into the shared WorkspaceSearchModel through its filename-scope setter, so
 * "find by name" searches in the folder the shell is on.
 *
 * The shell cwd is absolute but the scope field is workspace-relative, so
 * each cwd is resolved through /api/files/navigation first; a cwd outside
 * the workspace falls back to the workspace root ("").
 *
 * Scope of the reaction, on purpose:
 * - A fetch for an *inactive* session is remembered but not applied — the
 *   shell's panels follow the active session.
 * - Merely switching the active session moves nothing; only a fetched cwd
 *   does. A repeated fetch of the same cwd (a frame on every prompt) is a
 *   no-op, so it does not re-arm a pending filename search.
 */
function followActiveSessionCwd(model: ActiveSessionModel): void {
  /** sessionId → the cwd already mirrored into the search scope. */
  const applied = new Map<string, string>();
  const sync = (): void => {
    const { activeSessionId, cwdBySession } = model.store.getState();
    for (const [sessionId, cwd] of cwdBySession) {
      if (applied.get(sessionId) === cwd) continue;
      applied.set(sessionId, cwd);
      if (sessionId !== activeSessionId) continue;
      void resolveFileNavigation(activeProjectId(), cwd).then(
        (result) => {
          // The resolution is async: apply only if this cwd is still the
          // active session's latest, never overwriting a newer scope.
          const state = model.store.getState();
          if (
            state.activeSessionId !== sessionId ||
            state.cwdBySession.get(sessionId) !== cwd
          ) {
            return;
          }
          workspaceSearchApi.setFilenameScope(
            result.state === "outsideWorkspace" ? "" : result.path,
          );
        },
        () => {
          // Navigation failure keeps the current scope; forget the attempt
          // so a later frame of the same cwd retries.
          if (applied.get(sessionId) === cwd) applied.delete(sessionId);
        },
      );
    }
    for (const sessionId of applied.keys()) {
      if (!cwdBySession.has(sessionId)) applied.delete(sessionId);
    }
  };
  sync();
  model.store.subscribe(sync);
}

/**
 * Test seam: drop the shared singleton so a test starts from no active session
 * (the module seam otherwise carries state across tests in one file).
 */
export function __resetActiveSessionForTests(): void {
  sharedModel = undefined;
}

/**
 * React subscription to the active-session facts — zustand's binding over
 * the model's vanilla store.
 *
 * Two forms (stable per call site — do not flip between them across renders
 * of one component):
 * - No argument: the snapshot merged with the bound actions (`ActiveSessionApi`).
 * - With a selector: just the selected slice, re-rendering only when it
 *   changes by `Object.is` (wrap object slices in `useShallow`, re-exported
 *   below); actions then come from the module seam `activeSessionApi`.
 */
export function useActiveSession(): ActiveSessionApi;
export function useActiveSession<TSlice>(
  selector: (state: ActiveSessionState) => TSlice,
): TSlice;
export function useActiveSession<TSlice>(
  selector?: (state: ActiveSessionState) => TSlice,
): ActiveSessionApi | TSlice {
  const model = getSharedActiveSessionModel();
  const slice = useStore(model.store, selector ?? ((state) => state as TSlice));
  // The model's own bound arrow properties — their identities never churn.
  const actions = useMemo(
    () => ({
      activateSession: model.activateSession,
      publishCwd: model.publishCwd,
      publishSessionMeta: model.publishSessionMeta,
      deleteSession: model.deleteSession,
    }),
    [model],
  );
  // No-selector form: one merged object per real change (the ActiveSessionApi
  // contract). Selector form: the slice alone.
  const api = useMemo(
    () =>
      selector
        ? null
        : { ...(slice as unknown as ActiveSessionState), ...actions },
    [selector, slice, actions],
  );
  return (selector ? slice : api) as ActiveSessionApi | TSlice;
}

/**
 * The module API for non-hook call sites (the sessions action seam, the wire
 * layer). Methods act on the singleton; the snapshot fields are live getters.
 */
export const activeSessionApi: ActiveSessionApi = {
  get activeSessionId(): string | null {
    return getSharedActiveSessionModel().store.getState().activeSessionId;
  },
  get cwdBySession(): ReadonlyMap<string, string> {
    return getSharedActiveSessionModel().store.getState().cwdBySession;
  },
  get metaBySession(): ReadonlyMap<string, Readonly<SessionMetadata>> {
    return getSharedActiveSessionModel().store.getState().metaBySession;
  },
  activateSession: (sessionId) =>
    getSharedActiveSessionModel().activateSession(sessionId),
  publishCwd: (sessionId, cwd) =>
    getSharedActiveSessionModel().publishCwd(sessionId, cwd),
  publishSessionMeta: (sessionId, metadata) =>
    getSharedActiveSessionModel().publishSessionMeta(sessionId, metadata),
  deleteSession: (sessionId) =>
    getSharedActiveSessionModel().deleteSession(sessionId),
};

// Shallow-comparing selector wrapper for object slices (see useActiveSession).
export { useShallow } from "zustand/react/shallow";
export type {
  ActiveSessionApi,
  ActiveSessionState,
} from "../models/ActiveSessionModel";
