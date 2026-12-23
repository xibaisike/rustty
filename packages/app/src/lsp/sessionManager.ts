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

/** A status item's command, in the exthost's internal form: ready to execute. */
export interface LspStatusBarCommand {
  id: string;
  title?: string;
  arguments?: readonly unknown[];
}

/** An item's hover content: the extension's markdown and the trust it declared
 * for `command:` links (`isTrusted` true, or an explicit command allowlist). */
export interface LspStatusBarTooltip {
  markdown: string;
  trusted: boolean;
  trustedCommands: readonly string[] | null;
}

/** One `vscode.window.createStatusBarItem` entry, as the relay normalized it. */
export interface LspStatusBarEntry {
  entryId: number | string;
  id?: string;
  extensionId?: string;
  name?: string;
  text: string;
  tooltip: LspStatusBarTooltip | null;
  command: LspStatusBarCommand | null;
  color?: string;
  backgroundColor?: string;
  alignment: "left" | "right";
  priority: number;
}

export const STATUS_BAR_SET_METHOD = "ttyx/statusBar/setEntry";
export const STATUS_BAR_DISPOSE_METHOD = "ttyx/statusBar/disposeEntry";
export const STATUS_BAR_ACTIVATE_METHOD = "ttyx/statusBar/activate";
export const COMMANDS_REGISTER_METHOD = "ttyx/commands/register";
export const COMMANDS_UNREGISTER_METHOD = "ttyx/commands/unregister";
export const COMMANDS_EXECUTE_METHOD = "ttyx/commands/execute";
export const OUTPUT_REGISTER_METHOD = "ttyx/outputChannel/register";
export const OUTPUT_APPEND_METHOD = "ttyx/outputChannel/append";
export const OUTPUT_SET_METHOD = "ttyx/outputChannel/set";
export const OUTPUT_REVEAL_METHOD = "ttyx/outputChannel/reveal";
export const OUTPUT_CLOSE_METHOD = "ttyx/outputChannel/close";
export const OUTPUT_DISPOSE_METHOD = "ttyx/outputChannel/dispose";
export const OUTPUT_CLEAR_METHOD = "ttyx/outputChannel/clear";
export const TREE_VIEW_REGISTER_METHOD = "ttyx/treeView/register";
export const TREE_VIEW_REFRESH_METHOD = "ttyx/treeView/refresh";
export const TREE_VIEW_SET_MESSAGE_METHOD = "ttyx/treeView/setMessage";
export const TREE_VIEW_SET_TITLE_METHOD = "ttyx/treeView/setTitle";
export const TREE_VIEW_SET_BADGE_METHOD = "ttyx/treeView/setBadge";
export const TREE_VIEW_DISPOSE_METHOD = "ttyx/treeView/dispose";
export const TREE_VIEW_GET_CHILDREN_METHOD = "ttyx/treeView/getChildren";
export const TREE_VIEW_SET_EXPANDED_METHOD = "ttyx/treeView/setExpanded";
export const TREE_VIEW_SET_SELECTION_METHOD = "ttyx/treeView/setSelection";
export const TREE_VIEW_SET_VISIBLE_METHOD = "ttyx/treeView/setVisible";
export const TREE_VIEW_SET_CHECKBOX_METHOD = "ttyx/treeView/setCheckboxState";
export const TREE_VIEW_ACTIVATE_METHOD = "ttyx/treeView/activate";

/** One command an extension registered in its session's extension host. */
export interface LspExtensionCommand {
  id: string;
  extensionId?: string;
}

/** One `vscode.window.createOutputChannel` channel, as the relay mirrors it. */
export interface LspOutputChannel {
  id: string;
  name: string;
  languageId: string | null;
  extensionId: string | null;
  /** A `{ log: true }` channel: the extension's own log file. */
  log: boolean;
  /** What the channel retained, exactly as its producer wrote it. */
  content: string;
}

/** A channel an extension asked to show; `sequence` tells repeats apart. */
export interface LspOutputReveal {
  id: string;
  preserveFocus: boolean;
  sequence: number;
}

/** A channel an extension hid again; `sequence` tells repeats apart. */
export interface LspOutputClosed {
  id: string;
  sequence: number;
}

/** A view's badge, as `TreeView.badge` publishes it. */
export interface LspTreeViewBadge {
  value: number;
  tooltip: string | null;
}

/** One `vscode.window.createTreeView` view, as the relay registered it. */
export interface LspTreeView {
  viewId: string;
  title: string;
  description: string | null;
  /** The view's markdown message, or null when it carries none. */
  message: string | null;
  badge: LspTreeViewBadge | null;
  showCollapseAll: boolean;
  canSelectMany: boolean;
  /** Counts the refreshes the extension fired, so a view re-pulls on one. */
  revision: number;
}

/** One item of a tree view, as the relay normalized the exthost's DTO. */
export interface LspTreeItem {
  handle: string;
  /** The handle of the item's parent; null at the view's roots. */
  parentHandle: string | null;
  label: string;
  description: string | null;
  tooltip: LspStatusBarTooltip | null;
  /** The item's command, in the exthost's internal form: ready to execute. */
  command: LspStatusBarCommand | null;
  contextValue: string | null;
  themeIcon: { id: string; color: string | null } | null;
  /** 0 none, 1 collapsed, 2 expanded. */
  collapsibleState: 0 | 1 | 2;
  checkbox: { checked: boolean; tooltip: string | null } | null;
  accessibilityLabel: string | null;
}

/** What pulling a view's items answered. */
export interface LspTreeChildren {
  items: readonly LspTreeItem[];
  /** Handles whose children the provider failed to produce. */
  errors: readonly { handle: string | null; message: string }[];
}

/** One checkbox change the editor reports back to a view. */
export interface LspTreeCheckboxUpdate {
  handle: string;
  checked: boolean;
}

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

/** One shared empty log, so a silent session's view keeps its identity. */
const EMPTY_LOG: readonly LspSessionLogEntry[] = [];

/** One shared empty item list, for a session that publishes no status items. */
const EMPTY_STATUS_BAR: readonly LspStatusBarEntry[] = [];

/** One shared empty command list, for sessions that registered no commands. */
const EMPTY_COMMANDS: readonly LspExtensionCommand[] = [];

/** One shared empty channel list, for a session with no output channels. */
const EMPTY_OUTPUT_CHANNELS: readonly LspOutputChannel[] = [];

/** One shared empty view list, for a session with no tree views. */
const EMPTY_TREE_VIEWS: readonly LspTreeView[] = [];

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
  /** Extension status bar items, by entry id; cleared when the session dies. */
  statusBar: Map<string, LspStatusBarEntry>;
  /** Commands the session's extensions registered, by command id. */
  commands: Map<string, LspExtensionCommand>;
  /** Extension output channels, by channel id; cleared when the session dies. */
  outputChannels: Map<string, LspOutputChannel>;
  /** The channel an extension last asked to show, if any. */
  outputReveal: LspOutputReveal | null;
  /** The channel an extension last hid, if any. */
  outputClosed: LspOutputClosed | null;
  /** Extension tree views, by view id; cleared when the session dies. */
  treeViews: Map<string, LspTreeView>;
  /** In-flight relay requests, by the id we sent. */
  pendingRequests: Map<string, PendingRequest>;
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
  private commandsSnapshot: readonly LspExtensionCommand[] = EMPTY_COMMANDS;
  private requestSequence = 0;
  private revealSequence = 0;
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

  /**
   * The extension status bar items of the session serving a document, in
   * display order (left items first, then by descending priority). Empty when
   * no session claims the path or it publishes no items.
   */
  statusBarEntriesFor(
    presetId: string,
    path: string,
  ): readonly LspStatusBarEntry[] {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.statusBar.size === 0) return EMPTY_STATUS_BAR;
    return [...session.statusBar.values()].sort((a, b) => {
      if (a.alignment !== b.alignment) return a.alignment === "left" ? -1 : 1;
      return b.priority - a.priority;
    });
  }

  /** Runs a status item's command in the session serving the document. */
  activateStatusBarCommand(
    presetId: string,
    path: string,
    command: LspStatusBarCommand,
  ): void {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.closing) return;
    session.transport.send({
      jsonrpc: "2.0",
      method: STATUS_BAR_ACTIVATE_METHOD,
      params: { command },
    });
  }

  /** The output channels of the session serving a document, in the order the
   * extensions created them. Empty when no session claims the path. */
  outputChannelsFor(
    presetId: string,
    path: string,
  ): readonly LspOutputChannel[] {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.outputChannels.size === 0)
      return EMPTY_OUTPUT_CHANNELS;
    return [...session.outputChannels.values()];
  }

  /** The channel an extension last asked to show in that session, if any. */
  outputRevealFor(presetId: string, path: string): LspOutputReveal | null {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    return session?.outputReveal ?? null;
  }

  /** The channel an extension last hid in that session, if any. */
  outputClosedFor(presetId: string, path: string): LspOutputClosed | null {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    return session?.outputClosed ?? null;
  }

  /** The user cleared a channel: the relay drops what it retained too, and
   * answers with the channel's new content. */
  clearOutputChannel(presetId: string, path: string, id: string): void {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.closing) return;
    session.transport.send({
      jsonrpc: "2.0",
      method: OUTPUT_CLEAR_METHOD,
      params: { id },
    });
  }

  /** The tree views of the session serving a document, in registration order. */
  treeViewsFor(presetId: string, path: string): readonly LspTreeView[] {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.treeViews.size === 0) return EMPTY_TREE_VIEWS;
    return [...session.treeViews.values()];
  }

  /**
   * Pulls a view's items from the extension host: its roots when `handles` is
   * omitted, otherwise the children of those handles. Rejects when no live
   * session serves the document or the extension host failed to answer.
   */
  treeChildren(
    presetId: string,
    path: string,
    viewId: string,
    handles?: readonly string[],
  ): Promise<LspTreeChildren> {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.closing)
      return Promise.reject(new Error("No session serves this document"));
    const requestId = `ttyx-tree-${++this.requestSequence}`;
    return new Promise<LspTreeChildren>((resolve, reject) => {
      session.pendingRequests.set(requestId, {
        resolve: (result) => resolve(parseTreeChildren(result)),
        reject,
      });
      try {
        session.transport.send({
          jsonrpc: "2.0",
          id: requestId,
          method: TREE_VIEW_GET_CHILDREN_METHOD,
          params: { viewId, handles },
        });
      } catch (error) {
        session.pendingRequests.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Reports an item's expansion to the view's extension. */
  setTreeExpanded(
    presetId: string,
    path: string,
    viewId: string,
    handle: string,
    expanded: boolean,
  ): void {
    this.notifyTree(presetId, path, TREE_VIEW_SET_EXPANDED_METHOD, {
      viewId,
      handle,
      expanded,
    });
  }

  /** Reports the item the user selected and focused. */
  setTreeSelection(
    presetId: string,
    path: string,
    viewId: string,
    selectedHandles: readonly string[],
    focusedHandle: string | null,
  ): void {
    this.notifyTree(presetId, path, TREE_VIEW_SET_SELECTION_METHOD, {
      viewId,
      selectedHandles,
      focusedHandle,
    });
  }

  /** Reports whether the view is on screen. */
  setTreeVisible(
    presetId: string,
    path: string,
    viewId: string,
    visible: boolean,
  ): void {
    this.notifyTree(presetId, path, TREE_VIEW_SET_VISIBLE_METHOD, {
      viewId,
      visible,
    });
  }

  /** Reports checkbox changes the user made in the view. */
  setTreeCheckbox(
    presetId: string,
    path: string,
    viewId: string,
    updates: readonly LspTreeCheckboxUpdate[],
  ): void {
    this.notifyTree(presetId, path, TREE_VIEW_SET_CHECKBOX_METHOD, {
      viewId,
      updates,
    });
  }

  /** Runs a tree item's command in the session serving the document. */
  activateTreeItem(
    presetId: string,
    path: string,
    command: LspStatusBarCommand,
  ): void {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.closing) return;
    session.transport.send({
      jsonrpc: "2.0",
      method: TREE_VIEW_ACTIVATE_METHOD,
      params: { command },
    });
  }

  private notifyTree(
    presetId: string,
    path: string,
    method: string,
    params: Record<string, unknown>,
  ): void {
    const session = this.servingDocument(
      this.sessions.values(),
      presetId,
      path,
    );
    if (!session || session.closing) return;
    session.transport.send({ jsonrpc: "2.0", method, params });
  }

  /**
   * Every command the live sessions' extensions registered, the first session
   * per id. Referentially stable until a registration changes.
   */
  extensionCommands(): readonly LspExtensionCommand[] {
    return this.commandsSnapshot;
  }

  /**
   * Runs a registered command in the session that registered it. Resolves with
   * the extension's own result; rejects when no live session has the command
   * or the extension host failed to run it.
   */
  executeExtensionCommand(
    id: string,
    args: readonly unknown[] = [],
  ): Promise<unknown> {
    const session = [...this.sessions.values()].find(
      (candidate) => !candidate.closing && candidate.commands.has(id),
    );
    if (!session)
      return Promise.reject(
        new Error(`No session registered the command "${id}"`),
      );
    const requestId = `ttyx-commands-${++this.requestSequence}`;
    return new Promise<unknown>((resolve, reject) => {
      session.pendingRequests.set(requestId, { resolve, reject });
      try {
        session.transport.send({
          jsonrpc: "2.0",
          id: requestId,
          method: COMMANDS_EXECUTE_METHOD,
          params: { id, arguments: args },
        });
      } catch (error) {
        session.pendingRequests.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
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
      this.failPendingRequests(session);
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
      statusBar: new Map(),
      commands: new Map(),
      outputChannels: new Map(),
      outputReveal: null,
      outputClosed: null,
      treeViews: new Map(),
      pendingRequests: new Map(),
      bindings: new Map(),
      refs: 0,
      closing: false,
      failure: null,
      respawnOf: null,
    };
    this.sessions.set(session.provisionalKey, session);
    transport.onMessage((message) => {
      if (session) this.handleResponse(session, message);
    });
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
    this.failPendingRequests(duplicate);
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
    this.failPendingRequests(session);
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
    session.statusBar.clear();
    session.commands.clear();
    session.outputChannels.clear();
    session.outputReveal = null;
    session.outputClosed = null;
    session.treeViews.clear();
    this.failPendingRequests(session);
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
    this.refreshCommands();
    for (const listener of [...this.sessionListeners]) listener();
  }

  /** Re-derives the extension command list, keeping its identity when the
   * registrations are unchanged so observers can compare by reference. */
  private refreshCommands(): void {
    const next: LspExtensionCommand[] = [];
    const seen = new Set<string>();
    for (const session of this.sessions.values()) {
      for (const command of session.commands.values()) {
        if (seen.has(command.id)) continue;
        seen.add(command.id);
        next.push(command);
      }
    }
    const previous = this.commandsSnapshot;
    if (
      previous.length === next.length &&
      previous.every((command, index) => command === next[index])
    )
      return;
    this.commandsSnapshot = next;
  }

  /** Answers to the relay requests we sent ourselves. Their string ids keep
   * them invisible to the kit's JSON-RPC engine, which only resolves numeric
   * ones. */
  private handleResponse(session: Session, message: unknown): void {
    if (typeof message !== "object" || message === null) return;
    const frame = message as {
      id?: unknown;
      result?: unknown;
      error?: unknown;
    };
    if (typeof frame.id !== "string") return;
    const pending = session.pendingRequests.get(frame.id);
    if (!pending) return;
    session.pendingRequests.delete(frame.id);
    if (frame.error !== undefined && frame.error !== null) {
      const failure = frame.error as { message?: unknown };
      pending.reject(
        new Error(
          typeof failure.message === "string"
            ? failure.message
            : "The extension host failed to answer",
        ),
      );
      return;
    }
    pending.resolve(frame.result ?? null);
  }

  /** A session going away must not leave a request hanging. */
  private failPendingRequests(session: Session): void {
    const error = new Error("The session ended before the request answered");
    for (const pending of session.pendingRequests.values())
      pending.reject(error);
    session.pendingRequests.clear();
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
    if (message.method === STATUS_BAR_SET_METHOD) {
      const entry = parseStatusBarEntry(message.params);
      if (entry) {
        session.statusBar.set(String(entry.entryId), entry);
        this.publish();
      }
      return;
    }
    if (message.method === STATUS_BAR_DISPOSE_METHOD) {
      const entryId = (message.params as { entryId?: unknown } | null)?.entryId;
      if (
        (typeof entryId === "number" || typeof entryId === "string") &&
        session.statusBar.delete(String(entryId))
      ) {
        this.publish();
      }
      return;
    }
    if (message.method === COMMANDS_REGISTER_METHOD) {
      const command = parseExtensionCommand(message.params);
      if (command) {
        session.commands.set(command.id, command);
        this.publish();
      }
      return;
    }
    if (message.method === COMMANDS_UNREGISTER_METHOD) {
      const id = stringField((message.params as { id?: unknown } | null)?.id);
      if (id && session.commands.delete(id)) this.publish();
      return;
    }
    if (this.handleOutputMessage(session, message)) return;
    if (this.handleTreeViewMessage(session, message)) return;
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

  /**
   * Output-channel traffic from the relay; false when the message is not ours.
   * Entries are replaced rather than mutated, so observers comparing by
   * identity see every append and truncation.
   */
  private handleOutputMessage(
    session: Session,
    message: LspServerMessage,
  ): boolean {
    const params = (message.params ?? null) as Record<string, unknown> | null;
    switch (message.method) {
      case OUTPUT_REGISTER_METHOD: {
        const channel = parseOutputChannel(message.params);
        if (channel) {
          session.outputChannels.set(channel.id, channel);
          this.publish();
        }
        return true;
      }
      case OUTPUT_APPEND_METHOD: {
        const id = stringField(params?.id);
        const text = stringField(params?.text);
        const channel = id ? session.outputChannels.get(id) : undefined;
        if (channel && text) {
          session.outputChannels.set(channel.id, {
            ...channel,
            content: channel.content + text,
          });
          this.publish();
        }
        return true;
      }
      case OUTPUT_SET_METHOD: {
        const id = stringField(params?.id);
        const content = stringField(params?.content);
        const channel = id ? session.outputChannels.get(id) : undefined;
        if (channel && content !== undefined) {
          session.outputChannels.set(channel.id, { ...channel, content });
          this.publish();
        }
        return true;
      }
      case OUTPUT_REVEAL_METHOD: {
        const id = stringField(params?.id);
        if (id && session.outputChannels.has(id)) {
          session.outputReveal = {
            id,
            preserveFocus: params?.preserveFocus === true,
            sequence: ++this.revealSequence,
          };
          this.publish();
        }
        return true;
      }
      case OUTPUT_CLOSE_METHOD: {
        const id = stringField(params?.id);
        if (id && session.outputChannels.has(id)) {
          session.outputClosed = { id, sequence: ++this.revealSequence };
          this.publish();
        }
        return true;
      }
      case OUTPUT_DISPOSE_METHOD: {
        const id = stringField(params?.id);
        if (id && session.outputChannels.delete(id)) {
          if (session.outputReveal?.id === id) session.outputReveal = null;
          if (session.outputClosed?.id === id) session.outputClosed = null;
          this.publish();
        }
        return true;
      }
      default:
        return false;
    }
  }

  /** Tree-view traffic from the relay; false when the message is not ours. */
  private handleTreeViewMessage(
    session: Session,
    message: LspServerMessage,
  ): boolean {
    const params = (message.params ?? null) as Record<string, unknown> | null;
    switch (message.method) {
      case TREE_VIEW_REGISTER_METHOD: {
        const view = parseTreeView(message.params);
        if (view) {
          session.treeViews.set(view.viewId, view);
          this.publish();
        }
        return true;
      }
      case TREE_VIEW_REFRESH_METHOD: {
        this.updateTreeView(session, params, (view) => ({
          ...view,
          revision: view.revision + 1,
        }));
        return true;
      }
      case TREE_VIEW_SET_MESSAGE_METHOD: {
        const text = stringField(params?.message);
        this.updateTreeView(session, params, (view) => ({
          ...view,
          message: text ? text : null,
        }));
        return true;
      }
      case TREE_VIEW_SET_TITLE_METHOD: {
        this.updateTreeView(session, params, (view) => ({
          ...view,
          title: stringField(params?.title) ?? view.title,
          description: stringField(params?.description) ?? null,
        }));
        return true;
      }
      case TREE_VIEW_SET_BADGE_METHOD: {
        const badge = parseTreeBadge(params?.badge);
        this.updateTreeView(session, params, (view) => ({ ...view, badge }));
        return true;
      }
      case TREE_VIEW_DISPOSE_METHOD: {
        const viewId = stringField(params?.viewId);
        if (viewId && session.treeViews.delete(viewId)) this.publish();
        return true;
      }
      default:
        return false;
    }
  }

  private updateTreeView(
    session: Session,
    params: Record<string, unknown> | null,
    change: (view: LspTreeView) => LspTreeView,
  ): void {
    const viewId = stringField(params?.viewId);
    const view = viewId ? session.treeViews.get(viewId) : undefined;
    if (!view) return;
    session.treeViews.set(view.viewId, change(view));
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

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Validates the relay's `ttyx/commands/register` payload at the boundary. */
function parseExtensionCommand(params: unknown): LspExtensionCommand | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  const id = stringField(record.id);
  if (!id) return null;
  return { id, extensionId: stringField(record.extensionId) };
}

/** A command in the exthost's internal form; null when it carries no id. */
function parseCommand(value: unknown): LspStatusBarCommand | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const id = stringField(record.id);
  if (!id) return null;
  return {
    id,
    title: stringField(record.title),
    arguments: Array.isArray(record.arguments) ? record.arguments : undefined,
  };
}

/** Hover content in the relay's normalized form; null when it carries none. */
function parseTooltip(value: unknown): LspStatusBarTooltip | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const markdown = stringField(record.markdown);
  if (!markdown) return null;
  const allowed = record.trustedCommands;
  return {
    markdown,
    trusted: record.trusted === true,
    trustedCommands: Array.isArray(allowed)
      ? allowed.filter((id): id is string => typeof id === "string")
      : null,
  };
}

/** Validates the relay's normalized `$setEntry` payload at the boundary. */
function parseStatusBarEntry(params: unknown): LspStatusBarEntry | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  const entryId = record.entryId;
  if (typeof entryId !== "number" && typeof entryId !== "string") return null;
  return {
    entryId,
    id: stringField(record.id),
    extensionId: stringField(record.extensionId),
    name: stringField(record.name),
    text: stringField(record.text) ?? "",
    tooltip: parseTooltip(record.tooltip),
    command: parseCommand(record.command),
    color: stringField(record.color),
    backgroundColor: stringField(record.backgroundColor),
    alignment: record.alignment === "right" ? "right" : "left",
    priority: typeof record.priority === "number" ? record.priority : 0,
  };
}

/** Validates the relay's `ttyx/outputChannel/register` payload. */
function parseOutputChannel(params: unknown): LspOutputChannel | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  const id = stringField(record.id);
  if (!id) return null;
  return {
    id,
    name: stringField(record.name) ?? id,
    languageId: stringField(record.languageId) ?? null,
    extensionId: stringField(record.extensionId) ?? null,
    log: record.log === true,
    content: "",
  };
}

/** Validates the relay's `ttyx/treeView/register` payload. */
function parseTreeView(params: unknown): LspTreeView | null {
  if (typeof params !== "object" || params === null) return null;
  const record = params as Record<string, unknown>;
  const viewId = stringField(record.viewId);
  if (!viewId) return null;
  return {
    viewId,
    title: stringField(record.title) ?? viewId,
    description: stringField(record.description) ?? null,
    message: null,
    badge: null,
    showCollapseAll: record.showCollapseAll === true,
    canSelectMany: record.canSelectMany === true,
    revision: 0,
  };
}

function parseTreeBadge(value: unknown): LspTreeViewBadge | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.value !== "number") return null;
  return { value: record.value, tooltip: stringField(record.tooltip) ?? null };
}

/** One item of a `ttyx/treeView/getChildren` answer; null without a handle. */
function parseTreeItem(value: unknown): LspTreeItem | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const handle = stringField(record.handle);
  if (!handle) return null;
  const icon = record.themeIcon;
  let themeIcon: LspTreeItem["themeIcon"] = null;
  if (typeof icon === "object" && icon !== null) {
    const id = stringField((icon as Record<string, unknown>).id);
    if (id)
      themeIcon = {
        id,
        color: stringField((icon as Record<string, unknown>).color) ?? null,
      };
  }
  const rawCheckbox = record.checkbox;
  const checkbox =
    typeof rawCheckbox === "object" && rawCheckbox !== null
      ? {
          checked: (rawCheckbox as Record<string, unknown>).checked === true,
          tooltip:
            stringField((rawCheckbox as Record<string, unknown>).tooltip) ??
            null,
        }
      : null;
  const state = record.collapsibleState;
  return {
    handle,
    parentHandle: stringField(record.parentHandle) ?? null,
    label: stringField(record.label) ?? "",
    description: stringField(record.description) ?? null,
    tooltip: parseTooltip(record.tooltip),
    command: parseCommand(record.command),
    contextValue: stringField(record.contextValue) ?? null,
    themeIcon,
    collapsibleState: state === 1 || state === 2 ? state : 0,
    checkbox,
    accessibilityLabel: stringField(record.accessibilityLabel) ?? null,
  };
}

/** The answer to `ttyx/treeView/getChildren`, as far as it is well formed. */
function parseTreeChildren(result: unknown): LspTreeChildren {
  const record =
    typeof result === "object" && result !== null
      ? (result as Record<string, unknown>)
      : {};
  const items = (Array.isArray(record.items) ? record.items : [])
    .map(parseTreeItem)
    .filter((item): item is LspTreeItem => item !== null);
  const errors = (Array.isArray(record.errors) ? record.errors : [])
    .map((entry) => {
      if (typeof entry !== "object" || entry === null) return null;
      const error = entry as Record<string, unknown>;
      const message = stringField(error.message);
      return message
        ? { handle: stringField(error.handle) ?? null, message }
        : null;
    })
    .filter(
      (error): error is { handle: string | null; message: string } =>
        error !== null,
    );
  return { items, errors };
}
