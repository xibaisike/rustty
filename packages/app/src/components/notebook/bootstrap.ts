/**
 * Notebook runtime bootstrap for the dock surface (add-agent-notebook-mvp,
 * task 10.1 / board task-12).
 *
 * Composes the CANONICAL xterm-kit pieces (task-5 API) for one mounted
 * notebook document:
 *
 *   NotebookModel + NotebookController (+ AgentChannel over the shared
 *   browser transport) + NotebookPersistence (doc open/auto-save, optimistic
 *   concurrency) + recoverRunsOnOpen (8.3 interrupted/reattach recovery) +
 *   per-run RawByteSidecars over the workspace file API (runs/<id>.ndjson,
 *   riding the server's mkdir=1 upload) + PagehideFlushPolicy (8.2).
 *
 * Ownership (skill react-mvc-component): PER-MOUNT model/controller/persistence
 * — two notebook tabs are two independent documents and run streams. Shared
 * app-wide singletons are stateless infrastructure only: the auth token
 * (cached once, main-app /token flow), the HTTP file storage, the agent
 * channel, and the pagehide flush policy (one window listener tracking every
 * notebook's sidecars).
 *
 * Auth/base-path mapping: AppConfig.tokenUrl ("<origin><base>/token") yields
 * the server base path; every request rides the same Basic token the main WS
 * uses (fetchAuthToken once, then a sync provider).
 *
 * Default cwd: a document that records no cwd resolves to its OWN directory
 * (workspace root from `?ws=` / the active session + file navigation), because
 * runs require an absolute cwd. An explicit frontmatter cwd always wins.
 *
 * The `openNotebookRuntime(path, infra?)` seam keeps this composition
 * unit-testable: tests inject InMemoryFileStorage + MockRunChannel; the
 * production default wires the singletons. `setNotebookRuntimeLoaderForTests`
 * stubs the whole loader for NotebookSurface render tests.
 */
import {
  AgentChannel,
  createBrowserTransport,
  createHttpFileStorage,
  type FileStorage,
  fetchAuthToken,
  NotebookController,
  NotebookModel,
  NotebookPersistence,
  PagehideFlushPolicy,
  RawByteSidecar,
  type RecoveryOutcome,
  type RunChannelPort,
  type RunLister,
  recoverRunsOnOpen,
  type SidecarSink,
  sidecarPathFor,
} from "@ttyx/xterm-kit";
import { getAppConfig } from "../../dock/appConfig";
import { activeSessionApi } from "../../dock/controller/ActiveSessionController";
import { enabledSkillIds } from "../../skills/store";
import { activeProjectId } from "../../projects/projectsStore";
import { resolveFileNavigation } from "../../utils/fileApi";

// ---------------------------------------------------------------------------
// Shared infrastructure singletons
// ---------------------------------------------------------------------------

/** Server base path derived from the app's tokenUrl ("<base>/token"). */
function serverBasePath(): string {
  try {
    const url = new URL(getAppConfig().tokenUrl);
    return url.pathname.replace(/\/token$/, "").replace(/\/+$/, "");
  } catch {
    return ""; // AppConfig not set (tests) → same-origin, no prefix
  }
}

let tokenValue: string | undefined;
let tokenPromise: Promise<string | undefined> | null = null;

/** Fetch the Basic-auth token once (main-app /token flow); failures = no auth. */
export function ensureSharedToken(): Promise<string | undefined> {
  tokenPromise ??= fetchAuthToken({ basePath: serverBasePath() }).then(
    (token) => {
      // A credential-less server answers with an EMPTY token: omit the header
      // and the attach AuthToken entirely (harness convention).
      tokenValue = token.length > 0 ? token : undefined;
      return tokenValue;
    },
    () => {
      tokenValue = undefined;
      return undefined;
    },
  );
  return tokenPromise;
}

const sharedGetToken = (): string | undefined => tokenValue;

let storageSingleton: FileStorage | null = null;
export function sharedFileStorage(): FileStorage {
  storageSingleton ??= createHttpFileStorage({
    basePath: serverBasePath(),
    getToken: sharedGetToken,
  });
  return storageSingleton;
}

let channelSingleton: AgentChannel | null = null;
export function sharedAgentChannel(): AgentChannel {
  channelSingleton ??= new AgentChannel({
    transport: createBrowserTransport({
      basePath: serverBasePath(),
      getToken: sharedGetToken,
    }),
    getToken: sharedGetToken,
  });
  return channelSingleton;
}

let policySingleton: PagehideFlushPolicy | null = null;
export function sharedFlushPolicy(): PagehideFlushPolicy {
  policySingleton ??= new PagehideFlushPolicy();
  return policySingleton;
}

/**
 * Default workspace cwd for NEW notebooks (lead-approved option ii): the
 * `?ws=` URL parameter (dev-harness precedent), persisted into the document
 * frontmatter at creation and editable per notebook in the ConfigBar. The
 * browser cannot know the server's file-root, and the file/git APIs
 * deliberately never leak host paths.
 */
export function defaultWorkspaceCwd(): string {
  try {
    return new URLSearchParams(window.location.search).get("ws") ?? "";
  } catch {
    return "";
  }
}

/** Parent directory of a workspace-relative path ("" for a root-level file). */
function parentDirectoryOf(path: string): string {
  const normalized = path.replace(/^\/+|\/+$/g, "");
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash);
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

function withoutTrailingSlash(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * Absolute workspace root for the notebook's workspace-relative paths.
 * `?ws=` (the dev/e2e harness) wins when present; otherwise derive it from
 * the active terminal session's cwd through the file API's navigation
 * resolver — the same root derivation the file explorer uses. Undefined when
 * no absolute root can be established.
 */
async function absoluteWorkspaceRoot(
  initialCwd: string,
): Promise<string | undefined> {
  if (isAbsolutePath(initialCwd)) return withoutTrailingSlash(initialCwd);
  const sessionId = activeSessionApi.activeSessionId;
  const sessionCwd =
    sessionId !== null ? activeSessionApi.cwdBySession.get(sessionId) : undefined;
  if (sessionCwd === undefined || !isAbsolutePath(sessionCwd)) return undefined;
  const root = withoutTrailingSlash(sessionCwd);
  const navigation = await resolveFileNavigation(activeProjectId(), root).catch(
    () => undefined,
  );
  if (navigation === undefined || navigation.state === "outsideWorkspace")
    return undefined;
  if (navigation.path === "") return root;
  const suffix = `/${navigation.path}`;
  return root.endsWith(suffix)
    ? root.slice(0, -suffix.length) || "/"
    : undefined;
}

/**
 * Effective cwd for a notebook whose document records none: the notebook's
 * own directory, resolved against the absolute workspace root. Undefined
 * when no root is known (runs keep the existing behavior then).
 */
async function notebookCwdDefault(
  path: string,
  initialCwd: string,
): Promise<string | undefined> {
  const root = await absoluteWorkspaceRoot(initialCwd);
  if (root === undefined) return undefined;
  const directory = parentDirectoryOf(path);
  if (directory === "") return root;
  return `${withoutTrailingSlash(root)}/${directory}`;
}

// ---------------------------------------------------------------------------
// Per-run sidecar sink (workspace file API; mirrors the proven dev-harness
// pattern: accumulated text republished per flushed chunk, failed chunks are
// retried without double-decoding).
// ---------------------------------------------------------------------------

class HttpSidecarSink implements SidecarSink {
  readonly #storage: FileStorage;
  readonly #path: string;
  readonly #decoder = new TextDecoder("utf-8");
  #text: string;
  #failedChunk: Uint8Array | null = null;

  constructor(storage: FileStorage, path: string, seedText = "") {
    this.#storage = storage;
    this.#path = path;
    this.#text = seedText;
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (chunk !== this.#failedChunk) {
      this.#text += this.#decoder.decode(chunk, { stream: true });
    }
    this.#failedChunk = null;
    try {
      // Unconditional write: the sidecar is append-only server-log content
      // and rides the upload route (mkdir=1 creates runs/ on first write).
      await this.#storage.writeText(this.#path, this.#text);
    } catch (error) {
      this.#failedChunk = chunk; // a retry must not re-decode the same bytes
      throw error;
    }
  }

  /** Flush the decoder tail after the sidecar's final flush. */
  async finish(): Promise<void> {
    const tail = this.#decoder.decode(new Uint8Array(0));
    if (tail.length > 0) {
      this.#text += tail;
      await this.#storage.writeText(this.#path, this.#text);
    }
  }
}

// ---------------------------------------------------------------------------
// Runtime composition (the loader seam)
// ---------------------------------------------------------------------------

/** What one mounted notebook document owns. */
export interface NotebookRuntime {
  controller: NotebookController;
  persistence: NotebookPersistence;
  /** Task 8.3 outcomes for the doc's recorded active-run bindings. */
  recovery: RecoveryOutcome[];
  /** Unmount/close: stop auto-save, untrack sidecars, dispose the model. */
  dispose(): void;
}

export type NotebookRuntimeResult =
  | { status: "ready"; runtime: NotebookRuntime }
  /** No document at the path (creation lives in Files → New notebook). */
  | { status: "missing" }
  /** The file exists but is not a valid notebook doc — never auto-converted. */
  | { status: "invalid"; code: string; message: string }
  | { status: "error"; message: string };

/** Injectable infrastructure (tests pass in-memory fakes). */
export interface NotebookInfra {
  storage: FileStorage;
  channel: RunChannelPort & RunLister;
  policy: { track(sidecar: RawByteSidecar): () => void };
  initialCwd: string;
}

function defaultInfra(): NotebookInfra {
  return {
    storage: sharedFileStorage(),
    channel: sharedAgentChannel(),
    policy: sharedFlushPolicy(),
    initialCwd: defaultWorkspaceCwd(),
  };
}

export async function openNotebookRuntime(
  path: string,
  infra?: NotebookInfra,
): Promise<NotebookRuntimeResult> {
  let resolved: NotebookInfra;
  if (infra) {
    resolved = infra;
  } else {
    await ensureSharedToken();
    resolved = defaultInfra();
  }

  const model = new NotebookModel({
    initialConfig: { cwd: resolved.initialCwd },
  });
  const untracks: (() => void)[] = [];
  const sinks: HttpSidecarSink[] = [];
  const controller = new NotebookController({
    model,
    channel: resolved.channel,
    // Read per run: a skill enabled in Settings applies to the next run of a
    // notebook that is already open (change add-settings-dialog-sections).
    getEnabledSkills: enabledSkillIds,
    createSidecar: (runId, seed) => {
      const sink = new HttpSidecarSink(
        resolved.storage,
        sidecarPathFor(path, runId),
        seed?.text ?? "",
      );
      sinks.push(sink);
      const sidecar = new RawByteSidecar({
        sink,
        debounceMs: 250,
        maxWaitMs: 1000,
      });
      untracks.push(resolved.policy.track(sidecar));
      return sidecar;
    },
  });
  const persistence = new NotebookPersistence({
    model,
    storage: resolved.storage,
    docPath: path,
  });

  let opened;
  try {
    opened = await persistence.open();
  } catch (error) {
    model.dispose();
    return {
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  if (!opened.existed) {
    model.dispose();
    return { status: "missing" };
  }
  if ("invalidDocument" in opened) {
    model.dispose();
    return {
      status: "invalid",
      code: opened.invalidDocument.code,
      message: opened.invalidDocument.message,
    };
  }

  // Default cwd: a document that records no cwd pins its runs to the
  // notebook's OWN directory (resolved against the workspace root). An
  // explicit frontmatter cwd always wins — hydrate already applied it.
  const recordedCwd = opened.doc.config.cwd;
  if (recordedCwd === undefined || recordedCwd === "") {
    const fallbackCwd = await notebookCwdDefault(path, resolved.initialCwd);
    if (fallbackCwd !== undefined) model.setConfig({ cwd: fallbackCwd });
  }

  // 8.3 recovery: reattach the doc-recorded live runs, or mark their cells
  // interrupted (sessionId retained). Recovery trouble must never block the
  // open — degraded outcomes surface through the cell badges.
  const recovery = await recoverRunsOnOpen({
    model,
    controller,
    channel: resolved.channel,
    storage: resolved.storage,
    docPath: path,
    bindings: opened.bindings,
  }).catch(() => [] as RecoveryOutcome[]);

  const stopAutoSave = persistence.startAutoSave();
  const runtime: NotebookRuntime = {
    controller,
    persistence,
    recovery,
    dispose: () => {
      stopAutoSave();
      for (const untrack of untracks) untrack();
      // Closing a tab force-saves pending edits and sidecar tails; the run
      // itself keeps executing server-side (zero-watcher survival).
      void persistence.flushAutoSave().catch(() => undefined);
      for (const sink of sinks) void sink.finish().catch(() => undefined);
      model.dispose();
    },
  };
  return { status: "ready", runtime };
}

export type NotebookRuntimeLoader = (
  path: string,
) => Promise<NotebookRuntimeResult>;

let loaderOverride: NotebookRuntimeLoader | null = null;

/** Test seam: replace the whole runtime loader (NotebookSurface render tests). */
export function setNotebookRuntimeLoaderForTests(
  loader: NotebookRuntimeLoader | null,
): void {
  loaderOverride = loader;
}

export function loadNotebookRuntime(
  path: string,
): Promise<NotebookRuntimeResult> {
  const loader =
    loaderOverride ?? ((target: string) => openNotebookRuntime(target));
  return loader(path);
}
