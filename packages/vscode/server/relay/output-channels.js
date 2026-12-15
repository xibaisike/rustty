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

/** The exthost addresses a channel's log file by URI; its path identifies it. */
function loggerKey(file) {
  if (typeof file === "string") return file;
  const path = decodePath(file);
  return typeof path === "string" && path !== "" ? path : null;
}

export function createOutputChannels({ notify = () => {} } = {}) {
  /** Log file → the channel it feeds, or the lines logged before it existed. */
  const loggers = new Map();
  /** Channel id → the channel the editor mirrors. */
  const channels = new Map();
  let sequence = 0;

  function createChannel({ id, name, languageId, extensionId, log }) {
    const channel = {
      id,
      name: typeof name === "string" && name !== "" ? name : id,
      languageId: typeof languageId === "string" ? languageId : null,
      extensionId: typeof extensionId === "string" ? extensionId : null,
      log: log === true,
      // The retained tail, and where it starts in the byte stream the exthost
      // counts — so the `till` offsets of `clear()`/`replace()` stay meaningful
      // after the cap dropped older content.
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

  function snapshot(channel) {
    notify(OUTPUT_SET_METHOD, {
      id: channel.id,
      content: channel.buffer.toString("utf8"),
    });
  }

  function append(channel, text) {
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
  function truncate(channel, till) {
    const discard = Math.min(
      Math.max(till - channel.startByte, 0),
      channel.buffer.length,
    );
    channel.buffer = channel.buffer.subarray(discard);
    channel.startByte += discard;
  }

  const handlers = {
    "MainThreadLogger.$createLogger": (file, options) => {
      const key = loggerKey(file);
      if (key === null || loggers.has(key)) return undefined;
      if (options && typeof options.id === "string") {
        loggers.set(key, {
          channel: createChannel({
            id: options.id,
            name: options.name,
            extensionId: options.extensionId,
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
      const logger = loggers.get(loggerKey(file));
      if (!logger) return undefined;
      const text = (Array.isArray(messages) ? messages : [])
        .map((entry) => (typeof entry?.[1] === "string" ? entry[1] : ""))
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
      const logger = loggers.get(loggerKey(file));
      if (logger) {
        logger.channel = channel;
        for (const text of logger.pending.splice(0)) append(channel, text);
      }
      return id;
    },
    "MainThreadOutputService.$update": (id, mode, till) => {
      const channel = channels.get(id);
      if (!channel || (mode !== REPLACE && mode !== CLEAR)) return undefined;
      truncate(
        channel,
        typeof till === "number" ? till : Number.MAX_SAFE_INTEGER,
      );
      snapshot(channel);
      return undefined;
    },
    "MainThreadOutputService.$reveal": (id, preserveFocus) => {
      if (!channels.has(id)) return undefined;
      notify(OUTPUT_REVEAL_METHOD, {
        id,
        preserveFocus: preserveFocus === true,
      });
      return undefined;
    },
    "MainThreadOutputService.$close": (id) => {
      if (!channels.has(id)) return undefined;
      notify(OUTPUT_CLOSE_METHOD, { id });
      return undefined;
    },
    "MainThreadOutputService.$dispose": (id) => {
      if (!channels.delete(id)) return undefined;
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
      const channel = channels.get(id);
      if (!channel) return;
      truncate(channel, channel.startByte + channel.buffer.length);
      snapshot(channel);
    },
  };
}
