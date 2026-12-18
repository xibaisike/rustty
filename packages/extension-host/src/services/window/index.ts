import { asObject } from "@ttyx/vscode-protocol";
import { argsOf, listOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type {
  InputRequest,
  MessageItem,
  MessageRequest,
  MessageSeverity,
  QuickPickItem,
  QuickPickRequest,
  QuickPickSession,
  WindowPort,
} from "./port.js";

export interface WindowServicesOptions {
  /** The user's answers, as ttyx collects them. */
  readonly port: WindowPort;
}

export interface WindowServices {
  /** The handlers to implement the window's main-thread services with. */
  readonly handlers: {
    readonly MainThreadMessageService: Record<string, ServiceHandler>;
    readonly MainThreadQuickOpen: Record<string, ServiceHandler>;
    readonly MainThreadWindow: Record<string, ServiceHandler>;
  };
}

/** The protocol's `MessageSeverity` values. */
const SEVERITIES: Readonly<Record<number, MessageSeverity>> = {
  1: "info",
  2: "warning",
  3: "error",
};

const textOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

function messageItemOf(value: unknown): MessageItem[] {
  const record = asObject(value);
  if (!record || typeof record.handle !== "number") return [];
  return [
    {
      handle: record.handle,
      title: textOrNull(record.title) ?? "",
      isCloseAffordance: record.isCloseAffordance === true,
    },
  ];
}

function messageRequestOf(
  severity: unknown,
  message: unknown,
  options: unknown,
  commands: unknown,
): MessageRequest {
  const named = typeof severity === "number" ? SEVERITIES[severity] : undefined;
  if (!named) {
    throw new Error(`the call names an unknown message severity ${severity}`);
  }
  if (typeof message !== "string") {
    throw new Error("the call carries no message to show");
  }
  const record = asObject(options);
  return {
    severity: named,
    message,
    detail: textOrNull(record?.detail),
    modal: record?.modal === true,
    source: textOrNull(asObject(record?.source)?.label),
    items: listOf(commands).flatMap(messageItemOf),
  };
}

function quickPickRequestOf(value: unknown): QuickPickRequest {
  const record = asObject(value);
  return {
    title: textOrNull(record?.title),
    placeHolder: textOrNull(record?.placeHolder),
    prompt: textOrNull(record?.prompt),
    matchOnDescription: record?.matchOnDescription === true,
    matchOnDetail: record?.matchOnDetail === true,
    ignoreFocusLost: record?.ignoreFocusLost === true,
    canPickMany: record?.canPickMany === true,
  };
}

function quickPickItemOf(value: unknown): QuickPickItem[] {
  const record = asObject(value);
  if (!record) return [];
  const separator = record.type === "separator";
  const handle = typeof record.handle === "number" ? record.handle : null;
  if (!separator && handle === null) return [];
  return [
    {
      handle,
      label: textOrNull(record.label) ?? "",
      description: textOrNull(record.description),
      detail: textOrNull(record.detail),
      picked: record.picked === true,
      alwaysShow: record.alwaysShow === true,
      separator,
    },
  ];
}

function inputRequestOf(value: unknown): InputRequest {
  const record = asObject(value);
  const selection = listOf(record?.valueSelection);
  return {
    title: textOrNull(record?.title),
    value: textOrNull(record?.value) ?? "",
    valueSelection:
      typeof selection[0] === "number" && typeof selection[1] === "number"
        ? [selection[0], selection[1]]
        : null,
    prompt: textOrNull(record?.prompt),
    placeHolder: textOrNull(record?.placeHolder),
    password: record?.password === true,
    ignoreFocusLost: record?.ignoreFocusOut === true,
  };
}

/**
 * What the extension host sent as a failure. A failure travels as JSON, and an
 * `Error` serializes to nothing the host can read, so the message is the one
 * the value names when it names any.
 */
function failureOf(value: unknown): string {
  if (typeof value === "string") return value;
  const message = asObject(value)?.message;
  return typeof message === "string"
    ? message
    : "the extension could not provide the items to pick from";
}

const handlesOf = (items: readonly QuickPickItem[]): number[] =>
  items.flatMap((item) => (item.handle === null ? [] : [item.handle]));

/**
 * `MainThreadMessageService` and `MainThreadQuickOpen`: what an extension
 * shows the user, and what the user answers. A quick pick is a session — the
 * extension host shows it first and sends the items afterwards — so the calls
 * that follow name the instance `$show` opened.
 *
 * The session widgets (`$createOrUpdate`, `$dispose`) and input validation
 * (`$validateInput`) are left unimplemented, so the unsupported policy
 * answers them by name.
 *
 * `MainThreadWindow` answers the one call the extension host makes on its own
 * in its constructor: the window's initial state.
 */
export function createWindowServices({
  port,
}: WindowServicesOptions): WindowServices {
  const sessions = new Map<number, QuickPickSession>();

  const instanceOf = (value: unknown): number => {
    if (typeof value !== "number") {
      throw new Error("the call names no quick pick to act on");
    }
    return value;
  };

  return {
    handlers: {
      MainThreadMessageService: {
        $showMessage: async (_method, args, cancellation) => {
          const [severity, message, options, commands] = argsOf(args);
          const chosen = await port.showMessage(
            messageRequestOf(severity, message, options, commands),
            cancellation,
          );
          return chosen?.handle;
        },
      },
      MainThreadQuickOpen: {
        $show: (_method, args, cancellation) => {
          const [instance, options] = argsOf(args);
          const id = instanceOf(instance);
          const request = quickPickRequestOf(options);
          const session = port.showQuickPick(request, cancellation);
          sessions.set(id, session);
          const forget = () => {
            sessions.delete(id);
          };
          return session.result.then(
            (picked) => {
              forget();
              if (!picked) return undefined;
              const handles = handlesOf(picked);
              return request.canPickMany ? handles : handles[0];
            },
            (error: unknown) => {
              forget();
              throw error;
            },
          );
        },
        $setItems: (_method, args) => {
          const [instance, items] = argsOf(args);
          // The extension host may still send items once the user has
          // answered, which is a pick the host no longer holds.
          sessions
            .get(instanceOf(instance))
            ?.setItems(listOf(items).flatMap(quickPickItemOf));
        },
        $setError: (_method, args) => {
          const [instance, failure] = argsOf(args);
          sessions.get(instanceOf(instance))?.setError(failureOf(failure));
        },
        $input: async (_method, args, cancellation) => {
          const [options] = argsOf(args);
          return port.showInput(inputRequestOf(options), cancellation);
        },
      },
      MainThreadWindow: {
        // `ExtHostWindow` awaits this in its constructor and destructures the
        // answer, with no catch: a rejection — or an empty reply, which
        // destructures to nothing — leaves an unhandled rejection behind.
        // ttyx's window is always focused and active as far as an extension
        // host can tell, which is what the runtime's own initial state says.
        $getInitialState: () => ({ isFocused: true, isActive: true }),
      },
    },
  };
}
