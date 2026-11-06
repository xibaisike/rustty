/**
 * Browser transport binding (change add-agent-notebook-mvp, task 7.1).
 *
 * The real-world `AgentChannelTransport` for the dev harness (task 7.2) and
 * the app: fetch + WebSocket against the ttyd server, base-path aware, with
 * auth carried the same way the main terminal WS/token flow does:
 *
 * - HTTP: `Authorization: Basic <token>` header, token from
 *   `GET {base}/token` (see `fetchAuthToken`) or any injected provider.
 * - WS: the UPGRADE request itself must pass the server's shared auth
 *   middleware (same constraint as the main `/ws`), and the attach message
 *   additionally carries `AuthToken` (AgentChannel's `getToken` option —
 *   wire the SAME provider to both).
 *
 * Unit tests never touch this module's globals: they inject a mock
 * transport into AgentChannel. `fetchImpl`/`WebSocketImpl` are injectable
 * here too, so the binding itself is testable without a server.
 */
import { AgentChannelError } from "./errors";
import type { AgentChannelTransport, AgentSocket } from "./types";

export interface BrowserTransportOptions {
  /** Server origin (e.g. "http://127.0.0.1:7681"); default: same-origin. */
  baseUrl?: string;
  /** Server `--base-path` prefix (e.g. "/mounted"); default "". */
  basePath?: string;
  /** Basic-auth token provider (same token the attach message carries). */
  getToken?: () => string | undefined | Promise<string | undefined>;
  fetchImpl?: typeof globalThis.fetch;
  WebSocketImpl?: typeof globalThis.WebSocket;
}

function normalizeBasePath(basePath: string | undefined): string {
  return (basePath ?? "").replace(/\/+$/, "");
}

export function createBrowserTransport(options: BrowserTransportOptions = {}): AgentChannelTransport {
  const base = `${options.baseUrl ?? ""}${normalizeBasePath(options.basePath)}`;

  return {
    async request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
      const doFetch = options.fetchImpl ?? globalThis.fetch;
      const headers: Record<string, string> = {};
      if (body !== undefined) headers["content-type"] = "application/json";
      const token = await options.getToken?.();
      if (token !== undefined) headers.authorization = `Basic ${token}`;
      let response: Response;
      try {
        response = await doFetch(`${base}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch (error) {
        throw new AgentChannelError("transport", `fetch ${method} ${path} failed`, {
          cause: error,
        });
      }
      const text = await response.text();
      const json = text.length > 0 ? (tryParseJson(text) as T | null) : null;
      if (!response.ok) {
        const errorBody = json as { error?: string; message?: string } | null;
        throw new AgentChannelError(
          errorBody?.error ?? `http_${response.status}`,
          errorBody?.message ?? response.statusText,
          { status: response.status },
        );
      }
      return json as T;
    },

    connect(path: string): AgentSocket {
      const WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
      const url = wsUrl(`${base}${path}`, options.baseUrl);
      const ws = new WebSocketImpl(url);
      // The protocol is binary-framed; ArrayBuffer avoids Blob's async read.
      ws.binaryType = "arraybuffer";
      const socket: AgentSocket = {
        send(data) {
          ws.send(data instanceof Uint8Array ? data : String(data));
        },
        close() {
          try {
            ws.close();
          } catch {
            // Closing a failed/closed socket must not throw into the channel.
          }
        },
      };
      ws.onopen = () => socket.onOpen?.();
      ws.onmessage = (event: MessageEvent) => {
        const data: unknown = event.data;
        if (typeof data === "string") {
          socket.onMessage?.(data);
        } else if (data instanceof ArrayBuffer) {
          socket.onMessage?.(new Uint8Array(data));
        }
        // binaryType=arraybuffer means Blobs cannot occur; ignore anything else.
      };
      ws.onclose = (event: CloseEvent) =>
        socket.onClose?.({ code: event.code, reason: event.reason, wasClean: event.wasClean });
      ws.onerror = () =>
        socket.onError?.(new AgentChannelError("transport", `WebSocket ${path} error`));
      return socket;
    },
  };
}

/** Fetch the Basic-auth token exactly like the app's main flow: GET {base}/token. */
export async function fetchAuthToken(
  options: { baseUrl?: string; basePath?: string; fetchImpl?: typeof globalThis.fetch } = {},
): Promise<string> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const base = `${options.baseUrl ?? ""}${normalizeBasePath(options.basePath)}`;
  let response: Response;
  try {
    response = await doFetch(`${base}/token`);
  } catch (error) {
    throw new AgentChannelError("transport", "fetch /token failed", { cause: error });
  }
  if (!response.ok) {
    throw new AgentChannelError(`http_${response.status}`, response.statusText, {
      status: response.status,
    });
  }
  const json = tryParseJson(await response.text()) as { token?: string } | null;
  if (typeof json?.token !== "string") {
    throw new AgentChannelError("transport", "malformed /token response");
  }
  return json.token;
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** http(s) URL → ws(s) URL; a relative path resolves against the location. */
function wsUrl(httpUrl: string, baseUrl: string | undefined): string {
  if (httpUrl.startsWith("ws://") || httpUrl.startsWith("wss://")) return httpUrl;
  if (httpUrl.startsWith("http://")) return `ws://${httpUrl.slice("http://".length)}`;
  if (httpUrl.startsWith("https://")) return `wss://${httpUrl.slice("https://".length)}`;
  // Same-origin (no baseUrl): derive scheme+host from the page location.
  const location = globalThis.location;
  if (baseUrl === undefined && location) {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${location.host}${httpUrl}`;
  }
  return httpUrl;
}
