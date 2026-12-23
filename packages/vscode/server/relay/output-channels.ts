// `vscode.window.createOutputChannel` as the relay carries it.
//
// The exthost owns a channel's log file; every write travels as
// `MainThreadLogger.$log(file, [[level, message]])`, whatever the channel's
// visibility, and the channel's id comes from
// `MainThreadOutputService.$register(name, file, languageId, extensionId)`.
// A `{ log: true }` channel never registers: its id travels with
// `$createLogger`'s options instead.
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
}

/** The exthost addresses a channel's log file by URI; its path identifies it. */
function loggerKey(file: unknown): string | null {
  if (typeof file === "string") return file;
  const path = decodePath(file);
  return typeof path === "string" && path !== "" ? path : null;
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
      const text = (Array.isArray(messages) ? messages : [])
        .map((entry) => {
          const record = entry as unknown[] | null | undefined;
          return typeof record?.[1] === "string" ? (record[1] as string) : "";
        })
        .join("");
      if (text === "") return undefined;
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
  };
}
