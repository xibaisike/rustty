import type { ServiceHandler } from "../registry.js";

export interface LoggerServices {
  /** The handlers to implement the logger's main-thread service with. */
  readonly handlers: {
    readonly MainThreadLogger: Record<string, ServiceHandler>;
  };
}

/**
 * `MainThreadLogger`: the log files an extension host writes for itself and
 * for the extensions it hosts. ttyx keeps none, so the host answers the one
 * call whose rejection the extension host cannot survive and leaves the rest
 * to the unsupported policy.
 */
export function createLoggerServices(): LoggerServices {
  return {
    handlers: {
      MainThreadLogger: {
        // The extension host's `Logger` buffers every line it writes until
        // this call resolves, and the promise it chains has no catch: a
        // rejection leaves the logger buffering forever and surfaces as an
        // unhandled rejection. Resolving drops the buffered lines, which is
        // what ttyx does with extension-host logs.
        $createLogger: () => undefined,
      },
    },
  };
}
