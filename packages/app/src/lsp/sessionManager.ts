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
// Everything external is injected (`connect`, `createClient`, `toastError`)
// so unit tests drive mock sockets and scripted clients; the app singleton in
// `lspSessionManager.ts` is the only real wiring.

import type {
  LspClient,
  LspDocumentBinding,
  LspInitializeOptions,
  LspTransport,
} from "./kitTypes";
import {
  type LspControlFrame,
  type LspExitFrame,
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
  private readonly options: LspSessionManagerOptions;
  private disposed = false;

  constructor(options: LspSessionManagerOptions) {
    this.options = options;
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
    this.sessions.clear();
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
    return handle;
  }

  private spawn(request: LspSessionRequest): LspDocumentHandle {
    let socket: LspSocketLike;
    try {
      socket = this.options.connect(request.presetId, request.path);
    } catch {
      return this.inertHandle(request);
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
      handles: new Set(),
      bindings: new Map(),
      refs: 0,
      closing: false,
    };
    this.sessions.set(session.provisionalKey, session);
    transport.onClose(() => {
      if (session) this.handleSocketClosed(session);
    });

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
    return handle;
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
      case "error":
        // The bridge refused the spawn (unknown preset/invalid path); there is
        // no process to toast about. Degrade silently.
        this.terminate(session, { toast: false });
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
    try {
      duplicate.socket.close();
    } catch {
      // Already-closed sockets are fine.
    }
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
    this.disposeBindings(session);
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
    options: { toast: boolean; stderr?: string },
  ): void {
    if (session.closing) return;
    session.closing = true;
    session.phase = "closed";
    this.forget(session);
    const client = session.client;
    session.client = null;
    session.transport.detach();
    for (const handle of [...session.handles]) handle.markDead();
    session.handles.clear();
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
}

/** Absolute path of a requested document within its session's file root. */
function documentPath(session: Session, path: string): string {
  const fileRoot = session.fileRoot ?? session.root ?? "/";
  return joinAbsolutePath(fileRoot, path);
}
