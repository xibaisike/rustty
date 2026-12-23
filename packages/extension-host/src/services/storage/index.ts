import { argsOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { StoragePort } from "./port.js";

export interface StorageServicesOptions {
  /** Where an extension's values are kept between sessions. */
  readonly port: StoragePort;
}

export interface StorageServices {
  /** The handlers to implement the storage service's main-thread service with. */
  readonly handlers: {
    readonly MainThreadStorage: Record<string, ServiceHandler>;
  };
}

function keyOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no extension storage");
  }
  return value;
}

/**
 * `MainThreadStorage`: the values an extension's mementos keep between
 * sessions. The runtime parses what `$initializeExtensionStorage` answers as
 * JSON text, so a stored value travels as the text of the object the port
 * holds, and an extension that stored nothing is answered with nothing.
 *
 * The keys an extension asks to sync (`$registerExtensionStorageKeysToSync`)
 * are left unimplemented: ttyx keeps no synced storage to register them with,
 * and the unsupported policy answers a void call without an extension-visible
 * rejection.
 */
export function createStorageServices({
  port,
}: StorageServicesOptions): StorageServices {
  return {
    handlers: {
      MainThreadStorage: {
        $initializeExtensionStorage: (_method, args) => {
          const [shared, key] = argsOf(args);
          const value = port.get(shared === true, keyOf(key));
          return value === undefined ? undefined : JSON.stringify(value);
        },
        $setValue: (_method, args) => {
          const [shared, key, value] = argsOf(args);
          port.set(shared === true, keyOf(key), value);
        },
      },
    },
  };
}
