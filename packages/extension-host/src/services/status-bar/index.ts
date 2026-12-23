import { asObject } from "@ttyx/vscode-protocol";
import { argsOf, listOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type {
  StatusBarColor,
  StatusBarCommand,
  StatusBarEntry,
  StatusBarPort,
  StatusBarTooltip,
} from "./port.js";

export interface StatusBarServicesOptions {
  /** The status bar an extension's entries appear in. */
  readonly port: StatusBarPort;
}

export interface StatusBarServices {
  /** The handlers to implement the status bar's main-thread service with. */
  readonly handlers: {
    readonly MainThreadStatusBar: Record<string, ServiceHandler>;
  };
}

function colorOf(value: unknown): StatusBarColor | null {
  if (typeof value === "string") return { kind: "css", value };
  const record = asObject(value);
  return typeof record?.id === "string"
    ? { kind: "theme", id: record.id }
    : null;
}

function commandOf(value: unknown): StatusBarCommand | null {
  const record = asObject(value);
  if (!record || typeof record.id !== "string") return null;
  return { id: record.id, arguments: listOf(record.arguments) };
}

function tooltipOf(value: unknown): StatusBarTooltip | null {
  if (typeof value === "string") {
    return { markdown: value, trusted: false, trustedCommands: null };
  }
  const record = asObject(value);
  if (typeof record?.value !== "string") return null;
  const isTrusted = record.isTrusted;
  const enabled =
    isTrusted && typeof isTrusted === "object"
      ? asObject(isTrusted)?.enabledCommands
      : undefined;
  return {
    markdown: record.value,
    trusted: isTrusted === true,
    trustedCommands: Array.isArray(enabled)
      ? enabled.filter((id): id is string => typeof id === "string")
      : null,
  };
}

function entryIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no status bar entry");
  }
  return value;
}

/** The entry a `$setEntry` call describes, in the order the call names it. */
function entryOf(args: readonly unknown[]): StatusBarEntry {
  const [
    entryId,
    ,
    extensionId,
    name,
    text,
    tooltip,
    ,
    command,
    color,
    backgroundColor,
    alignLeft,
    priority,
    accessibility,
  ] = args;
  const information = asObject(accessibility);
  return {
    entryId: entryIdOf(entryId),
    extensionId: typeof extensionId === "string" ? extensionId : null,
    name: typeof name === "string" ? name : "",
    text: typeof text === "string" ? text : "",
    tooltip: tooltipOf(tooltip),
    command: commandOf(command),
    color: colorOf(color),
    backgroundColor: colorOf(backgroundColor),
    alignLeft: alignLeft === true,
    priority: typeof priority === "number" ? priority : null,
    accessibilityLabel:
      typeof information?.label === "string" ? information.label : null,
  };
}

/**
 * `MainThreadStatusBar`: an entry an extension creates, updates and disposes.
 * Every update is a whole entry, so the port replaces what it holds rather
 * than merging changes.
 *
 * A tooltip the extension provides on demand (`$provideTooltip`) is not
 * served; the entry carries the tooltip the call itself names.
 */
export function createStatusBarServices({
  port,
}: StatusBarServicesOptions): StatusBarServices {
  return {
    handlers: {
      MainThreadStatusBar: {
        $setEntry: (_method, args) => {
          port.setEntry(entryOf(argsOf(args)));
        },
        $disposeEntry: (_method, args) => {
          const [entryId] = argsOf(args);
          port.disposeEntry(entryIdOf(entryId));
        },
      },
    },
  };
}
