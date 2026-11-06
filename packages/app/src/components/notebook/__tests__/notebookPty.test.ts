/**
 * SessionPtyTransport tests — the app-side PtyTransport binding for notebook
 * xterm cells (add-notebook-interaction-cells follow-up: the ttyx session
 * channel). Drives the transport over a fake WS socket and a fetch spy, no
 * network: the wire contract pinned here is the main terminal's legacy-mode
 * protocol (JSON auth first frame, '0' input / '1' resize client frames, '0'
 * raw-output server frames), pre-open buffering, the streaming UTF-8 decode,
 * close-as-exit, and the DELETE reap that keeps cell shells from leaking.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createNotebookPtyTransport,
  notebookSessionName,
  type PtySocketLike,
  type SessionPtyDeps,
  SessionPtyTransport,
} from "../notebookPty";

/** Manual fake of the ttyx session WS: the test dispatches every event. */
class FakeSocket implements PtySocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;

  binaryType = "blob";
  readyState = FakeSocket.CONNECTING;
  readonly sent: Uint8Array[] = [];
  closeCalls = 0;
  readonly url: string;
  readonly protocols: string[];
  readonly #listeners = new Map<string, Set<(event: Event) => void>>();

  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
  }

  send(data: Uint8Array): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = FakeSocket.CLOSED;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  // ---- test drivers ----

  serverOpen(): void {
    this.readyState = FakeSocket.OPEN;
    this.#dispatch("open", {});
  }

  /** One binary server frame built from raw bytes. */
  serverFrame(...bytes: number[]): void {
    this.#dispatch("message", { data: new Uint8Array(bytes).buffer });
  }

  /** One binary server frame: opcode byte + a UTF-8/byte payload. */
  serverPayload(opcode: number, payload: Uint8Array): void {
    const frame = new Uint8Array(payload.length + 1);
    frame[0] = opcode;
    frame.set(payload, 1);
    this.#dispatch("message", { data: frame.buffer });
  }

  serverClose(): void {
    this.readyState = FakeSocket.CLOSED;
    this.#dispatch("close", {});
  }

  #dispatch(type: string, event: Record<string, unknown>): void {
    for (const listener of this.#listeners.get(type) ?? []) {
      listener(event as unknown as Event);
    }
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function fetchSpy(): ReturnType<typeof vi.fn> {
  return vi.fn(() => Promise.resolve(undefined));
}

interface Harness {
  transport: SessionPtyTransport;
  sockets: FakeSocket[];
  fetchImpl: ReturnType<typeof fetchSpy>;
}

function makeTransport(
  deps: Partial<SessionPtyDeps> = {},
  cellId = "cell-a",
): Harness {
  const sockets: FakeSocket[] = [];
  const fetchImpl = fetchSpy();
  const transport = new SessionPtyTransport(cellId, {
    wsBase: "ws://test/ws",
    getToken: () => "tok",
    openSocket: (url, protocols) => {
      const socket = new FakeSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...deps,
  });
  return { transport, sockets, fetchImpl };
}

/** The constructor connects over a promise chain: drain the microtasks. */
async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

async function connected(h: Harness): Promise<FakeSocket> {
  await flush();
  const socket = h.sockets[0];
  expect(socket).toBeDefined();
  socket!.serverOpen();
  return socket!;
}

function frameText(frame: Uint8Array): string {
  return decoder.decode(frame);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SessionPtyTransport — connect + auth handshake", () => {
  it("attaches a fresh pid-scoped session on the tty subprotocol", async () => {
    const h = makeTransport();
    await flush();
    expect(h.sockets.length).toBe(1);
    const socket = h.sockets[0]!;
    expect(socket.url).toMatch(/^ws:\/\/test\/ws\?pid=nb-cell-a-/);
    expect(socket.protocols).toEqual(["tty"]);
    expect(socket.binaryType).toBe("arraybuffer");
    h.transport.dispose();
  });

  it("sends the JSON auth frame first, with the token and geometry", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    expect(socket.sent.length).toBe(1);
    const auth = JSON.parse(frameText(socket.sent[0]!)) as Record<
      string,
      unknown
    >;
    expect(auth.AuthToken).toBe("tok");
    expect(auth.columns).toBe(80);
    expect(auth.rows).toBe(24);
    // Legacy mode: no lazy_history / cell_diff flags on the auth frame.
    expect("lazy_history" in auth).toBe(false);
    expect("cell_diff" in auth).toBe(false);
    h.transport.dispose();
  });

  it("omits AuthToken entirely on a credential-less server", async () => {
    const h = makeTransport({ getToken: () => undefined });
    const socket = await connected(h);
    const auth = JSON.parse(frameText(socket.sent[0]!)) as Record<
      string,
      unknown
    >;
    expect("AuthToken" in auth).toBe(false);
    h.transport.dispose();
  });
});

describe("SessionPtyTransport — input and resize framing", () => {
  it("buffers keystrokes before open and flushes them after the auth frame", async () => {
    const h = makeTransport();
    await flush();
    h.transport.write("ls -la\r");
    h.transport.write("pwd\r");
    const socket = h.sockets[0]!;
    expect(socket.sent.length).toBe(0); // nothing leaks pre-open
    socket.serverOpen();
    expect(socket.sent.length).toBe(3); // auth + both queued inputs, in order
    expect(socket.sent[1]![0]).toBe(0x30);
    expect(frameText(socket.sent[1]!).slice(1)).toBe("ls -la\r");
    expect(frameText(socket.sent[2]!).slice(1)).toBe("pwd\r");
    h.transport.dispose();
  });

  it("sends live input as '0'+bytes once open", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    h.transport.write("echo hi\r");
    const frame = socket.sent[1]!;
    expect(frame[0]).toBe(0x30);
    expect(frameText(frame).slice(1)).toBe("echo hi\r");
    h.transport.dispose();
  });

  it("rides pre-open geometry on the auth frame, then sends '1' resize frames", async () => {
    const h = makeTransport();
    await flush();
    h.transport.resize(120, 40);
    const socket = h.sockets[0]!;
    socket.serverOpen();
    const auth = JSON.parse(frameText(socket.sent[0]!)) as Record<
      string,
      unknown
    >;
    expect(auth.columns).toBe(120);
    expect(auth.rows).toBe(40);
    expect(socket.sent.length).toBe(1); // no separate resize frame pre-open

    h.transport.resize(100, 30);
    expect(socket.sent[1]![0]).toBe(0x31);
    expect(JSON.parse(frameText(socket.sent[1]!).slice(1))).toEqual({
      columns: 100,
      rows: 30,
    });

    // Degenerate fits clamp to a 1x1 PTY, never 0.
    h.transport.resize(0, -5);
    expect(JSON.parse(frameText(socket.sent[2]!).slice(1))).toEqual({
      columns: 1,
      rows: 1,
    });
    h.transport.dispose();
  });
});

describe("SessionPtyTransport — server frame routing", () => {
  it("decodes '0' output frames through the streaming UTF-8 decoder", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    const chunks: string[] = [];
    h.transport.onData((data) => chunks.push(data));

    socket.serverPayload(0x30, encoder.encode("hello "));
    // "你" (E4 BD A0) split across two frames: the incomplete tail must not
    // surface as garbage, and the character lands once its last byte arrives.
    socket.serverFrame(0x30, 0xe4, 0xbd);
    expect(chunks.join("")).toBe("hello ");
    socket.serverFrame(0x30, 0xa0, 0x6f, 0x6b);
    expect(chunks.join("")).toBe("hello 你ok");
    h.transport.dispose();
  });

  it("ignores preferences, session-meta, window-title, and size frames", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    const onData = vi.fn();
    h.transport.onData(onData);

    socket.serverPayload(0x32, encoder.encode('{"pingInterval":0}'));
    socket.serverPayload(0x3b, encoder.encode('{"cwd":"/w"}'));
    socket.serverPayload(0x31, encoder.encode("some title"));
    socket.serverPayload(0x33, encoder.encode('{"columns":80,"rows":24}'));
    expect(onData).not.toHaveBeenCalled();
    h.transport.dispose();
  });

  it("arms the server-delivered keepalive and stops it on dispose", async () => {
    vi.useFakeTimers();
    const h = makeTransport();
    await flush();
    const socket = h.sockets[0]!;
    socket.serverOpen();
    socket.serverPayload(0x32, encoder.encode('{"pingInterval":1}'));

    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);
    const pings = socket.sent.filter(
      (frame) => frame.length === 1 && frame[0] === 0x36,
    );
    expect(pings.length).toBe(2);

    h.transport.dispose();
    vi.advanceTimersByTime(5000);
    const after = socket.sent.filter(
      (frame) => frame.length === 1 && frame[0] === 0x36,
    );
    expect(after.length).toBe(2); // no beats after teardown
  });
});

describe("SessionPtyTransport — exit and teardown", () => {
  it("socket close fires onExit once and reaps the server session", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    const exits: unknown[] = [];
    h.transport.onExit((exit) => exits.push(exit));

    socket.serverClose();
    expect(exits).toEqual([{ code: null }]);
    socket.serverClose(); // a repeated close event must not double-fire
    expect(exits.length).toBe(1);

    // The dead session is DELETEd (Basic auth rides the harness convention).
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = h.fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`/api/sessions/${h.transport.sessionName}`);
    expect(init.method).toBe("DELETE");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Basic tok",
    );

    // An exited transport is inert: writes never reach the wire.
    const sentBefore = socket.sent.length;
    h.transport.write("ignored");
    expect(socket.sent.length).toBe(sentBefore);
    h.transport.dispose();
    expect(h.fetchImpl).toHaveBeenCalledTimes(1); // never reaped twice
  });

  it("dispose closes the socket, reaps the session, and silences events", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    const onExit = vi.fn();
    const onData = vi.fn();
    h.transport.onExit(onExit);
    h.transport.onData(onData);

    h.transport.dispose();
    expect(socket.closeCalls).toBe(1);
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);

    // Post-dispose server traffic (a racing frame/close) fires nothing.
    socket.serverPayload(0x30, encoder.encode("late"));
    socket.serverClose();
    expect(onData).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();

    h.transport.dispose(); // idempotent
    expect(socket.closeCalls).toBe(1);
    expect(h.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("subscribing after dispose hands back inert unsubscribes", async () => {
    const h = makeTransport();
    await connected(h);
    h.transport.dispose();
    const offData = h.transport.onData(() => {});
    const offExit = h.transport.onExit(() => {});
    expect(offData).toBeTypeOf("function");
    expect(offExit).toBeTypeOf("function");
    offData();
    offExit();
  });

  it("unsubscribe stops delivery without touching other listeners", async () => {
    const h = makeTransport();
    const socket = await connected(h);
    const first: string[] = [];
    const second: string[] = [];
    const offFirst = h.transport.onData((d) => first.push(d));
    h.transport.onData((d) => second.push(d));

    socket.serverPayload(0x30, encoder.encode("a"));
    offFirst();
    socket.serverPayload(0x30, encoder.encode("b"));
    expect(first).toEqual(["a"]);
    expect(second).toEqual(["a", "b"]);
    h.transport.dispose();
  });
});

describe("the exported factory + session naming", () => {
  it("mints a fresh unique session per call (Restart never reattaches)", async () => {
    const sockets: FakeSocket[] = [];
    vi.stubGlobal(
      "WebSocket",
      class extends FakeSocket {
        constructor(url: string, protocols: string[]) {
          super(url, protocols);
          sockets.push(this);
        }
      },
    );
    vi.stubGlobal("fetch", fetchSpy() as unknown as typeof fetch);

    const a = createNotebookPtyTransport(
      "cell-1",
      "terminal",
    ) as SessionPtyTransport;
    const b = createNotebookPtyTransport(
      "cell-1",
      "terminal",
    ) as SessionPtyTransport;
    expect(a).toBeInstanceOf(SessionPtyTransport);
    expect(a.sessionName).not.toBe(b.sessionName);
    expect(a.sessionName.startsWith("nb-cell-1-")).toBe(true);

    // Let both connect through the production path, then tear them down:
    // each factory call must own its own socket lifecycle.
    await flush();
    expect(sockets.length).toBe(2);
    a.dispose();
    b.dispose();
    expect(sockets.every((s) => s.closeCalls === 1)).toBe(true);
  });

  it("sanitizes cell ids into URL-safe session names", () => {
    const name = notebookSessionName("a/b c..");
    expect(name).toMatch(/^nb-a_b_c_-/);
    expect(name).toMatch(/^nb-[A-Za-z0-9_-]+$/);
    expect(notebookSessionName("")).toMatch(/^nb-cell-/);
  });
});
