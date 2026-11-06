import { createStore, type StoreApi } from "zustand/vanilla";
import type { SessionMetadata } from "../../components/terminal/xterm/protocol/types";

/**
 * Model — the workspace's active-session facts: which terminal session the
 * shell follows, and the latest known cwd and server-pushed metadata (';'
 * frame) per session, so any consumer (Info panel, Git panel, …) can read
 * shell/branch without owning a wire subscription.
 *
 * Plain class, no React import, no IO. Notification plumbing is a zustand
 * vanilla store; writes go through its updater form, so the session maps are
 * replaced immutably (a stale snapshot keeps the data it was published with,
 * and every render reads the current one).
 */

export interface ActiveSessionState {
  activeSessionId: string | null;
  cwdBySession: ReadonlyMap<string, string>;
  /** Latest server-pushed session metadata (';' frame) per session. */
  metaBySession: ReadonlyMap<string, Readonly<SessionMetadata>>;
}

export interface ActiveSessionApi extends ActiveSessionState {
  activateSession: (sessionId: string) => void;
  publishCwd: (sessionId: string, cwd: string) => void;
  /** Publish a full session-metadata frame for a session; a non-null
   * `cwd` also lands in `cwdBySession` (the Git panel's keying). */
  publishSessionMeta: (
    sessionId: string,
    metadata: Readonly<SessionMetadata>,
  ) => void;
  deleteSession: (sessionId: string) => void;
}

export class ActiveSessionModel {
  /** The zustand vanilla store: the state plus its notification plumbing. */
  readonly store: StoreApi<ActiveSessionState>;

  constructor() {
    this.store = createStore<ActiveSessionState>(() => ({
      activeSessionId: null,
      cwdBySession: new Map<string, string>(),
      metaBySession: new Map<string, Readonly<SessionMetadata>>(),
    }));
  }

  activateSession = (sessionId: string): void => {
    this.store.setState({ activeSessionId: sessionId });
  };

  publishCwd = (sessionId: string, cwd: string): void => {
    this.store.setState((state) => ({
      cwdBySession: new Map(state.cwdBySession).set(sessionId, cwd),
    }));
  };

  publishSessionMeta = (
    sessionId: string,
    metadata: Readonly<SessionMetadata>,
  ): void => {
    this.store.setState((state) => ({
      metaBySession: new Map(state.metaBySession).set(sessionId, metadata),
      // A server frame's cwd also lands in the cwd map (the Git panel's
      // keying); without one, that map keeps its identity.
      cwdBySession:
        metadata.cwd !== null
          ? new Map(state.cwdBySession).set(sessionId, metadata.cwd)
          : state.cwdBySession,
    }));
  };

  deleteSession = (sessionId: string): void => {
    this.store.setState((state) => {
      const cwdBySession = new Map(state.cwdBySession);
      cwdBySession.delete(sessionId);
      const metaBySession = new Map(state.metaBySession);
      metaBySession.delete(sessionId);
      return {
        cwdBySession,
        metaBySession,
        activeSessionId:
          state.activeSessionId === sessionId ? null : state.activeSessionId,
      };
    });
  };
}
