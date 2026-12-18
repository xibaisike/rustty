import type { AddressInfo, Socket } from "node:net";
import { createServer } from "node:net";

import { authorityOf } from "../relay/uri.js";
import type { PipeTimeouts } from "./scan.js";
import type { PipeSession } from "./session.js";
import { startPipeSession } from "./session.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1"]);

export interface StartPipeOptions {
  host: string;
  port: number;
  runtime: { host: string; port: number };
  log?: (message: string) => void;
  timeouts?: Partial<PipeTimeouts>;
}

export interface Pipe {
  host: string;
  port: number;
  address: string;
  sessions: Set<PipeSession>;
  close(): Promise<void>;
}

/**
 * The loopback listener ttyx bridges one WebSocket to. Every connection starts
 * one node extension-host session and then carries that session's
 * extension-host leg as the runtime's own bytes, both ways; a connection that
 * ends takes only its own session with it.
 */
export async function startPipe({
  host,
  port,
  runtime,
  log = () => {},
  timeouts = {},
}: StartPipeOptions): Promise<Pipe> {
  if (!LOOPBACK_HOSTS.has(host))
    throw new Error(`the pipe binds loopback addresses only: ${host}`);

  const sessions = new Set<PipeSession>();
  const sockets = new Set<Socket>();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    let session: PipeSession | null = null;
    let ended = false;
    // Bytes the browser sent before the session's leg exists.
    const pending: Uint8Array[] = [];

    const end = (reason: string) => {
      if (ended) return;
      ended = true;
      sockets.delete(socket);
      if (session) {
        sessions.delete(session);
        session.dispose();
      }
      socket.destroy();
      log(`VS Code pipe: ${reason}`);
    };

    socket.on("data", (chunk: Uint8Array) => {
      if (session) session.leg.write(chunk);
      else pending.push(chunk);
    });
    socket.on("close", () => end("the browser closed the session"));

    startPipeSession({ runtime, log, timeouts })
      .then((started) => {
        if (ended) {
          started.dispose();
          return;
        }
        session = started;
        sessions.add(started);
        started.leg.onData((chunk) => {
          if (!socket.destroyed) socket.write(chunk);
        });
        started.leg.onClose(end);
        for (const chunk of pending.splice(0)) started.leg.write(chunk);
      })
      .catch((error: unknown) =>
        end(
          `the session failed to start: ${(error as Error | null)?.message ?? error}`,
        ),
      );
  });

  await new Promise<void>((resolveListening, rejectListening) => {
    server.once("error", rejectListening);
    server.listen(port, host, () => {
      server.removeListener("error", rejectListening);
      resolveListening();
    });
  });
  const listener = server.address() as AddressInfo;

  return {
    host,
    port: listener.port,
    address: authorityOf(host, listener.port),
    sessions,
    async close() {
      for (const session of [...sessions]) {
        sessions.delete(session);
        session.dispose();
      }
      for (const socket of [...sockets]) socket.destroy();
      await new Promise<void>((resolveClosed) =>
        server.close(() => resolveClosed()),
      );
    },
  };
}

export { scanRuntimeExtensions } from "./scan.js";
export type {
  PipeEnvironment,
  PipeTimeouts,
  RuntimeScan,
  ScannedRuntime,
} from "./scan.js";
