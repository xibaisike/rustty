// `vscode.window.createOutputChannel` as the relay carries it.
//
// The exthost owns a channel's log file; every write travels as
// `MainThreadLogger.$log(file, [[level, message]])`, whatever the channel's
// visibility, and the channel's id comes from
// `MainThreadOutputService.$register(name, file, languageId, extensionId)`.
// A `{ log: true }` channel never registers: its id travels with
// `$createLogger`'s options instead. The init data addresses the logs with
// the relay's own URI scheme, which keeps the exthost's file logger — the
// path a `file:` address takes, writing to disk and reporting nothing — out
// of every write.
//
// Extension `console.*` calls never touch a logger; they arrive as
// `MainThreadConsole.$logExtensionHostMessage` and feed a channel of the
// relay's own, registered when the first line comes.
//
// The relay keeps the tail of each channel and pushes it to the editor: an
// append per log, and a full snapshot whenever content is dropped — the
// retention cap trimming the tail, or the extension's own `clear()`/`replace()`
// truncating the stream at a byte offset it counts itself.
//
// Every handler here is synchronous: `$log` and `$update` arrive as separate
// requests, and `replace()` logs its value before asking for the truncation,
// so the order the handlers run in is the order the exthost sent them.

import type { MainThreadHandler, Notifier } from "@ttyx/vscode-protocol";
import { asObject } from "@ttyx/vscode-protocol";
import { decodePath } from "./uri.js";

export const OUTPUT_REGISTER_METHOD = "ttyx/outputChannel/register";
export const OUTPUT_APPEND_METHOD = "ttyx/outputChannel/append";
export const OUTPUT_SET_METHOD = "ttyx/outputChannel/set";
export const OUTPUT_REVEAL_METHOD = "ttyx/outputChannel/reveal";
export const OUTPUT_CLOSE_METHOD = "ttyx/outputChannel/close";
export const OUTPUT_DISPOSE_METHOD = "ttyx/outputChannel/dispose";
/** Editor → relay: the user cleared a channel in the output panel. */
export const OUTPUT_CLEAR_METHOD = "ttyx/outputChannel/clear";

/** Bytes of a channel's tail the relay keeps; older content is dropped. */
const RETENTION_BYTES = 512 * 1024;

/** `OutputChannelUpdateMode`: only the truncating modes change the content. */
const REPLACE = 2;
const CLEAR = 3;

export interface OutputChannel {
  id: string;
  name: string;
  languageId: string | null;
  extensionId: string | null;
  log: boolean;
  // The retained tail, and where it starts in the byte stream the exthost
  // counts — so the `till` offsets of `clear()`/`replace()` stay meaningful
  // after the cap dropped older content.
  buffer: Buffer;
  startByte: number;
}

interface Logger {
  channel: OutputChannel | null;
  pending: string[];
}

export interface OutputChannels {
  handlers: Record<string, MainThreadHandler>;
  channels: Map<string, OutputChannel>;
  clearChannel(id: unknown): void;
  /** The retained content of a channel, or null when none is registered. */
  contentOf(id: string): string | null;
}

/** The exthost addresses a channel's log file by URI; its path identifies it. */
function loggerKey(file: unknown): string | null {
  if (typeof file === "string") return file;
  const path = decodePath(file);
  return typeof path === "string" && path !== "" ? path : null;
}

export const HOST_CONSOLE_ID = "ttyx-extension-host-console";
const HOST_CONSOLE_NAME = "Extension Host Console";

/**
 * The text of one `console.*` call. The exthost sends its arguments as a
 * JSON array of strings and plain values, with an optional `__$stack` entry
 * appended; a string argument reads as itself and anything else as JSON.
 */
function consoleText(value: unknown): string {
  if (typeof value !== "string") return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return value;
  }
  if (!Array.isArray(parsed)) return typeof parsed === "string" ? parsed : value;
  return parsed
    .filter((argument) => !(asObject(argument) && "__$stack" in asObject(argument)!))
    .map((argument) =>
      typeof argument === "string" ? argument : (JSON.stringify(argument) ?? String(argument)),
    )
    .join(" ");
}

export function createOutputChannels({
  notify = () => {},
}: {
  notify?: Notifier;
} = {}): OutputChannels {
  /** Log file → the channel it feeds, or the lines logged before it existed. */
  const loggers = new Map<string, Logger>();
  /** Channel id → the channel the editor mirrors. */
  const channels = new Map<string, OutputChannel>();
  let sequence = 0;

  function createChannel({
    id,
    name,
    languageId,
    extensionId,
    log,
  }: {
    id: string;
    name?: unknown;
    languageId?: unknown;
    extensionId?: unknown;
    log?: unknown;
  }): OutputChannel {
    const channel: OutputChannel = {
      id,
      name: typeof name === "string" && name !== "" ? name : id,
      languageId: typeof languageId === "string" ? languageId : null,
      extensionId: typeof extensionId === "string" ? extensionId : null,
      log: log === true,
      buffer: Buffer.alloc(0),
      startByte: 0,
    };
    channels.set(id, channel);
    notify(OUTPUT_REGISTER_METHOD, {
      id: channel.id,
      name: channel.name,
      languageId: channel.languageId,
      extensionId: channel.extensionId,
      log: channel.log,
    });
    return channel;
  }

  function snapshot(channel: OutputChannel): void {
    notify(OUTPUT_SET_METHOD, {
      id: channel.id,
      content: channel.buffer.toString("utf8"),
    });
  }

  function append(channel: OutputChannel, text: string): void {
    channel.buffer = Buffer.concat([channel.buffer, Buffer.from(text, "utf8")]);
    if (channel.buffer.length > RETENTION_BYTES) {
      const drop = channel.buffer.length - RETENTION_BYTES;
      channel.buffer = channel.buffer.subarray(drop);
      channel.startByte += drop;
      snapshot(channel);
      return;
    }
    notify(OUTPUT_APPEND_METHOD, { id: channel.id, text });
  }

  /** Drops everything the stream holds before byte `till`. */
  function truncate(channel: OutputChannel, till: number): void {
    const discard = Math.min(
      Math.max(till - channel.startByte, 0),
      channel.buffer.length,
    );
    channel.buffer = channel.buffer.subarray(discard);
    channel.startByte += discard;
  }

  const handlers: Record<string, MainThreadHandler> = {
    // Every severity: ttyx has no renderer console for the rest to go to.
    "MainThreadConsole.$logExtensionHostMessage": (entry) => {
      const record = asObject(entry);
      if (record?.type !== "__$console") return undefined;
      const text = consoleText(record.arguments);
      if (text === "") return undefined;
      let channel = channels.get(HOST_CONSOLE_ID);
      if (!channel) {
        channel = createChannel({ id: HOST_CONSOLE_ID, name: HOST_CONSOLE_NAME });
      }
      append(channel, `[Extension Host] ${text}\n`);
      return undefined;
    },
    "MainThreadLogger.$createLogger": (file, options) => {
      const key = loggerKey(file);
      if (key === null || loggers.has(key)) return undefined;
      const record = asObject(options);
      if (record && typeof record.id === "string") {
        loggers.set(key, {
          channel: createChannel({
            id: record.id,
            name: record.name,
            extensionId: record.extensionId,
            log: true,
          }),
          pending: [],
        });
        return undefined;
      }
      loggers.set(key, { channel: null, pending: [] });
      return undefined;
    },
    "MainThreadLogger.$log": (file, messages) => {
      const logger = loggers.get(loggerKey(file) as string);
      if (!logger) return undefined;
      const lines = (Array.isArray(messages) ? messages : [])
        .map((entry) => {
          const record = entry as unknown[] | null | undefined;
          return typeof record?.[1] === "string" ? (record[1] as string) : "";
        })
        .filter((message) => message !== "");
      if (lines.length === 0) return undefined;
      // A file logger ends every message with a line break, and a log-kind
      // channel relies on it: its `appendLine` adds none. A regular channel's
      // `appendLine` carries its own break, and `append` must not gain one.
      const text = logger.channel?.log
        ? lines.map((line) => (line.endsWith("\n") ? line : `${line}\n`)).join("")
        : lines.join("");
      if (logger.channel) append(logger.channel, text);
      else logger.pending.push(text);
      return undefined;
    },
    "MainThreadLogger.$flush": () => undefined,
    "MainThreadLogger.$setVisibility": () => undefined,
    "MainThreadOutputService.$register": (
      name,
      file,
      languageId,
      extensionId,
    ) => {
      const id = `ttyx-relay-output-${++sequence}`;
      const channel = createChannel({
        id,
        name,
        languageId,
        extensionId,
        log: false,
      });
      const logger = loggers.get(loggerKey(file) as string);
      if (logger) {
        logger.channel = channel;
        for (const text of logger.pending.splice(0)) append(channel, text);
      }
      return id;
    },
    "MainThreadOutputService.$update": (id, mode, till) => {
      const channel = channels.get(id as string);
      if (!channel || (mode !== REPLACE && mode !== CLEAR)) return undefined;
      truncate(
        channel,
        typeof till === "number" ? till : Number.MAX_SAFE_INTEGER,
      );
      snapshot(channel);
      return undefined;
    },
    "MainThreadOutputService.$reveal": (id, preserveFocus) => {
      if (!channels.has(id as string)) return undefined;
      notify(OUTPUT_REVEAL_METHOD, {
        id,
        preserveFocus: preserveFocus === true,
      });
      return undefined;
    },
    "MainThreadOutputService.$close": (id) => {
      if (!channels.has(id as string)) return undefined;
      notify(OUTPUT_CLOSE_METHOD, { id });
      return undefined;
    },
    "MainThreadOutputService.$dispose": (id) => {
      if (!channels.delete(id as string)) return undefined;
      for (const [key, logger] of loggers) {
        if (logger.channel?.id === id) loggers.delete(key);
      }
      notify(OUTPUT_DISPOSE_METHOD, { id });
      return undefined;
    },
  };

  return {
    handlers,
    channels,

    /** The user cleared a channel in the editor: the relay drops its tail too. */
    clearChannel(id) {
      const channel = channels.get(id as string);
      if (!channel) return;
      truncate(channel, channel.startByte + channel.buffer.length);
      snapshot(channel);
    },

    contentOf(id) {
      return channels.get(id)?.buffer.toString("utf8") ?? null;
    },
  };
}
