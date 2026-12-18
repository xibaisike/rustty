import { argsOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { ClipboardPort } from "./port.js";

export interface ClipboardServicesOptions {
  /** The user's clipboard, as ttyx reaches it. */
  readonly port: ClipboardPort;
}

export interface ClipboardServices {
  /** The handlers to implement the clipboard's main-thread service with. */
  readonly handlers: {
    readonly MainThreadClipboard: Record<string, ServiceHandler>;
  };
}

/**
 * `MainThreadClipboard`: what an extension reads and writes is the user's own
 * clipboard. A read the clipboard refuses reaches the extension as a failure,
 * never as text the clipboard does not hold.
 */
export function createClipboardServices({
  port,
}: ClipboardServicesOptions): ClipboardServices {
  return {
    handlers: {
      MainThreadClipboard: {
        $readText: () => port.readText(),
        $writeText: (_method, args) => {
          const [text] = argsOf(args);
          if (typeof text !== "string") {
            throw new Error(
              "the call carries no text to write to the clipboard",
            );
          }
          return port.writeText(text);
        },
      },
    },
  };
}
