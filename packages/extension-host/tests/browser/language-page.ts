/**
 * Drives one extension-backed language session the way ttyx's editor does: one
 * WebSocket to `/ws/lsp?preset=vscode`, bare JSON-RPC text frames, and the
 * `ready`/`exit` control envelopes. Every frame the session sends is recorded
 * in order, so two runs can be compared frame for frame.
 */

export interface LanguageOptions {
  /** The server's base path, as the route is mounted. */
  readonly basePath: string;
  /** The page's own session token, which its requests to ttyx carry. */
  readonly token: string;
  /** The workspace-relative path the session opens. */
  readonly path: string;
  /** The text the session opens the document with. */
  readonly text: string;
  /** How long a single answer may take; the facade pairs before the first. */
  readonly timeoutMs: number;
}

export interface LanguageResult {
  readonly error: string | null;
  /** Every frame the session sent, in order. */
  readonly frames: readonly unknown[];
  /** The close code the session ended with, once it ended. */
  readonly closeCode: number | null;
}

declare global {
  interface Window {
    verifyLanguageSession(options: LanguageOptions): Promise<LanguageResult>;
  }
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

async function verifyLanguageSession(
  options: LanguageOptions,
): Promise<LanguageResult> {
  const frames: unknown[] = [];
  let closeCode: number | null = null;
  let error: string | null = null;
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${scheme}//${location.host}${options.basePath}/ws/lsp?preset=vscode&path=${encodeURIComponent(options.path)}`,
  );
  const waiters: ((frame: unknown) => boolean)[] = [];
  const ended = new Promise<void>((resolve) => {
    socket.addEventListener("close", (event) => {
      closeCode = event.code;
      resolve();
    });
  });
  socket.addEventListener("message", (event) => {
    if (typeof event.data !== "string") return;
    const frame: unknown = JSON.parse(event.data);
    frames.push(frame);
    for (const [index, matches] of waiters.entries()) {
      if (matches(frame)) {
        waiters.splice(index, 1);
        break;
      }
    }
  });

  const send = (message: unknown) => socket.send(JSON.stringify(message));
  const waitFor = (matches: (frame: unknown) => boolean, what: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`the session never sent ${what}`)),
        options.timeoutMs,
      );
      const existing = frames.find(matches);
      if (existing) {
        clearTimeout(timer);
        resolve();
        return;
      }
      waiters.push((frame) => {
        if (!matches(frame)) return false;
        clearTimeout(timer);
        resolve();
        return true;
      });
    });
  const idOf = (id: number) => (frame: unknown) =>
    typeof frame === "object" &&
    frame !== null &&
    (frame as { id?: unknown }).id === id;
  const answer = async (id: number, method: string, params?: unknown) => {
    send({ jsonrpc: "2.0", id, method, params });
    await waitFor(idOf(id), `an answer to ${method}`);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("the language socket failed")),
        { once: true },
      );
    });
    await waitFor(
      (frame) => (frame as { type?: unknown }).type === "ready",
      "its ready frame",
    );
    const ready = frames[0] as { root: string };
    await answer(1, "initialize", {
      processId: null,
      rootUri: null,
      capabilities: {},
    });
    send({ jsonrpc: "2.0", method: "initialized", params: {} });
    const uri = `file://${ready.root}/${options.path}`;
    send({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: {
        textDocument: {
          uri,
          languageId: "rust",
          version: 1,
          text: options.text,
        },
      },
    });
    await answer(2, "textDocument/hover", {
      textDocument: { uri },
      position: { line: 0, character: 0 },
    });
    await answer(3, "textDocument/semanticTokens/full", {
      textDocument: { uri },
    });
    await answer(4, "shutdown");
    send({ jsonrpc: "2.0", method: "exit" });
    await waitFor(
      (frame) => (frame as { type?: unknown }).type === "exit",
      "its exit frame",
    );
    await ended;
  } catch (cause) {
    error = messageOf(cause);
  } finally {
    socket.close();
  }

  return { error, frames, closeCode };
}

window.verifyLanguageSession = verifyLanguageSession;
