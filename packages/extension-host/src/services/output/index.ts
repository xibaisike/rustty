import { argsOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { OutputPort, OutputUpdateKind } from "./port.js";

export interface OutputServicesOptions {
  /** The channels ttyx shows an extension's output in. */
  readonly port: OutputPort;
}

export interface OutputServices {
  /** The handlers to implement the output service's main-thread service with. */
  readonly handlers: {
    readonly MainThreadOutputService: Record<string, ServiceHandler>;
  };
}

/** The protocol's update kinds, by the numbers the calls carry. */
const UPDATE_KINDS: Readonly<Record<number, OutputUpdateKind>> = {
  1: "append",
  2: "replace",
  3: "clear",
};

function channelIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no output channel");
  }
  return value;
}

function updateKindOf(value: unknown): OutputUpdateKind {
  const kind = typeof value === "number" ? UPDATE_KINDS[value] : undefined;
  if (kind === undefined) {
    throw new Error(
      `the call names an unknown output update kind ${String(value)}`,
    );
  }
  return kind;
}

/**
 * `MainThreadOutputService`: the channels an extension creates, and the calls
 * that report what it wrote to them. The content itself never travels through
 * this service — the extension host writes it to the channel's own file
 * through the host's file-system service — so a call carries only which
 * channel changed and how.
 */
export function createOutputServices({
  port,
}: OutputServicesOptions): OutputServices {
  let sequence = 0;

  return {
    handlers: {
      MainThreadOutputService: {
        $register: (_method, args) => {
          const [name, file, languageId, extensionId] = argsOf(args);
          if (typeof name !== "string" || name === "") {
            throw new Error("the call names no output channel to create");
          }
          const id = `output-${++sequence}`;
          port.createChannel({
            id,
            name,
            file: uriOf(file),
            languageId: typeof languageId === "string" ? languageId : null,
            extensionId: typeof extensionId === "string" ? extensionId : null,
          });
          return id;
        },
        $update: (_method, args) => {
          const [channelId, kind, till] = argsOf(args);
          port.updateChannel(
            channelIdOf(channelId),
            updateKindOf(kind),
            typeof till === "number" ? till : null,
          );
        },
        $reveal: (_method, args) => {
          const [channelId, preserveFocus] = argsOf(args);
          port.revealChannel(channelIdOf(channelId), preserveFocus === true);
        },
        $close: (_method, args) => {
          const [channelId] = argsOf(args);
          port.closeChannel(channelIdOf(channelId));
        },
        $dispose: (_method, args) => {
          const [channelId] = argsOf(args);
          port.disposeChannel(channelIdOf(channelId));
        },
      },
    },
  };
}
