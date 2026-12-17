import { asObject, NID, type Rpc } from "@ttyx/vscode-protocol";
import { authorConfigurationInit } from "../../initialization/configuration.js";
import type { UriComponents } from "../../uri.js";
import { argsOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type {
  ConfigurationChange,
  ConfigurationStore,
  ConfigurationWrite,
} from "./store.js";

export interface ConfigurationServicesOptions {
  /** The configuration the extension host reads from and writes to. */
  readonly store: ConfigurationStore;
  /** The host side of the call protocol, for the pushes the service makes. */
  readonly rpc: Rpc;
  /**
   * The language a resource is written in, for a write the extension scopes to
   * a language without naming one. A write the host cannot scope is refused.
   */
  readonly languageOf?: (resource: UriComponents) => string | null;
}

export interface ConfigurationServices {
  /** The handlers to implement the configuration's main-thread service with. */
  readonly handlers: {
    readonly MainThreadConfiguration: Record<string, ServiceHandler>;
  };
  /** Stops following changes made outside the extension host. */
  dispose(): void;
}

/**
 * `MainThreadConfiguration`: the writes an extension makes, each answered with
 * the whole configuration and what changed in it, so the extension host's own
 * model reads back what was written. The extension host keeps no layer it was
 * not given, which is why every answer carries every layer.
 */
export function createConfigurationServices({
  store,
  rpc,
  languageOf,
}: ConfigurationServicesOptions): ConfigurationServices {
  // One queue, so the extension host observes the writes in the order they
  // were made. A push the extension host refuses is dropped: the store already
  // holds the value, and the next push carries it again.
  let tail: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = tail.then(task).then(
      () => undefined,
      () => undefined,
    );
    tail = next;
    return next;
  };

  const report = (change: ConfigurationChange): Promise<void> =>
    enqueue(async () => {
      await rpc
        .call(NID.ExtHostConfiguration, "$acceptConfigurationChanged", [
          authorConfigurationInit(store.snapshot()),
          {
            keys: [...change.keys],
            overrides: change.overrides.map(([identifier, keys]) => [
              identifier,
              [...keys],
            ]),
          },
        ])
        .then(
          () => undefined,
          () => undefined,
        );
    });

  const unsubscribe = store.subscribe((event) => {
    if (event.source === "external") void report(event.change);
  });

  return {
    handlers: {
      MainThreadConfiguration: {
        $updateConfigurationOption: async (_method, args) => {
          const call = argsOf(args);
          // A refused write changes nothing and reports nothing: the store
          // answers an unsupported target before it touches a layer.
          const change = store.update({
            ...writeOf(call, 3, languageOf),
            value: call[2],
          });
          await report(change);
        },
        $removeConfigurationOption: async (_method, args) => {
          const change = store.remove(writeOf(argsOf(args), 2, languageOf));
          await report(change);
        },
      },
    },
    dispose: () => unsubscribe(),
  };
}

function writeOf(
  args: readonly unknown[],
  overridesAt: number,
  languageOf: ((resource: UriComponents) => string | null) | undefined,
): ConfigurationWrite {
  const overrides = asObject(args[overridesAt]);
  const resource =
    overrides?.resource == null ? null : uriOf(overrides.resource);
  const named = overrides?.overrideIdentifier;
  let overrideIdentifier =
    typeof named === "string" && named !== "" ? named : null;
  if (overrideIdentifier === null && args[overridesAt + 1] === true) {
    const language = resource && languageOf ? languageOf(resource) : null;
    if (!language) {
      throw new Error(
        "the call scopes a configuration write to a language the host cannot name for the resource",
      );
    }
    overrideIdentifier = language;
  }
  return {
    target: targetOf(args[0]),
    key: args[1] as string,
    overrideIdentifier,
    resource,
  };
}

function targetOf(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number") {
    throw new Error(
      `the call names an unknown configuration target ${JSON.stringify(value)}`,
    );
  }
  return value;
}
