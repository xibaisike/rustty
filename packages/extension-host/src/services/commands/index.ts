import {
  NID,
  type Rpc,
  SerializableObjectWithBuffers,
} from "@ttyx/vscode-protocol";
import { argsOf, listOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { CommandsPort } from "./port.js";

export interface CommandsServicesOptions {
  /** The commands ttyx implements itself. */
  readonly port: CommandsPort;
  /** The host side of the call protocol, for the commands the extension host runs. */
  readonly rpc: Rpc;
}

export interface CommandsServices {
  /** The handlers to implement the command service with. */
  readonly handlers: {
    readonly MainThreadCommands: Record<string, ServiceHandler>;
  };
  /** Runs a command, in the extension host or in ttyx, wherever it is implemented. */
  execute(id: string, args?: readonly unknown[]): Promise<unknown>;
  /** Whether an extension registered the command. */
  contributed(id: string): boolean;
  /** The context keys the extension host set, by key. */
  contextKeys(): ReadonlyMap<string, unknown>;
}

function commandIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no command");
  }
  return value;
}

/**
 * The command the runtime's api commands map `setContext` to: an extension
 * that sets a context key — the mode a Vim extension is in, for instance —
 * reaches the host through it.
 */
const CONTEXT_KEY_COMMAND = "_setContext";

/**
 * The arguments a call carries, which travel as an object with buffers when
 * one of them holds bytes.
 */
const argumentsOf = (value: unknown): readonly unknown[] =>
  listOf(value instanceof SerializableObjectWithBuffers ? value.value : value);

/**
 * `MainThreadCommands`: the commands an extension registers, the commands
 * ttyx and the extension host answer `executeCommand` with, and the list of
 * both. A command an extension registered runs in the extension host, through
 * the call the host makes back to it; a command ttyx implements runs in ttyx;
 * anything else fails with an error naming the command, never with an empty
 * success the extension would read as a result. A command ttyx implements
 * without listing it — an editor action of the app's editors — is asked of
 * the port by name.
 *
 * `onCommand` activation is driven here: the extension host is asked to
 * activate the extensions that declare the command, and the command runs only
 * once that call has been answered — an extension registers its commands while
 * it activates, so running first would execute a command nobody implements yet.
 *
 * A context key is the host's own state rather than a command: the runtime
 * maps its `setContext` api command to `_setContext`, so an extension that
 * sets one — the mode a Vim extension is in, for instance — reaches the host
 * through it. The host records the key and answers; the keyboard reads the
 * keys when it resolves the `when` clause of a contributed keybinding.
 */
export function createCommandsServices({
  port,
  rpc,
}: CommandsServicesOptions): CommandsServices {
  const contributed = new Set<string>();
  const activations = new Map<string, Promise<unknown>>();
  const contextKeys = new Map<string, unknown>();

  /**
   * A context key the extension host set. The call names the key and carries
   * its value; a call that names no key is refused, the way a call that names
   * no command is.
   */
  const setContextKey = (args: readonly unknown[]): void => {
    const [key, value] = args;
    if (typeof key !== "string" || key === "") {
      throw new Error("the call names no context key");
    }
    contextKeys.set(key, value);
  };

  // The runtime activates once its extensions may run, unless the call asks it
  // to activate immediately, so the event is all this call carries. One call
  // per event, which every caller waits on: the extension host answers a
  // second call for an event it has already activated at once, and a command
  // that runs on every keystroke would otherwise make one call per keystroke.
  const activate = (id: string): Promise<unknown> => {
    const event = `onCommand:${id}`;
    const running = activations.get(event);
    if (running) return running;
    const started = rpc
      .call(NID.ExtHostExtensionService, "$activateByEvent", [event])
      .catch((error: unknown) => {
        activations.delete(event);
        throw error;
      });
    activations.set(event, started);
    return started;
  };

  const run = async (
    id: string,
    args: readonly unknown[],
  ): Promise<unknown> => {
    // A context key is the host's own state: it names no command, so it
    // neither activates an extension nor reaches ttyx's commands.
    if (id === CONTEXT_KEY_COMMAND) {
      setContextKey(args);
      return undefined;
    }
    await activate(id);
    if (contributed.has(id)) {
      return rpc.call(NID.ExtHostCommands, "$executeContributedCommand", [
        id,
        ...args,
      ]);
    }
    if (!port.list().includes(id) && port.supports?.(id) !== true) {
      throw new Error(
        `the command ${id} is not implemented by the ttyx extension host`,
      );
    }
    return port.execute(id, args);
  };

  return {
    handlers: {
      MainThreadCommands: {
        $registerCommand: (_method, args) => {
          const [id] = argsOf(args);
          contributed.add(commandIdOf(id));
        },
        $unregisterCommand: (_method, args) => {
          const [id] = argsOf(args);
          contributed.delete(commandIdOf(id));
        },
        $getCommands: () => [...new Set([...port.list(), ...contributed])],
        $fireCommandActivationEvent: (_method, args) => {
          const [id] = argsOf(args);
          // The extension host runs its own command next and never waits for
          // this answer, so the activation is started rather than awaited.
          void activate(commandIdOf(id)).catch(() => undefined);
        },
        $executeCommand: async (_method, args) => {
          const [id, commandArgs] = argsOf(args);
          return run(commandIdOf(id), argumentsOf(commandArgs));
        },
      },
    },
    execute: async (id, args = []) => run(commandIdOf(id), args),
    contributed: (id) => contributed.has(id),
    contextKeys: () => new Map(contextKeys),
  };
}
