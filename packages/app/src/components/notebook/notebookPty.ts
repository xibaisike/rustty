/**
 * App-side PtyTransport binding for notebook xterm cells — the
 * dock-integration follow-up named in add-notebook-interaction-cells
 * ("the app-side PtyTransport binding to the ttyx session channel").
 *
 * One transport == one ttyx server session == one real PTY:
 *
 *  - The session name is minted per transport (`nb-<cell>-…`), so a cell's
 *    Restart always spawns a FRESH shell instead of reattaching a dead one.
 *  - Attaching is a plain main-WS connection: `${wsBase}?pid=<name>` with the
 *    "tty" subprotocol. The server auto-creates the session and lazily spawns
 *    the PTY on first attach (ws.rs), so no REST pre-step is needed.
 *  - Wire protocol is the main terminal's, in LEGACY mode (no lazy_history,
 *    no cell_diff): the first client frame is the JSON auth message
 *    `{AuthToken?, columns, rows}`; input is `'0'+bytes`; resize is
 *    `'1'+{"columns":c,"rows":r}`. The server answers with raw PTY output in
 *    `'0'` frames — exactly what XtermCell's xterm.js instance consumes (it
 *    derives OSC titles from that stream itself). Every other server frame
 *    (preferences, session meta, window title, size) is ignored here.
 *  - The shared bootstrap token rides the auth frame (`AuthToken` omitted
 *    entirely on a credential-less server — harness convention). A
 *    server-delivered `pingInterval` arms the same idle-heartbeat `'6'` frame
 *    the main terminal uses, so gateway proxies don't drop an idle cell.
 *  - PTY exit: the server closes the WS (pty.rs close_all), which fires
 *    `onExit({code: null})` — the seam has no exit-code channel, and the
 *    cell's status dot + Restart own the rest.
 *  - Teardown: a WS drop deliberately does NOT kill the session (that
 *    survival is for main-terminal reconnects), so dispose() — cell unmount
 *    or Restart — closes the socket AND `DELETE /api/sessions/<name>` to reap
 *    the shell. An exited session is reaped immediately for the same reason.
 *
 * The factory `createNotebookPtyTransport` is module-level: XtermCell's
 * contract requires a referentially stable `createTransport` (a new identity
 * would restart every cell session on each render).
 */
import type {
  PtyExit,
  PtyTransport,
  PtyTransportFactory,
} from "@ttyx/xterm-kit";
import { getAppConfig } from "../../dock/appConfig";
import { wsUrl } from "../../server/endpoint";
import { apiUrl } from "../../utils/apiUrl";
import { ensureSharedToken } from "./bootstrap";

// Main-terminal Command enum (components/terminal/xterm/index.ts), server
// side; only the frames this seam actually speaks are named here.
const CLIENT_INPUT = 0x30; // '0'
const CLIENT_RESIZE = "1";
const CLIENT_PING = 0x36; // '6'
const SERVER_OUTPUT = 0x30; // '0'
const SERVER_PREFERENCES = 0x32; // '2'
const SOCKET_OPEN = 1; // WebSocket.OPEN, literal to keep fakes honest

/** Structural subset of WebSocket the transport drives (real or test fake). */
export interface PtySocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface SessionPtyDeps {
  /** WS endpoint base; default AppConfig.wsBase, else App.tsx's derivation. */
  wsBase?: string;
  /** Basic-auth token; default the shared bootstrap token (cached once). */
  getToken?: () => string | undefined | Promise<string | undefined>;
  /** Socket seam — tests inject a fake instead of a real WebSocket. */
  openSocket?: (url: string, protocols: string[]) => PtySocketLike;
  /** fetch seam for the session DELETE — tests inject a spy. */
  fetchImpl?: typeof fetch;
}

let sessionSeq = 0;

/**
 * Fresh, URL-safe session name per transport: the cell id (sanitized, for
 * recognizability in the sessions panel) plus a per-mint suffix so Restart
 * never collides with the session it is replacing.
 */
export function notebookSessionName(cellId: string): string {
  const safe = cellId.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 40) || "cell";
  sessionSeq += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `nb-${safe}-${sessionSeq.toString(36)}-${Date.now().toString(36)}-${rand}`;
}

function defaultWsBase(): string {
  try {
    return getAppConfig().wsBase;
  } catch {
    // AppConfig not set (unit tests): mirror App.tsx's own derivation.
  }
  return wsUrl("/ws");
}

export class SessionPtyTransport implements PtyTransport {
  readonly #name: string;
  readonly #deps: SessionPtyDeps;
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder("utf-8");
  readonly #dataListeners = new Set<(data: string) => void>();
  readonly #exitListeners = new Set<(exit: PtyExit) => void>();

  #socket: PtySocketLike | null = null;
  #connected = false; // a socket was created (dispose owes a session reap)
  #reaped = false; // the DELETE went out; never twice
  #open = false;
  #disposed = false;
  #exited = false;
  #token: string | undefined;
  #cols = 80;
  #rows = 24;
  /** Input framed but not yet sent: the socket opens after the factory returns. */
  #queue: Uint8Array[] = [];
  #heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(cellId: string, deps: SessionPtyDeps = {}) {
    this.#name = notebookSessionName(cellId);
    this.#deps = deps;
    // The seam contract wants the transport back synchronously, so the
    // connect rides the token promise. In production it is already resolved
    // (bootstrap awaited ensureSharedToken before the surface went ready),
    // so this costs one microtask; a failing token fetch connects without
    // credentials and lets the server's auth close speak for itself.
    const getToken = deps.getToken ?? ensureSharedToken;
    void Promise.resolve()
      .then(() => getToken())
      .then(
        (token) => this.#connect(token),
        () => this.#connect(undefined),
      );
  }

  /** The minted server-session name (tests + diagnostics). */
  get sessionName(): string {
    return this.#name;
  }

  write(data: string): void {
    if (this.#disposed || this.#exited || data.length === 0) return;
    const bytes = this.#encoder.encode(data);
    const frame = new Uint8Array(bytes.length + 1);
    frame[0] = CLIENT_INPUT;
    frame.set(bytes, 1);
    const socket = this.#socket;
    if (this.#open && socket !== null && socket.readyState === SOCKET_OPEN) {
      socket.send(frame);
    } else {
      this.#queue.push(frame); // flushed right after the auth frame
    }
  }

  resize(cols: number, rows: number): void {
    if (this.#disposed || this.#exited) return;
    this.#cols = Math.max(1, Math.round(cols));
    this.#rows = Math.max(1, Math.round(rows));
    const socket = this.#socket;
    // Before open the latest geometry simply rides the auth frame.
    if (!this.#open || socket === null || socket.readyState !== SOCKET_OPEN) {
      return;
    }
    const msg = JSON.stringify({ columns: this.#cols, rows: this.#rows });
    socket.send(this.#encoder.encode(CLIENT_RESIZE + msg));
  }

  onData(cb: (data: string) => void): () => void {
    if (this.#disposed) return () => {};
    this.#dataListeners.add(cb);
    return () => {
      this.#dataListeners.delete(cb);
    };
  }

  onExit(cb: (exit: PtyExit) => void): () => void {
    if (this.#disposed) return () => {};
    this.#exitListeners.add(cb);
    return () => {
      this.#exitListeners.delete(cb);
    };
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#queue = [];
    this.#dataListeners.clear();
    this.#exitListeners.clear();
    this.#stopHeartbeat();
    const socket = this.#socket;
    this.#socket = null;
    this.#open = false;
    if (socket !== null) {
      socket.removeEventListener("open", this.#onOpen);
      socket.removeEventListener("message", this.#onMessage);
      socket.removeEventListener("close", this.#onClose);
      try {
        socket.close();
      } catch {
        // An already-dead socket may throw; teardown must not.
      }
    }
    this.#reapSession();
  }

  // ---------- internals ----------

  #connect(token: string | undefined): void {
    if (this.#disposed) return;
    this.#token = token;
    const base = this.#deps.wsBase ?? defaultWsBase();
    const url = `${base}?pid=${encodeURIComponent(this.#name)}`;
    const socket = this.#deps.openSocket
      ? this.#deps.openSocket(url, ["tty"])
      : new WebSocket(url, ["tty"]);
    this.#socket = socket;
    this.#connected = true;
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", this.#onOpen);
    socket.addEventListener("message", this.#onMessage);
    socket.addEventListener("close", this.#onClose);
    // No "error" listener: browsers fire close after error, and the close is
    // the exit signal this seam understands.
  }

  #onOpen = (): void => {
    const socket = this.#socket;
    if (this.#disposed || socket === null) return;
    this.#open = true;
    // First frame MUST be the JSON auth message ('{' opcode): the server
    // discards everything until it arrives, then spawns/attaches the PTY.
    const auth: Record<string, unknown> = {
      columns: this.#cols,
      rows: this.#rows,
    };
    if (this.#token !== undefined) auth.AuthToken = this.#token;
    socket.send(this.#encoder.encode(JSON.stringify(auth)));
    const queued = this.#queue;
    this.#queue = [];
    for (const frame of queued) socket.send(frame);
  };

  #onMessage = (event: Event): void => {
    const data = (event as MessageEvent).data as unknown;
    if (!(data instanceof ArrayBuffer)) return; // text frames: nothing to us
    const frame = new Uint8Array(data);
    if (frame.length === 0) return;
    if (frame[0] === SERVER_PREFERENCES) {
      this.#applyPreferences(frame.subarray(1));
      return;
    }
    if (frame[0] !== SERVER_OUTPUT) return; // meta/title/size: xterm.js derives its own from the raw stream
    // Streaming decode: the server chunks PTY reads arbitrarily, so a UTF-8
    // sequence can straddle frames; incomplete tails stay in the decoder.
    const text = this.#decoder.decode(frame.subarray(1), { stream: true });
    if (text.length === 0) return;
    for (const cb of this.#dataListeners) cb(text);
  };

  #onClose = (): void => {
    this.#open = false;
    this.#stopHeartbeat();
    if (this.#disposed || this.#exited) return;
    this.#exited = true;
    const exit: PtyExit = { code: null };
    for (const cb of this.#exitListeners) cb(exit);
    // The PTY is gone (the server closes the WS when it exits); reap the
    // registry entry now so dead nb-* sessions never linger in the panel.
    this.#reapSession();
  };

  /** Server preferences ('2' JSON): only the keepalive interval matters. */
  #applyPreferences(payload: Uint8Array): void {
    let intervalMs = 0;
    try {
      const prefs = JSON.parse(new TextDecoder().decode(payload)) as {
        pingInterval?: number;
      };
      intervalMs = (prefs.pingInterval ?? 0) * 1000;
    } catch {
      return; // unparseable preferences: no heartbeat, like pingInterval 0
    }
    this.#stopHeartbeat();
    if (intervalMs <= 0) return;
    // Keep-warm only, and deliberately NOT gated on idleness: the frame is
    // one byte the server no-ops, and an idle cell behind a gateway proxy is
    // exactly what must not be dropped.
    this.#heartbeat = setInterval(() => {
      const socket = this.#socket;
      if (this.#open && socket !== null && socket.readyState === SOCKET_OPEN) {
        socket.send(Uint8Array.of(CLIENT_PING));
      }
    }, intervalMs);
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat !== null) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  /** DELETE the server session (idempotent; a 404 or network failure is a no-op). */
  #reapSession(): void {
    if (!this.#connected || this.#reaped) return;
    this.#reaped = true;
    const headers: Record<string, string> = {};
    if (this.#token !== undefined)
      headers.Authorization = `Basic ${this.#token}`;
    const doFetch = this.#deps.fetchImpl ?? fetch;
    void doFetch(apiUrl(`/api/sessions/${encodeURIComponent(this.#name)}`), {
      method: "DELETE",
      headers,
    }).catch(() => undefined);
  }
}

/**
 * The factory NotebookSurface hands to NotebookDocument: a fresh
 * SessionPtyTransport per cell session over the ttyx session channel.
 */
export const createNotebookPtyTransport: PtyTransportFactory = (cellId) =>
  new SessionPtyTransport(cellId);
