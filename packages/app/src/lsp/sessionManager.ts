// Browser-side LSP session manager (change add-lsp-editor-integration, task
// 5.3; design D4–D6).
//
// One language-server session per `(preset, resolved workspace root)` pair.
// The browser cannot resolve a root itself, so each session starts as a
// socket to `/ws/lsp?preset=&path=`; the bridge answers with a `ready` control
// frame carrying the absolute root (and `--file-root`). From there:
//
//  - sessions are keyed `(presetId, root)`; a file whose absolute document
//    path falls under an existing ready session's root joins it (containment
//    joining, D5) instead of spawning another server;
//  - before `ready`, only the workspace-relative request path is known, so
//    identical concurrent opens share one provisional entry and distinct ones
//    each get a socket — when two sockets later report the same root, the
//    duplicates are merged (one wins, the other's socket closes);
//  - editors are refcounted: acquire +1, release −1, and the last release
//    closes the socket (the server kills the child);
//  - an `exit` frame marks the session dead, unbinds every editor and toasts
//    the bounded stderr tail; no auto-respawn (D6).
//
// The status bar observes the manager (`getSessions`/`subscribeSessions`) and
// drives it (`restart`/`stop`/`start`); a stopped session is remembered in
// memory only, and its log stays readable after the socket is gone.
//
// Everything external is injected (`connect`, `createClient`, `toastError`)
// so unit tests drive mock sockets and scripted clients; the app singleton in
// `lspSessionManager.ts` is the only real wiring.

import type {
  LspClient,
  LspDisposable,
  LspDocumentBinding,
  LspInitializeOptions,
  LspServerMessage,
  LspTransport,
} from "./kitTypes";
import {
  type LspControlFrame,
  type LspExitFrame,
  type LspLogFrame,
  type LspReadyFrame,
  type LspSocketLike,
  WebSocketLspTransport,
} from "./transport";
import {
  fromFileUri,
  isAbsolutePath,
  isPathInside,
  joinAbsolutePath,
  normalizeAbsolutePath,
  toFileUri,
} from "./uri";

/** A document the app wants language features for. */
export interface LspSessionRequest {
  /** Registry preset id the catalog lookup chose. */
  presetId: string;
  /** Workspace-relative path, exactly as the `/ws/lsp` route takes it. */
  path: string;
  /** The preset's LSP languageId for `didOpen` (never the monaco id). */
  lspLanguageId: string;
  /** The preset's catalog `initializationOptions`; forwarded verbatim. */
  initializationOptions?: unknown;
}

export type LspSessionStatus = "connecting" | "ready" | "dead" | "released";

export interface LspSessionSnapshot {
  status: LspSessionStatus;
  /** The document binding once initialize + didOpen completed; else null. */
  binding: LspDocumentBinding | null;
}

/** The session's phase as observers see it; `dead` and `stopped` outlive the
 * socket, and `stopped` is the user's own state, kept until they start it. */
export type LspSessionPhase =
  | "connecting"
  | "initializing"
  | "ready"
  | "dead"
  | "stopped";

/** One line of a session's log: child stderr or a server message. */
export interface LspSessionLogEntry {
  source: "stderr" | "server";
  text: string;
  /** `Date.now()` when the entry was recorded. */
  at: number;
}

/** Entries a session's log keeps; the oldest are dropped past it. */
export const LSP_SESSION_LOG_CAPACITY = 500;

/** One shared empty log, so a silent session's view keeps its identity. */
const EMPTY_LOG: readonly LspSessionLogEntry[] = [];

/** The observable state of one session, published on every change. */
export interface LspSessionView {
  presetId: string;
  /** Resolved workspace root; null until the bridge reports it. */
  root: string | null;
  phase: LspSessionPhase;
  /** Workspace-relative paths of the attached editors, in attach order. */
  documents: readonly string[];
  /** Bounded log, oldest first; still readable after the session dies. */
  log: readonly LspSessionLogEntry[];
  /** Why the last start/restart attempt failed; null when nothing failed. */
  failure: string | null;
}

/** One editor's claim on a session. */
export interface LspDocumentHandle {
  readonly presetId: string;
  readonly path: string;
  getSnapshot(): LspSessionSnapshot;
  subscribe(listener: () => void): () => void;
  /** Sends `textDocument/didSave` when bound; a no-op otherwise. */
  notifySaved(): void;
  /** Idempotent; the last release of a session closes its socket. */
  release(): void;
}

export interface LspSessionManagerOptions {
  /** Opens the `/ws/lsp` socket; injected so tests drive a mock. */
  connect: (presetId: string, path: string) => LspSocketLike;
  /** Builds the kit client over the socket transport. */
  createClient: (
    transport: LspTransport,
    options: LspInitializeOptions,
  ) => LspClient;
  /** Surfaces a server exit's stderr tail through the app's toast surface. */
  toastError: (title: string, options?: { description?: string }) => void;
  /** Identifies the app in `initialize`; omitted when absent. */
  clientInfo?: { name: string; version?: string };
}

type SessionPhase = "connecting" | "initializing" | "ready" | "closed";

interface Session {
  presetId: string;
  /** First acquire's options; preset-identical for every request. */
  initializationOptions: unknown;
  socket: LspSocketLike;
  transport: WebSocketLspTransport;
  phase: SessionPhase;
  /** Map key while `ready` is outstanding (preset + requested path). */
  provisionalKey: string;
  /** Map key once the root is known: preset + normalized root. */
  key: string | null;
  /** Absolute resolved root reported by the bridge. */
  root: string | null;
  /** Absolute `--file-root` reported by the bridge. */
  fileRoot: string | null;
  client: LspClient | null;
  /** Subscription to the client's otherwise-unhandled server notifications. */
  serverMessages: LspDisposable | null;
  /** Log map key: provisional until the root is known, then the session key. */
  logKey: string;
  handles: Set<DocumentHandle>;
  /**
   * Per-binding handle count. The kit returns the same document binding for a
   * URI, so two editors showing one file share it; the binding is disposed
   * only when the last handle using it goes away.
   */
  bindings: Map<LspDocumentBinding, number>;
  /** Live handles; maintained alongside `handles.size`. */
  refs: number;
  /** True once the session is being torn down by us (never notified). */
  closing: boolean;
  /** Why a start/restart attempt failed; reported by the status item. */
  failure: string | null;
  /** Canonical key this session replaces, while a restart is in flight. */
  respawnOf: string | null;
}

const CONNECTING_SNAPSHOT: LspSessionSnapshot = {
  status: "connecting",
  binding: null,
};
const READY_SNAPSHOT: LspSessionSnapshot = { status: "ready", binding: null };
const DEAD_SNAPSHOT: LspSessionSnapshot = { status: "dead", binding: null };
const RELEASED_SNAPSHOT: LspSessionSnapshot = {
  status: "released",
  binding: null,
};

function snapshotFor(
  status: LspSessionStatus,
  binding: LspDocumentBinding | null,
): LspSessionSnapshot {
  if (binding) return { status, binding };
  switch (status) {
    case "ready":
      return READY_SNAPSHOT;
    case "dead":
      return DEAD_SNAPSHOT;
    case "released":
      return RELEASED_SNAPSHOT;
    default:
      return CONNECTING_SNAPSHOT;
  }
}

function pendingKey(presetId: string, path: string): string {
  return `pending\u0000${presetId}\u0000${path}`;
}

function sessionKey(presetId: string, root: string): string {
  return `session\u0000${presetId}\u0000${root}`;
}

/**
 * One editor's handle. Publishes snapshots to `useSyncExternalStore` and
 * owns its document binding (created by the manager, disposed here).
 */
class DocumentHandle implements LspDocumentHandle {
  private status: LspSessionStatus;
  private binding: LspDocumentBinding | null = null;
  private snapshot: LspSessionSnapshot;
  private released = false;
  private readonly listeners = new Set<() => void>();
  private session: Session | null;

  constructor(
    readonly presetId: string,
    readonly path: string,
    readonly lspLanguageId: string,
    session: Session | null,
    private readonly onReleased: (
      handle: DocumentHandle,
      session: Session | null,
      binding: LspDocumentBinding | null,
    ) => void,
    initialStatus: LspSessionStatus = "connecting",
  ) {
    this.session = session;
    this.status = initialStatus;
    this.snapshot = snapshotFor(initialStatus, null);
  }

  getSnapshot = (): LspSessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  notifySaved(): void {
    if (this.released || this.status !== "ready") return;
    this.binding?.notifySaved();
  }

  release = (): void => {
    if (this.released) return;
    this.released = true;
    const session = this.session;
    this.session = null;
    const binding = this.binding;
    this.binding = null;
    this.publish("released", null);
    // The manager owns disposal: a kit client hands the same binding to every
    // handle of a document URI, so the last holder must be the one to free it.
    this.onReleased(this, session, binding);
  };

  /** @internal The session this handle is currently attached to. */
  sessionRef(): Session | null {
    return this.session;
  }

  /** @internal Binds a freshly created document and publishes readiness. */
  attach(binding: LspDocumentBinding): void {
    if (this.released || this.status === "dead") {
      binding.dispose();
      return;
    }
    this.binding = binding;
    this.publish("ready", binding);
  }

  /** @internal Moves the handle to the winning session of a root race. */
  rebind(session: Session): void {
    this.session = session;
  }

  /** @internal Restart/start: the handle rides a replacement session, so a
   * dead handle becomes attachable again and its editor rebinds. */
  reattach(session: Session): void {
    if (this.released) return;
    this.session = session;
    this.binding = null;
    this.publish("connecting", null);
  }

  /** @internal Whether this handle already holds a document binding. */
  hasBinding(): boolean {
    return this.binding !== null;
  }

  /** @internal The session went away: editors fall back to syntax-only. */
  markDead(): void {
    if (this.released) return;
    this.binding = null;
    this.publish("dead", null);
  }

  /** @internal Manager disposal: no exit semantics, just detach. */
  markReleased(): void {
    if (this.released) return;
    this.released = true;
    this.session = null;
    this.binding = null;
    this.publish("released", null);
  }

  private publish(
    status: LspSessionStatus,
    binding: LspDocumentBinding | null,
  ): void {
    this.status = status;
    const next = snapshotFor(status, binding);
    if (next === this.snapshot) return;
    this.snapshot = next;
    for (const listener of [...this.listeners]) listener();
  }
}

export class LspSessionManager {
  private readonly sessions = new Map<string, Session>();
  /** Sessions that died, kept by canonical key so their state and log stay
   * readable (and restartable) until a replacement takes the key. */
  private readonly dead = new Map<string, Session>();
  private readonly logs = new Map<string, readonly LspSessionLogEntry[]>();
  /** Canonical keys the user stopped; in memory only, cleared on reload. */
  private readonly stopped = new Set<string>();
  /** Replacements in flight, by the key they replace: the session they
   * replace stays out of the view until the replacement resolves or fails. */
  private readonly respawning = new Map<string, Session>();
  private readonly sessionListeners = new Set<() => void>();
  private sessionsSnapshot: readonly LspSessionView[] = [];
  private readonly options: LspSessionManagerOptions;
  private disposed = false;

  constructor(options: LspSessionManagerOptions) {
    this.options = options;
  }

  /**
   * Every session the app knows about: live ones (canonical only — a duplicate
   * that merged away is gone) followed by the dead ones still remembered.
   * Referentially stable until something changes, for `useSyncExternalStore`.
   */
  getSessions(): readonly LspSessionView[] {
    return this.sessionsSnapshot;
  }

  /** Notified on every session, attachment, and log change. */
  subscribeSessions(listener: () => void): () => void {
    this.sessionListeners.add(listener);
    return () => {
      this.sessionListeners.delete(listener);
    };
  }

  /**
   * Ends the session serving `(preset, root)` and starts a replacement from
   * its editors' original requests, rebinding every one of them — handle
   * identity survives, so each editor keeps its own subscription. Works on a
   * dead session too. False when no such session is known.
   */
  restart(presetId: string, root: string): boolean {
    const session = this.findSession(presetId, root);
    if (!session) return false;
    this.stopped.delete(sessionKey(presetId, normalizeAbsolutePath(root)));
    if (!session.closing) this.terminate(session, { toast: false });
    return this.respawn(session);
  }

  /**
   * Ends the session and detaches its editors, and keeps it stopped for the
   * rest of this app run: the attach path refuses documents under its root
   * until `start`. False when no such session is known.
   */
  stop(presetId: string, root: string): boolean {
    const session = this.findSession(presetId, root);
    if (!session) return false;
    if (!session.closing) this.terminate(session, { toast: false });
    this.stopped.add(sessionKey(presetId, normalizeAbsolutePath(root)));
    this.publish();
    return true;
  }

  /**
   * Lifts a stop and reattaches the editors still open on that session. With
   * no editor left it only lifts the stop, so the next open attaches normally.
   */
  start(presetId: string, root: string): boolean {
    const key = sessionKey(presetId, normalizeAbsolutePath(root));
    if (!this.stopped.has(key)) return false;
    this.stopped.delete(key);
    const session = this.dead.get(key);
    if (!session || session.handles.size === 0) {
      this.publish();
      return true;
    }
    return this.respawn(session);
  }

  /**
   * Whether the user stopped the session that would serve this document —
   * the attach path's one consultation of the stopped state.
   */
  isStoppedForDocument(presetId: string, path: string): boolean {
    for (const key of this.stopped) {
      const session = this.dead.get(key) ?? this.sessions.get(key);
      if (!session || session.presetId !== presetId) continue;
      if (session.root === null) continue;
      if (isPathInside(session.root, documentPath(session, path))) return true;
    }
    return false;
  }

  /**
   * The session serving a document, live or remembered — the status item's
   * read of the same map the attach path uses. A live claim wins over a
   * remembered one, and the tightest root wins among equals; a replacement in
   * flight hides the session it replaces. Null when no session claims the path.
   */
  sessionForDocument(presetId: string, path: string): LspSessionView | null {
    const session =
      this.servingDocument(this.sessions.values(), presetId, path) ??
      this.servingDocument(this.dead.values(), presetId, path);
    return session === null ? null : this.viewOf(session);
  }

  private servingDocument(
    sessions: IterableIterator<Session>,
    presetId: string,
    path: string,
  ): Session | null {
    let best: Session | null = null;
    for (const session of sessions) {
      if (session.presetId !== presetId) continue;
      if (session.key !== null && this.respawning.has(session.key)) continue;
      // A stopped session has no editors left, so its root answers for them.
      const claimed = [...session.handles].some(
        (handle) => handle.path === path,
      );
      const contained =
        session.root !== null &&
        isPathInside(session.root, documentPath(session, path));
      if (!claimed && !contained) continue;
      if (
        best === null ||
        (session.root?.length ?? 0) > (best.root?.length ?? 0)
      ) {
        best = session;
      }
    }
    return best;
  }

  /**
   * Claims language features for one document. Returns synchronously: the
   * handle starts `connecting` and publishes `ready` (with its binding) once
   * the session's initialize handshake and `didOpen` complete. Never throws —
   * a failed socket/connection degrades to a released handle.
   */
  acquire(request: LspSessionRequest): LspDocumentHandle {
    if (this.disposed) return this.inertHandle(request);
    const joinable = this.findJoinable(request);
    if (joinable) return this.attach(joinable, request);
    return this.spawn(request);
  }

  /**
   * Inverse of the document-URI builder (fix-lsp-definition-navigation, D3):
   * the workspace-relative path of a `file://` location inside this handle's
   * session file root. Null when the handle is detached, the session has no
   * reported file root, or the URI resolves outside it.
   */
  workspacePathForUri(handle: LspDocumentHandle, uri: string): string | null {
    if (this.disposed) return null;
    if (!(handle instanceof DocumentHandle)) return null;
    const session = handle.sessionRef();
    if (!session || session.closing || session.fileRoot === null) return null;
    const absolute = fromFileUri(uri);
    if (absolute === null) return null;
    const fileRoot = normalizeAbsolutePath(session.fileRoot).replace(
      /\/+$/,
      "",
    );
    if (!isPathInside(fileRoot, absolute)) return null;
    const relative = absolute.slice(fileRoot.length).replace(/^\/+/, "");
    return relative === "" ? null : relative;
  }

  /**
   * Releases every session without exit toasts. App shutdown/test helper;
   * regular editors release their own handles.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const session of [...this.sessions.values()]) {
      if (session.closing) continue;
      session.closing = true;
      session.phase = "closed";
      this.forget(session);
      const client = session.client;
      session.client = null;
      session.transport.detach();
      for (const handle of [...session.handles]) handle.markReleased();
      session.handles.clear();
      this.disposeBindings(session);
      session.refs = 0;
      try {
        client?.dispose();
      } catch {
        // A client that fails to dispose must not keep shutdown from closing.
      }
      try {
        session.socket.close();
      } catch {
        // Already-closed sockets are fine.
      }
    }
    for (const session of [...this.dead.values()]) {
      for (const handle of [...session.handles]) handle.markReleased();
      session.handles.clear();
    }
    this.dead.clear();
    this.sessions.clear();
    this.logs.clear();
    this.stopped.clear();
    this.respawning.clear();
    this.publish();
  }

  // --- acquisition ---------------------------------------------------------

  /**
   * Picks the session a request should join, if any:
   * - the provisional entry for the exact same (preset, path), so two opens of
   *   one file during handshake share that socket;
   * - otherwise the deepest ready/initializing session of the same preset
   *   whose reported root contains the resolved document path.
   */
  private findJoinable(request: LspSessionRequest): Session | null {
    const pending = this.sessions.get(
      pendingKey(request.presetId, request.path),
    );
    if (pending && pending.phase === "connecting") return pending;

    let best: Session | null = null;
    for (const session of this.sessions.values()) {
      if (session.presetId !== request.presetId) continue;
      if (session.phase !== "initializing" && session.phase !== "ready") {
        continue;
      }
      if (session.root === null || session.fileRoot === null) continue;
      if (!isPathInside(session.root, documentPath(session, request.path))) {
        continue;
      }
      // Prefer the tightest root when roots nest (deep-project markers).
      if (
        best === null ||
        (session.root?.length ?? 0) > (best.root?.length ?? 0)
      ) {
        best = session;
      }
    }
    return best;
  }

  private attach(
    session: Session,
    request: LspSessionRequest,
  ): LspDocumentHandle {
    const handle = new DocumentHandle(
      request.presetId,
      request.path,
      request.lspLanguageId,
      session,
      (released, previous, binding) =>
        this.handleReleased(released, previous, binding),
    );
    session.handles.add(handle);
    session.refs += 1;
    if (session.phase === "ready") this.openDocument(session, handle);
    this.publish();
    return handle;
  }

  private spawn(request: LspSessionRequest): LspDocumentHandle {
    const session = this.openSession(request);
    if (!session) return this.inertHandle(request);
    const handle = new DocumentHandle(
      request.presetId,
      request.path,
      request.lspLanguageId,
      session,
      (released, previous, binding) =>
        this.handleReleased(released, previous, binding),
    );
    session.handles.add(handle);
    session.refs = 1;
    this.publish();
    return handle;
  }

  /** Opens the socket and registers the provisional session; null when the
   * socket could not be opened at all. */
  private openSession(request: LspSessionRequest): Session | null {
    let socket: LspSocketLike;
    try {
      socket = this.options.connect(request.presetId, request.path);
    } catch {
      return null;
    }

    let session: Session | null = null;
    const transport = new WebSocketLspTransport(socket, (frame) => {
      if (session) this.handleControl(session, frame);
    });
    session = {
      presetId: request.presetId,
      initializationOptions: request.initializationOptions,
      socket,
      transport,
      phase: "connecting",
      provisionalKey: pendingKey(request.presetId, request.path),
      key: null,
      root: null,
      fileRoot: null,
      client: null,
      serverMessages: null,
      logKey: pendingKey(request.presetId, request.path),
      handles: new Set(),
      bindings: new Map(),
      refs: 0,
      closing: false,
      failure: null,
      respawnOf: null,
    };
    this.sessions.set(session.provisionalKey, session);
    transport.onClose(() => {
      if (session) this.handleSocketClosed(session);
    });
    return session;
  }

  /** The live or remembered session for a canonical key. */
  private findSession(presetId: string, root: string): Session | null {
    const key = sessionKey(presetId, normalizeAbsolutePath(root));
    return this.sessions.get(key) ?? this.dead.get(key) ?? null;
  }

  /**
   * Starts a replacement for an ended session and moves every editor still
   * holding a handle onto it. A replacement that cannot open reports the
   * failure on the remembered session and leaves the editors syntax-only.
   */
  private respawn(session: Session): boolean {
    const handles = [...session.handles];
    const key = session.key;
    if (handles.length === 0 || key === null) {
      this.publish();
      return false;
    }
    const replacement = this.openSession({
      presetId: session.presetId,
      path: handles[0].path,
      lspLanguageId: handles[0].lspLanguageId,
      initializationOptions: session.initializationOptions,
    });
    if (!replacement) {
      this.recordFailure(key, "Could not open a connection to the server");
      return false;
    }
    replacement.respawnOf = key;
    this.respawning.set(key, replacement);
    for (const handle of handles) {
      handle.reattach(replacement);
      replacement.handles.add(handle);
      replacement.refs += 1;
    }
    this.publish();
    return true;
  }

  /** Reports a failed start/restart on the session the item still shows. */
  private recordFailure(key: string, message: string): void {
    this.respawning.delete(key);
    const session = this.dead.get(key) ?? this.sessions.get(key);
    if (session) session.failure = message;
    this.publish();
  }

  private inertHandle(request: LspSessionRequest): LspDocumentHandle {
    return new DocumentHandle(
      request.presetId,
      request.path,
      request.lspLanguageId,
      null,
      () => {},
      "released",
    );
  }

  // --- session lifecycle ---------------------------------------------------

  private handleControl(session: Session, frame: LspControlFrame): void {
    if (session.closing) return;
    switch (frame.type) {
      case "ready":
        this.handleReady(session, frame);
        return;
      case "exit":
        this.handleExit(session, frame);
        return;
      case "log":
        this.handleLog(session, frame);
        return;
      case "error":
        // The bridge refused the spawn (unknown preset/invalid path); there is
        // no process to toast about. Degrade silently.
        this.terminate(session, { toast: false, failure: frame.message });
        return;
      default:
        return;
    }
  }

  private handleReady(session: Session, frame: LspReadyFrame): void {
    if (session.phase !== "connecting") return;
    const { root: reportedRoot, fileRoot: reportedFileRoot } = frame;
    if (
      typeof reportedRoot !== "string" ||
      typeof reportedFileRoot !== "string" ||
      !isAbsolutePath(reportedRoot) ||
      !isAbsolutePath(reportedFileRoot)
    ) {
      this.terminate(session, { toast: false });
      return;
    }
    const root = normalizeAbsolutePath(reportedRoot);
    const fileRoot = normalizeAbsolutePath(reportedFileRoot);
    const key = sessionKey(session.presetId, root);

    const existing = this.sessions.get(key);
    if (existing && existing !== session && !existing.closing) {
      this.mergeInto(existing, session);
      return;
    }

    this.sessions.delete(session.provisionalKey);
    session.phase = "initializing";
    session.key = key;
    session.root = root;
    session.fileRoot = fileRoot;
    this.sessions.set(key, session);
    this.dead.delete(key);
    this.respawning.delete(key);
    this.moveLog(session.logKey, key);
    session.logKey = key;

    const initialization: LspInitializeOptions = {
      rootUri: toFileUri(root),
      workspaceFolders: [toFileUri(root)],
    };
    if (
      session.initializationOptions !== undefined &&
      session.initializationOptions !== null
    ) {
      initialization.initializationOptions = session.initializationOptions;
    }
    if (this.options.clientInfo) {
      initialization.clientInfo = this.options.clientInfo;
    }

    try {
      session.client = this.options.createClient(
        session.transport,
        initialization,
      );
    } catch {
      this.terminate(session, { toast: false });
      return;
    }
    session.serverMessages = session.client.onServerMessage((message) =>
      this.handleServerMessage(session, message),
    );
    this.publish();
    session.client.ready.then(
      () => this.handleInitialized(session),
      () => this.terminate(session, { toast: false }),
    );
  }

  private handleInitialized(session: Session): void {
    if (session.closing || session.phase !== "initializing") return;
    session.phase = "ready";
    for (const handle of [...session.handles]) {
      this.openDocument(session, handle);
    }
    this.publish();
  }

  private handleExit(session: Session, frame: LspExitFrame): void {
    const stderr = typeof frame.stderr === "string" ? frame.stderr : "";
    this.terminate(session, { toast: true, stderr });
  }

  /**
   * Opens one document binding for `handle`. A binding failure only loses that
   * document's features; the session and its other editors stay up.
   */
  private openDocument(session: Session, handle: DocumentHandle): void {
    const client = session.client;
    const fileRoot = session.fileRoot;
    if (!client || !fileRoot) return;
    if (session.phase !== "ready") return;
    if (handle.sessionRef() !== session) return;
    if (handle.hasBinding()) return;
    try {
      const binding = client.document({
        documentUri: toFileUri(joinAbsolutePath(fileRoot, handle.path)),
        languageId: handle.lspLanguageId,
      });
      session.bindings.set(binding, (session.bindings.get(binding) ?? 0) + 1);
      handle.attach(binding);
    } catch {
      handle.markDead();
    }
  }

  /**
   * A second socket resolved to a root that is already live. The existing
   * session wins: adopt its editors, then close the duplicate's socket (the
   * server kills that child). Both ends were still handshaking, so no editor
   * had a binding on the duplicate yet.
   */
  private mergeInto(canonical: Session, duplicate: Session): void {
    duplicate.closing = true;
    duplicate.phase = "closed";
    this.sessions.delete(duplicate.provisionalKey);
    duplicate.transport.detach();
    this.moveLog(duplicate.logKey, canonical.logKey);
    try {
      duplicate.socket.close();
    } catch {
      // Already-closed sockets are fine.
    }
    duplicate.serverMessages?.dispose();
    duplicate.serverMessages = null;
    const client = duplicate.client;
    duplicate.client = null;
    try {
      client?.dispose();
    } catch {
      // Disposal is best-effort on a session that never synchronized.
    }

    const adopted = [...duplicate.handles];
    duplicate.handles.clear();
    duplicate.refs = 0;
    for (const handle of adopted) {
      handle.rebind(canonical);
      canonical.handles.add(handle);
      canonical.refs += 1;
    }
    if (canonical.phase === "ready") {
      for (const handle of adopted) this.openDocument(canonical, handle);
    }
    this.publish();
  }

  private handleReleased(
    handle: DocumentHandle,
    session: Session | null,
    binding: LspDocumentBinding | null,
  ): void {
    if (binding) this.releaseBinding(session, binding);
    if (!session) return;
    session.handles.delete(handle);
    session.refs = Math.max(0, session.refs - 1);
    if (session.refs === 0 && !session.closing) this.closeSession(session);
    this.publish();
  }

  /** Drops one handle's claim on a document binding, disposing it at zero. */
  private releaseBinding(
    session: Session | null,
    binding: LspDocumentBinding,
  ): void {
    if (!session) {
      binding.dispose();
      return;
    }
    const count = session.bindings.get(binding) ?? 0;
    if (count > 1) {
      session.bindings.set(binding, count - 1);
      return;
    }
    session.bindings.delete(binding);
    try {
      binding.dispose();
    } catch {
      // A binding that fails to dispose must not block the refcount release.
    }
  }

  /** Last editor left: close the socket so the server kills the child. */
  private closeSession(session: Session): void {
    if (session.closing) return;
    session.closing = true;
    session.phase = "closed";
    this.forget(session);
    this.logs.delete(session.logKey);
    this.disposeBindings(session);
    session.serverMessages?.dispose();
    session.serverMessages = null;
    const client = session.client;
    session.client = null;
    try {
      client?.dispose();
    } catch {
      // Closing must still happen when a client misbehaves on dispose.
    }
    session.transport.detach();
    try {
      session.socket.close(1000, "released");
    } catch {
      // Already-closed sockets are fine.
    }
  }

  private handleSocketClosed(session: Session): void {
    if (session.closing) return;
    // A child death always delivers an `exit` frame before the close; a bare
    // close means the connection itself died. Mark dead silently and let the
    // editors fall back to syntax-only (D6: no auto-respawn).
    this.terminate(session, { toast: false });
  }

  private terminate(
    session: Session,
    options: { toast: boolean; stderr?: string; failure?: string },
  ): void {
    if (session.closing) return;
    session.closing = true;
    session.phase = "closed";
    this.forget(session);
    this.recordDeath(session, options.stderr ?? "", options.failure);
    session.serverMessages?.dispose();
    session.serverMessages = null;
    const client = session.client;
    session.client = null;
    session.transport.detach();
    for (const handle of [...session.handles]) handle.markDead();
    this.disposeBindings(session);
    session.refs = 0;
    try {
      client?.dispose();
    } catch {
      // Best-effort: the session is already dead.
    }
    try {
      session.socket.close();
    } catch {
      // Already-closed sockets are fine.
    }
    this.publish();
    if (!options.toast) return;
    const tail = options.stderr ?? "";
    try {
      this.options.toastError(
        "Language server exited",
        tail ? { description: tail } : undefined,
      );
    } catch {
      // A broken toast surface must not break teardown.
    }
  }

  /** Disposes each document binding once, whatever the handle count was. */
  private disposeBindings(session: Session): void {
    for (const binding of [...session.bindings.keys()]) {
      try {
        binding.dispose();
      } catch {
        // Best-effort: teardown continues regardless.
      }
    }
    session.bindings.clear();
  }

  private forget(session: Session): void {
    this.sessions.delete(session.provisionalKey);
    if (session.key !== null) this.sessions.delete(session.key);
  }

  // --- observation and logs ------------------------------------------------

  private publish(): void {
    const views: LspSessionView[] = [];
    for (const session of this.sessions.values())
      views.push(this.viewOf(session));
    for (const session of this.dead.values()) {
      if (session.key !== null && this.respawning.has(session.key)) continue;
      views.push(this.viewOf(session));
    }
    this.sessionsSnapshot = views;
    for (const listener of [...this.sessionListeners]) listener();
  }

  private viewOf(session: Session): LspSessionView {
    let phase: LspSessionPhase =
      session.phase === "closed" ? "dead" : session.phase;
    if (session.closing) phase = "dead";
    if (
      phase === "dead" &&
      session.key !== null &&
      this.stopped.has(session.key)
    ) {
      phase = "stopped";
    }
    return {
      presetId: session.presetId,
      root: session.root,
      phase,
      documents: [...session.handles].map((handle) => handle.path),
      log: this.logs.get(session.logKey) ?? EMPTY_LOG,
      failure: session.failure,
    };
  }

  private handleLog(session: Session, frame: LspLogFrame): void {
    const text = typeof frame.text === "string" ? frame.text : "";
    if (!text) return;
    this.appendEntries(session.logKey, [
      { source: "stderr", text, at: Date.now() },
    ]);
    this.publish();
  }

  /** `window/logMessage` and `window/showMessage` are the server's own log;
   * every other notification it sends is protocol traffic, not log output. */
  private handleServerMessage(
    session: Session,
    message: LspServerMessage,
  ): void {
    if (session.closing) return;
    if (
      message.method !== "window/logMessage" &&
      message.method !== "window/showMessage"
    ) {
      return;
    }
    const params = message.params;
    const text =
      typeof params === "object" &&
      params !== null &&
      typeof (params as { message?: unknown }).message === "string"
        ? (params as { message: string }).message
        : "";
    if (!text) return;
    this.appendEntries(session.logKey, [
      { source: "server", text, at: Date.now() },
    ]);
    this.publish();
  }

  private appendEntries(
    key: string,
    entries: readonly LspSessionLogEntry[],
  ): void {
    const next = [...(this.logs.get(key) ?? []), ...entries];
    this.logs.set(
      key,
      next.length > LSP_SESSION_LOG_CAPACITY
        ? next.slice(next.length - LSP_SESSION_LOG_CAPACITY)
        : next,
    );
  }

  /** Carries a session's early log to its canonical key once the root is known. */
  private moveLog(fromKey: string, toKey: string): void {
    if (fromKey === toKey) return;
    const early = this.logs.get(fromKey);
    this.logs.delete(fromKey);
    if (early && early.length > 0) this.appendEntries(toKey, early);
  }

  /**
   * A dead session stays enumerable — with its editors and its log — until a
   * replacement takes its key. One that never resolved has no identity to
   * remember, so its provisional log goes with it.
   */
  private recordDeath(
    session: Session,
    stderr: string,
    failure?: string,
  ): void {
    if (session.key === null) {
      this.logs.delete(session.logKey);
      // A replacement that died before resolving reports on the session the
      // item still shows, so the failure is visible where the user acted.
      if (session.respawnOf !== null) {
        this.recordFailure(
          session.respawnOf,
          failure ?? (stderr || "The language server did not start"),
        );
      }
      return;
    }
    this.dead.set(session.key, session);
    if (failure) session.failure = failure;
    const log = this.logs.get(session.logKey) ?? [];
    // The exit tail repeats stderr already streamed; keep it only when nothing
    // streamed, as for an extension-host session that has no child stderr.
    if (stderr && !log.some((entry) => entry.source === "stderr")) {
      this.appendEntries(session.logKey, [
        { source: "stderr", text: stderr, at: Date.now() },
      ]);
    }
  }
}

/** Absolute path of a requested document within its session's file root. */
function documentPath(session: Session, path: string): string {
  const fileRoot = session.fileRoot ?? session.root ?? "/";
  return joinAbsolutePath(fileRoot, path);
}
