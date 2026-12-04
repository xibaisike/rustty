import { ClipboardAddon } from "@xterm/addon-clipboard";
import { FitAddon } from "@xterm/addon-fit";
import { ImageAddon } from "@xterm/addon-image";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import type { IDisposable, ITerminalOptions, ITheme } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";
import _debounce from "lodash/debounce";
import { runWhenLayoutSettled } from "../../../dock/layoutAnimation";
import { onZoneResizeSettled } from "../../../dock/zone/zoneResizeSettle";
import { matchesAction } from "../../../hotkeys/matcher";
import {
  GENERAL_OWNED_KEYS,
  isGeneralOwnedKey,
} from "../../../settings/general/store";
import { getTerminalTheme } from "../../../theme";
import { CommandHistoryAddon } from "./addons/commandHistory";
import { JumpIndicatorAddon } from "./addons/jumpIndicator";
import { LazyScrollbackAddon } from "./addons/lazyScrollback";
import type { NavigatorCallback } from "./addons/osc777";
import { Osc777Addon } from "./addons/osc777";
import { OverlayAddon } from "./addons/overlay";
import { ShellIntegrationAddon } from "./addons/shellIntegration";
import type { StatusBarCallback } from "./addons/statusBar";
import { StatusBarAddon } from "./addons/statusBar";
import { ZmodemAddon } from "./addons/zmodem";
import {
  base64ToText,
  decodeClipboardRequest,
  encodeClipboardQueryResponse,
} from "./protocol/clipboard";
import {
  decodeColorQuery,
  encodeColorQueryResponse,
  parseHexColor,
  type RgbColor,
} from "./protocol/colorQuery";
import {
  decodeHistoryPage,
  decodeScreenDiff,
  decodeScreenSnapshot,
} from "./protocol/history";
import { decodeSessionMetadata } from "./protocol/sessionMetadata";
import type {
  ClipboardRequest,
  ColorQuery,
  HistoryError,
  HistoryMetadata,
  HistoryRequest,
  ScreenDiff,
  ScreenSnapshot,
  SessionMetadata,
} from "./protocol/types";

import "@xterm/xterm/css/xterm.css";
import { Log } from "../../../contants/logger";
import { binaryToEscapedString } from "../../../utils/ansiString";
import { RenderQueue } from "../renderQueue";
import { LocalEchoAddon } from "./addons/localEcho";
import { ScreenFrameAddon } from "./addons/screenFrame";
import {
  decodeSearchError,
  decodeSearchResults,
  encodeSearchRequest,
} from "./protocol/search";
import type { SearchRequest, SearchResults } from "./protocol/types";
import type { FindBarState, FindOptions } from "./searchController";
import { SearchController } from "./searchController";

interface TtydTerminal extends Terminal {
  fit(): void;
  printScrollbakBuffer(): void;
}

declare global {
  interface Window {
    term: TtydTerminal;
    commandHistory: CommandHistoryAddon;
  }
}

/** ITheme keys in palette order 0-15, for answering `OSC 4 ; index ; ?`. */
const TERMINAL_PALETTE_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const satisfies readonly (keyof ITheme)[];

// 匹配 localhost/127.0.0.1 加端口的链接
const LOCALHOST_LINK_RE =
  /^(https?:\/\/)?(localhost|127\.0\.0\.1):(\d+)(\/.*)?$/i;
// 匹配阿里云 DSW 网关域名
const DSW_GATEWAY_RE =
  /^https:\/\/(\d+)-proxy-(\d+)\.dsw-gateway-(.+)\.aliyun\.com$/;

enum Command {
  // server side
  OUTPUT = "0",
  SET_WINDOW_TITLE = "1",
  SET_PREFERENCES = "2",
  SET_TERMINAL_SIZE = "3",
  SET_REPLAY_META = "4",
  HISTORY_META = "5",
  HISTORY_PAGE = "6",
  HISTORY_ERROR = "7",
  HISTORY_RESET = "8",
  SCREEN_DIFF = "9",
  SCREEN_SNAPSHOT = ":",
  SESSION_META = ";",
  CLIPBOARD = "c",
  COLOR_QUERY = "q",
  SEARCH_RESULTS = "r",
  SEARCH_ERROR = "e",

  // client side
  INPUT = "0",
  RESIZE_TERMINAL = "1",
  PAUSE = "2",
  RESUME = "3",
  HISTORY = "4",
  SNAPSHOT = "5",
  /** Idle heartbeat (terminal-keepalive): 1-byte keep-warm frame, no reply. */
  PING = "6",
  /** Find-in-history request (terminal-history-search): JSON payload. */
  SEARCH = "7",
}
export type Preferences = ITerminalOptions & ClientOptions;

export type RendererType = "dom" | "webgl";

export interface ClientOptions {
  rendererType: RendererType;
  disableLeaveAlert: boolean;
  disableResizeOverlay: boolean;
  enableZmodem: boolean;
  enableTrzsz: boolean;
  enableSixel: boolean;
  titleFixed?: string;
  isWindows: boolean;
  trzszDragInitTimeout: number;
  unicodeVersion: string;
  closeOnDisconnect: boolean;
  /** Speculative local echo for cell-diff clients (default: enabled). */
  localEcho?: boolean;
  /** Rollback timeout for unconfirmed predictions (default: 200 ms). */
  localEchoTimeoutMs?: number;
  /**
   * Idle heartbeat interval in seconds, server-delivered (terminal-keepalive).
   * Absent or 0 disables heartbeats entirely.
   */
  pingInterval?: number;
}

export interface FlowControl {
  limit: number;
  highWater: number;
  lowWater: number;
}

export interface XtermOptions {
  wsUrl: string;
  tokenUrl: string;
  flowControl: FlowControl;
  clientOptions: ClientOptions;
  termOptions: ITerminalOptions;
}

function toDisposable(f: () => void): IDisposable {
  return { dispose: f };
}

function addEventListener(
  target: EventTarget,
  type: string,
  listener: EventListener,
): IDisposable {
  target.addEventListener(type, listener);
  return toDisposable(() => target.removeEventListener(type, listener));
}

export class Xterm {
  private disposables: IDisposable[] = [];
  /**
   * Socket- and connection-scoped listeners. These are re-registered on
   * every (re)connect, so they must be torn down when the socket closes —
   * unlike the addons above, which live for the whole component lifecycle.
   */
  private connectionDisposables: IDisposable[] = [];
  private textEncoder = new TextEncoder();
  private textDecoder = new TextDecoder();
  private written = 0;
  private replayMeta: {
    total: number;
    chunk: number;
    received: number;
  } | null = null;
  private pending = 0;

  private terminal!: Terminal;
  private fitAddon = new FitAddon();
  private overlayAddon = new OverlayAddon();
  private clipboardAddon = new ClipboardAddon();
  private webLinksAddon!: WebLinksAddon;
  private webglAddon?: WebglAddon;
  private shellIntegrationAddon = new ShellIntegrationAddon();
  private statusBarAddon = new StatusBarAddon();
  private commandHistoryAddon = new CommandHistoryAddon();
  private jumpIndicatorAddon = new JumpIndicatorAddon(this.commandHistoryAddon);
  private osc777Addon = new Osc777Addon();

  // Single serialization point for screen-frame and lazy-history mutations.
  private renderQueue = new RenderQueue();
  /**
   * This client negotiates the backend-authoritative cell-diff renderer, so it
   * never consumes raw PTY display bytes or mutates the buffer through the
   * shell-integration OSC erasure path (restricted to the legacy raw-output
   * client below).
   */
  private cellDiff = true;
  private lazyScrollbackAddon = new LazyScrollbackAddon(
    (request) => this.sendHistoryRequest(request),
    this.renderQueue,
    true,
  );
  private screenFrameAddon = new ScreenFrameAddon({
    queue: this.renderQueue,
    requestSnapshot: () => this.sendSnapshotRequest(),
    onTitle: (title) => this.applyFrameTitle(title),
  });
  private localEchoEnabled = true;
  private localEchoAddon = new LocalEchoAddon({
    queue: this.renderQueue,
    screenFrame: this.screenFrameAddon,
  });

  /** Find-in-history (Ctrl+F) state machine; the surface renders state snapshots. */
  private searchController = new SearchController((request) =>
    this.sendSearchRequest(request),
  );

  private zmodemAddon?: ZmodemAddon;
  private unicode11Loaded = false;
  private sixelLoaded = false;

  private socket?: WebSocket;
  private token = "";
  private opened = false;
  private title?: string;
  private titleFixed?: string;
  private resizeOverlay = true;
  private reconnect = true;
  private doReconnect = true;
  private closeOnDisconnect = false;
  private resizeDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private fitDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Idle heartbeat interval in ms; 0 = feature off (pref absent or zero). */
  private heartbeatMs = 0;
  /** Stamp of the last real traffic in either direction. */
  private lastActivityAt = 0;
  /** Connection-scoped disposer for the running heartbeat timer. */
  private heartbeatConnection?: IDisposable;
  private static readonly RESIZE_DEBOUNCE_MS = 100;
  private termParent?: HTMLElement;

  /** xterm 6.x scrollable takes its gutter from the scrollbar option. */
  private applyScrollbarWidthOption(): void {
    const { terminal } = this;
    if (!terminal) return;
    const existing = terminal.options.scrollbar;
    if (existing?.width !== undefined) return;
    // Keep the app's 8px bar (vs-base default is thicker).
    terminal.options.scrollbar = { ...existing, width: 8 };
  }

  private initUnicodeVersion = (version: string | number): void => {
    if (this.unicode11Loaded) return;

    const { terminal } = this;
    switch (version) {
      case 6:
      case "6":
        console.log("[ttyd] setting Unicode version: 6");
        break;
      case 11:
      case "11":
      default:
        console.log("[ttyd] setting Unicode version: 11");
        terminal.loadAddon(this.register(new Unicode11Addon()));
        terminal.unicode.activeVersion = "11";
        this.unicode11Loaded = true;
        break;
    }
  };

  private fitTerminal = (): void => {
    // The fit addon subtracts the scrollbar gutter from the scrollbar option
    // on xterm 6.x, so no re-measurement is needed here.
    this.fitAddon.fit();
  };

  private runFit = (): void => {
    const p = this.termParent;
    if (p && (p.offsetWidth < 20 || p.offsetHeight < 20)) return;
    // The settle path through `fitTerminal`, like the first fit.
    this.fitTerminal();
  };

  /**
   * Fit once at the settle without waiting to observe a size change: the release
   * of a zone resize drag that ended on its last follow step leaves this host
   * exactly where the suppressed drag already left it (`zoneResizeSettle`). The
   * drag's own pending request is dropped here, so one release lands one refit;
   * a request already waiting at the settle is the same task and runs once.
   */
  private requestSettleFit = (): void => {
    if (this.fitDebounceTimer !== undefined) {
      clearTimeout(this.fitDebounceTimer);
      this.fitDebounceTimer = undefined;
    }
    runWhenLayoutSettled(this.runFit);
  };

  // Refits observe the terminal's own host (design D5): a size change that
  // lands during a layout animation refits once when the animation settles,
  // a zone mid-resize-drag does not refit per follow step at all — the
  // release notices them instead, whether or not it changes the size again
  // (see `requestSettleFit`). This replaces the old window-resize
  // dispatch fan-out.
  private scheduleFit = (): void => {
    if (this.fitDebounceTimer !== undefined) {
      clearTimeout(this.fitDebounceTimer);
    }
    this.fitDebounceTimer = setTimeout(() => {
      this.fitDebounceTimer = undefined;
      if (this.termParent?.closest(".ttyd-zone__body--resizing")) return;
      runWhenLayoutSettled(this.runFit);
    }, Xterm.RESIZE_DEBOUNCE_MS);
  };

  private writeFunc = (data: ArrayBuffer) =>
    this.writeData(new Uint8Array(data));

  constructor(
    private options: XtermOptions,
    private sendCb: () => void,
  ) {
    this.webLinksAddon = new WebLinksAddon(this.handleLinkClick);
  }

  /**
   * 处理终端中的链接点击
   * 如果链接匹配 localhost/127.0.0.1:{port} 且当前域名匹配 DSW 网关,则跳转到对应的代理域名
   */
  private handleLinkClick = (event: MouseEvent, uri: string) => {
    const match = uri.match(LOCALHOST_LINK_RE);
    if (!match) {
      // 不匹配,使用默认行为(打开新窗口)
      window.open(uri, "_blank");
      return;
    }

    const port = match[3];
    const currentOrigin = window.location.origin;
    const originMatch = currentOrigin.match(DSW_GATEWAY_RE);

    if (!originMatch) {
      // 当前域名不匹配 DSW 网关,使用默认行为
      window.open(uri, "_blank");
      return;
    }

    // 构造新的跳转 URL: https://{session}-proxy-{port}.dsw-gateway-{region}.aliyun.com
    const [, proxyId, , region] = originMatch;
    const newUrl = `https://${proxyId}-proxy-${port}.dsw-gateway-${region}.aliyun.com`;
    window.open(newUrl, "_blank");
  };

  dispose() {
    if (this.resizeDebounceTimer !== undefined) {
      clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = undefined;
    }
    if (this.fitDebounceTimer !== undefined) {
      clearTimeout(this.fitDebounceTimer);
      this.fitDebounceTimer = undefined;
    }
    // Tear down listeners first so the upcoming close event is ignored.
    this.disposeConnectionListeners();
    this.searchController.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;

    // Close the WebSocket if still open (e.g., on component unmount).
    const socket = this.socket;
    if (
      socket &&
      socket.readyState !== WebSocket.CLOSED &&
      socket.readyState !== WebSocket.CLOSING
    ) {
      this.doReconnect = false;
      socket.close(1000);
    }
  }

  private register = <T extends IDisposable>(d: T): T => {
    this.disposables.push(d);
    return d;
  };

  private registerConnection = <T extends IDisposable>(d: T): T => {
    this.connectionDisposables.push(d);
    return d;
  };

  private disposeConnectionListeners = (): void => {
    for (const d of this.connectionDisposables) {
      d.dispose();
    }
    this.connectionDisposables.length = 0;
  };

  public sendFile = (files: FileList) => {
    this.zmodemAddon?.sendFile(files);
  };

  public setStatusBarCallback(cb: StatusBarCallback): void {
    this.statusBarAddon.setCallback(cb);
  }

  /**
   * Server-pushed session context (';' frames). The sole source of session
   * cwd for the app — client-side OSC 7 cwd detection is retired.
   */
  public setSessionMetadataCallback(
    cb: (metadata: Readonly<SessionMetadata>) => void,
  ): void {
    this.sessionMetadataCb = cb;
  }

  private sessionMetadataCb?: (metadata: Readonly<SessionMetadata>) => void;

  public setNavigatorCallback(cb: NavigatorCallback): void {
    this.osc777Addon.setCallback(cb);
  }

  /** Find-bar state snapshots for the surface to render. */
  public setFindStateListener(cb: (state: FindBarState) => void): void {
    this.searchController.setListener(cb);
  }

  public findOpen(): void {
    this.searchController.open();
  }

  public findClose(): void {
    this.searchController.close();
  }

  public findSetQuery(query: string, options: FindOptions): void {
    this.searchController.setQuery(query, options);
  }

  public findNext(): void {
    this.searchController.next();
  }

  public findPrev(): void {
    this.searchController.prev();
  }

  public setTheme(theme: ITheme): void {
    if (this.terminal) {
      this.terminal.options.theme = theme;
    }
  }

  /**
   * Live-apply General preferences (add-general-settings-section). Diffs the
   * owned keys between the previous and next termOptions props so a change to
   * one setting never re-applies the others — a URL-query override on a key
   * the user did not touch survives until the user actually changes it.
   */
  public updateTerminalPreferences(
    prev: ITerminalOptions,
    next: ITerminalOptions,
  ): void {
    this.options.termOptions = next;
    if (!this.terminal) return;
    const opts = this.terminal.options as unknown as Record<string, unknown>;
    const prevRec = prev as unknown as Record<string, unknown>;
    const nextRec = next as unknown as Record<string, unknown>;
    let metricsChanged = false;
    for (const key of GENERAL_OWNED_KEYS) {
      if (prevRec[key] === nextRec[key]) continue;
      opts[key] = nextRec[key];
      if (
        key === "fontFamily" ||
        key === "fontWeight" ||
        key === "fontSize" ||
        key === "lineHeight"
      ) {
        metricsChanged = true;
      }
    }
    if (metricsChanged) this.fitTerminal();
  }

  public scrollToNavigatorEntry(id: number): boolean {
    return this.osc777Addon.scrollTo(id);
  }

  public refreshToken = async () => {
    try {
      const resp = await fetch(this.options.tokenUrl);
      if (resp.ok) {
        const json = await resp.json();
        this.token = json.token;
      }
    } catch (e) {
      console.error(`[ttyd] fetch ${this.options.tokenUrl}: `, e);
    }
  };

  private onWindowUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    if (this.socket?.readyState === WebSocket.OPEN) {
      const message = "Close terminal? this will also terminate the command.";
      event.returnValue = message;
      return message;
    }
    return undefined;
  };

  public open = (parent: HTMLElement) => {
    this.terminal = new Terminal(this.options.termOptions);
    const { terminal, fitAddon, overlayAddon, clipboardAddon, webLinksAddon } =
      this;
    this.applyScrollbarWidthOption();
    window.term = terminal as TtydTerminal;
    window.term.fit = () => {
      this.fitTerminal();
    };
    window.term.printScrollbakBuffer = () => {
      return this.printScrollbakBuffer();
    };

    terminal.loadAddon(fitAddon);
    terminal.loadAddon(overlayAddon);
    terminal.loadAddon(clipboardAddon);
    terminal.loadAddon(webLinksAddon);
    // terminal.loadAddon(this.register(this.osc777Addon));
    terminal.loadAddon(this.register(this.statusBarAddon));
    // terminal.loadAddon(this.register(this.shellIntegrationAddon));
    // The shell-integration addon erases the local scrollback buffer directly,
    // which would conflict with the backend-authoritative screen frames of a
    // negotiated cell-diff client. It is only valid for a legacy raw-output
    // client, which this client is not.
    if (!this.cellDiff) {
      terminal.loadAddon(this.register(this.shellIntegrationAddon));
    }

    terminal.loadAddon(this.register(this.commandHistoryAddon));
    terminal.loadAddon(this.register(this.lazyScrollbackAddon));
    terminal.loadAddon(this.register(this.screenFrameAddon));
    // terminal.loadAddon(this.register(this.localEchoAddon));
    window.commandHistory = this.commandHistoryAddon;

    this.initUnicodeVersion(this.options.clientOptions.unicodeVersion);

    this.termParent = parent;
    terminal.open(parent);
    // Needs the live terminal for markers/decorations and the scrollback
    // addon for jump-to-match paging.
    this.searchController.attach(terminal, this.lazyScrollbackAddon);
    this.setRendererType(this.options.clientOptions.rendererType);
    // jumpIndicatorAddon must load after terminal.open so terminal.element exists
    terminal.loadAddon(this.register(this.jumpIndicatorAddon));
    this.fitTerminal();
    const resizeObserver = new ResizeObserver(() => this.scheduleFit());
    resizeObserver.observe(parent);
    // xterm 6.x removed the `.xterm-scroll-area` element (vs-base scrollable);
    // the host observer above plus the zone-settle listener below cover the
    // re-fit triggers, so no scroll-area observation is needed or possible.
    this.register({ dispose: () => resizeObserver.disconnect() });
    // The other half of the settle contract: a zone resize drag that ends on
    // the size its last follow step already applied gives these observers no
    // event to act on, so the frame's release announces itself.
    this.register({ dispose: onZoneResizeSettled(this.requestSettleFit) });
    requestAnimationFrame(() => this.fitTerminal());
  };

  /**
   * Dump scrollback as logical plain-text lines.
   * Wrapped buffer rows are merged into their parent line.
   */
  private printScrollbakBuffer = () => {
    const { terminal } = this;
    const buffer = terminal.buffer.active;
    const totalLines = buffer.length;
    const lines: string[] = [];

    for (let row = 0; row < totalLines; row++) {
      const line = buffer.getLine(row);
      if (!line) {
        lines.push("");
        continue;
      }
      if (line.isWrapped) {
        continue;
      }

      let text = line.translateToString(true);
      let nextRow = row + 1;
      while (nextRow < totalLines) {
        const next = buffer.getLine(nextRow);
        if (!next || !next.isWrapped) break;
        text += next.translateToString(true);
        nextRow++;
      }
      row = nextRow - 1;
      lines.push(text);
    }

    const mergedLines: string[] = [];
    const pureCjkRe = /^[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]+$/;
    let cjkRun = "";
    for (const line of lines) {
      if (pureCjkRe.test(line)) {
        cjkRun += line;
        continue;
      }
      if (cjkRun !== "") {
        mergedLines.push(cjkRun);
        cjkRun = "";
      }
      mergedLines.push(line);
    }
    if (cjkRun !== "") {
      mergedLines.push(cjkRun);
    }

    return mergedLines;
  };

  private scrollToBottom = _debounce(
    () => {
      const { buffer } = this.terminal;
      // Keep the active prompt in view even after the user scrolls up in
      // the scrollback; typing should re-anchor the viewport to the cursor.
      if (buffer.active.viewportY !== buffer.active.baseY) {
        this.terminal.scrollToBottom();
      }
    },
    300,
    { leading: true },
  );

  private initListeners = () => {
    const { terminal, overlayAddon, registerConnection, sendData } = this;
    registerConnection(
      terminal.onTitleChange((data) => {
        if (data && data !== "" && !this.titleFixed) {
          document.title = data + " | " + this.title;
        }
      }),
    );
    registerConnection(
      terminal.onData((data) => this.handleTerminalData(data)),
    );
    registerConnection(terminal.onScroll((viewportY) => {}));
    registerConnection(
      terminal.onBinary((data) =>
        sendData(Uint8Array.from(data, (v) => v.charCodeAt(0))),
      ),
    );
    registerConnection(
      terminal.onResize(({ cols, rows }) => {
        if (this.resizeDebounceTimer !== undefined) {
          clearTimeout(this.resizeDebounceTimer);
        }
        this.resizeDebounceTimer = setTimeout(() => {
          this.resizeDebounceTimer = undefined;
          const msg = JSON.stringify({ columns: cols, rows: rows });
          this.sendFrame(
            this.textEncoder.encode(Command.RESIZE_TERMINAL + msg),
          );
          if (this.resizeOverlay)
            overlayAddon.showOverlay(`${cols}x${rows}`, 300);
        }, Xterm.RESIZE_DEBOUNCE_MS);
      }),
    );
    registerConnection(
      terminal.onSelectionChange(() => {
        if (this.terminal.getSelection() === "") return;
        try {
          document.execCommand("copy");
        } catch (e) {
          return;
        }
        this.overlayAddon?.showOverlay("✂", 200);
      }),
    );
    registerConnection(
      addEventListener(window, "beforeunload", this.onWindowUnload),
    );
    terminal.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      // The shared catalog's find chord opens the bar. Matching the effective
      // binding (not a hardcoded Ctrl/Cmd+F) keeps a rebind working here, and
      // the chord is consumed so it never reaches the PTY.
      if (matchesAction("terminal.find", e)) {
        e.preventDefault();
        e.stopPropagation();
        this.searchController.open();
        return false;
      }
      // Find bar visible but the input lost focus: Escape still closes it.
      if (e.key === "Escape" && this.searchController.isOpen) {
        this.searchController.close();
        return false;
      }
      if (!e.ctrlKey || !e.shiftKey) return true;
      if (e.key === "Z") {
        this.commandHistoryAddon.jumpPrev();
        return false;
      }
      if (e.key === "X") {
        this.commandHistoryAddon.jumpNext();
        return false;
      }
      return true;
    });
  };

  public writeData = (data: string | Uint8Array) => {
    const { terminal, textEncoder } = this;
    const { limit, highWater, lowWater } = this.options.flowControl;

    this.written += data.length;
    if (this.written > limit) {
      terminal.write(data, () => {
        this.pending = Math.max(this.pending - 1, 0);
        if (this.pending < lowWater) {
          this.sendFrame(textEncoder.encode(Command.RESUME));
        }
      });
      this.pending++;
      this.written = 0;
      if (this.pending > highWater) {
        this.sendFrame(textEncoder.encode(Command.PAUSE));
      }
    } else {
      terminal.write(data);
    }
  };

  /**
   * Typed-input path: paint the speculative local echo (cell-diff clients
   * only) in the same input event, then send the input to the server.
   */
  private handleTerminalData = (data: string) => {
    if (data.length > 0) {
      this.scrollToBottom();
    }
    if (this.cellDiff && this.localEchoEnabled) {
      this.localEchoAddon.predict(data);
    }
    this.sendData(data);
  };

  public sendData = (data: string | Uint8Array) => {
    const { socket, textEncoder } = this;
    if (socket?.readyState !== WebSocket.OPEN) return;
    this.markActivity();

    if (typeof data === "string") {
      const payload = new Uint8Array(data.length * 3 + 1);
      payload[0] = Command.INPUT.charCodeAt(0);
      const stats = textEncoder.encodeInto(data, payload.subarray(1));
      socket.send(payload.subarray(0, (stats.written as number) + 1));
    } else {
      const payload = new Uint8Array(data.length + 1);
      payload[0] = Command.INPUT.charCodeAt(0);
      payload.set(data, 1);
      socket.send(payload);
    }
  };

  /**
   * Idle heartbeat (terminal-keepalive): keep-warm only. Stamps real traffic
   * so beats fire only while both directions are silent, and never replies to
   * a beat (the server no-ops MSG_PING by contract).
   */
  private markActivity = (): void => {
    this.lastActivityAt = Date.now();
  };

  /** Client->server send that also counts as activity. */
  private sendFrame = (payload: Uint8Array): void => {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.markActivity();
    this.socket.send(payload);
  };

  private beatIfIdle = (): void => {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.lastActivityAt < this.heartbeatMs) return;
    // Do not stamp: the beat itself must not postpone the next one.
    socket.send(Uint8Array.from([Command.PING.charCodeAt(0)]));
  };

  /**
   * Called from applyPreferences on every (re)connect's SET_PREFERENCES frame.
   * The timer disposable rides connectionDisposables, so closing the socket
   * stops beats and each new socket re-arms from fresh preferences.
   */
  private configureHeartbeat = (intervalMs: number): void => {
    this.heartbeatMs = intervalMs;
    this.heartbeatConnection?.dispose();
    this.heartbeatConnection = undefined;
    if (intervalMs > 0 && this.socket?.readyState === WebSocket.OPEN) {
      const timer = setInterval(this.beatIfIdle, intervalMs);
      this.heartbeatConnection = this.registerConnection(
        toDisposable(() => clearInterval(timer)),
      );
    }
  };

  private sendHistoryRequest(request: HistoryRequest): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const payload = JSON.stringify(request);
    this.sendFrame(this.textEncoder.encode(Command.HISTORY + payload));
  }

  private sendSnapshotRequest = (): void => {
    this.sendFrame(this.textEncoder.encode(Command.SNAPSHOT));
  };

  private sendSearchRequest(request: SearchRequest): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.sendFrame(encodeSearchRequest(request, Command.SEARCH));
  }

  private applyFrameTitle = (title: string | null): void => {
    if (this.titleFixed) return;
    if (title && title !== "") {
      document.title = title + " | " + this.title;
    }
  };

  /**
   * OSC 52 event relayed by the backend vt100 ('c' frame). Copies go to the
   * browser clipboard; read queries are answered like a local terminal: the
   * (base64) clipboard contents go back to the PTY over the input channel.
   */
  private handleClipboardRequest = (request: ClipboardRequest): void => {
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    if (request.data !== null) {
      const text = base64ToText(request.data);
      if (text === null) return;
      clipboard.writeText(text).catch(() => {
        console.warn("[ttyd] failed to write OSC 52 payload to clipboard");
      });
      return;
    }
    const respond = (text: string) =>
      this.sendData(encodeClipboardQueryResponse(request.selector, text));
    // Permission-denied / empty reads answer with an empty payload rather
    // than leaving the querying application hanging.
    clipboard.readText().then(respond, () => respond(""));
  };

  /**
   * Dynamic color query (OSC 10/11/4) relayed by the backend vt100 ('q'
   * frame). Applications such as pi theme themselves from the terminal's
   * reported colors, so answer with the active theme the way a local
   * xterm would: the reply goes back to the PTY over the input channel.
   */
  private handleColorQuery = (query: ColorQuery): void => {
    const color = this.colorForQuery(query);
    if (!color) return;
    this.sendData(encodeColorQueryResponse(query, color));
  };

  private colorForQuery = (query: ColorQuery): RgbColor | null => {
    const theme = this.terminal.options.theme ?? getTerminalTheme();
    const value =
      query.kind === "foreground"
        ? theme.foreground
        : query.kind === "background"
          ? theme.background
          : query.index !== undefined
            ? theme[TERMINAL_PALETTE_KEYS[query.index]]
            : undefined;
    return value ? parseHexColor(value) : null;
  };

  public connect = () => {
    this.socket = new WebSocket(this.options.wsUrl, ["tty"]);
    const { socket, registerConnection } = this;

    socket.binaryType = "arraybuffer";
    registerConnection(addEventListener(socket, "open", this.onSocketOpen));
    registerConnection(
      addEventListener(socket, "message", this.onSocketData as EventListener),
    );
    registerConnection(
      addEventListener(socket, "close", this.onSocketClose as EventListener),
    );
    registerConnection(
      addEventListener(socket, "error", () => (this.doReconnect = false)),
    );
  };

  private onSocketOpen = () => {
    console.log("[ttyd] websocket connection opened");

    const { textEncoder, terminal, overlayAddon } = this;
    const msg = JSON.stringify({
      AuthToken: this.token,
      columns: terminal.cols,
      rows: terminal.rows,
      lazy_history: true,
      cell_diff: true,
    });
    this.sendFrame(textEncoder.encode(msg));

    if (this.opened) {
      // Remember where the user was scrolled to; terminal.reset() wipes it,
      // and the metadata handshake below restores it for a same-generation
      // session instead of dumping them back at the bottom.
      this.lazyScrollbackAddon.captureViewportPosition();
      terminal.reset();
      // terminal.reset() recreates the buffer fresh, wiping the placeholder
      // scrollback rows the addons manage. Their bookkeeping survived the
      // disconnect, so a replayed same-generation HISTORY_META would take
      // the incremental path and never re-lay those rows — leaving ybase at
      // zero and scrollback broken. Restart both addons (mirrors the
      // HISTORY_RESET handler); the metadata/snapshot handshake that follows
      // rebuilds everything. The frame reset also drops stale local-echo
      // predictions whose undo log referenced the wiped buffer.
      this.lazyScrollbackAddon.reset();
      this.screenFrameAddon.reset();
      terminal.options.disableStdin = false;
      overlayAddon.showOverlay("Reconnected", 300);
    } else {
      this.opened = true;
    }

    this.doReconnect = this.reconnect;
    this.initListeners();
    terminal.focus();
  };

  private onSocketClose = (event: CloseEvent) => {
    console.log(`[ttyd] websocket connection closed with code: ${event.code}`);

    const { refreshToken, connect, doReconnect, overlayAddon } = this;
    overlayAddon.showOverlay("Connection Closed");
    // Only tear down connection-scoped listeners — they are re-registered in
    // onSocketOpen. Addons registered in open() (localEcho, lazyScrollback,
    // screenFrame, ...) must survive reconnects; open() never runs again.
    this.disposeConnectionListeners();

    // 1000: CLOSE_NORMAL
    if (event.code !== 1000 && doReconnect) {
      overlayAddon.showOverlay("Reconnecting...");
      refreshToken().then(connect);
    } else if (this.closeOnDisconnect) {
      window.close();
    } else {
      const { terminal } = this;
      const keyDispose = terminal.onKey((e) => {
        const event = e.domEvent;
        if (event.key === "Enter") {
          keyDispose.dispose();
          overlayAddon.showOverlay("Reconnecting...");
          refreshToken().then(connect);
        }
      });
      overlayAddon.showOverlay("Press ⏎ to Reconnect");
    }
  };

  private parseOptsFromUrlQuery = (query: string): Preferences => {
    const { terminal } = this;
    const { clientOptions } = this.options;
    const prefs = {} as Preferences;
    const prefsRec = prefs as unknown as Record<string, unknown>;
    const co = clientOptions as unknown as Record<string, unknown>;
    const termOpts = terminal.options as unknown as Record<string, unknown>;
    const queryObj = Array.from(
      new URLSearchParams(query) as unknown as Iterable<[string, string]>,
    );

    for (const [k, queryVal] of queryObj) {
      let v = co[k];
      if (v === undefined) v = termOpts[k];
      switch (typeof v) {
        case "boolean":
          prefsRec[k] = queryVal === "true" || queryVal === "1";
          break;
        case "number":
        case "bigint":
          prefsRec[k] = Number.parseInt(queryVal, 10);
          break;
        case "string":
          prefsRec[k] = queryVal;
          break;
        case "object":
          prefsRec[k] = JSON.parse(queryVal);
          break;
        default:
          console.warn(
            `[ttyd] maybe unknown option: ${k}=${queryVal}, treating as string`,
          );
          prefsRec[k] = queryVal;
          break;
      }
    }

    return prefs;
  };

  private pendingBlobFrames: Promise<void> = Promise.resolve();

  private onSocketData = (event: MessageEvent) => {
    this.markActivity(); // server output counts toward suppressing beats
    const raw = event.data;
    if (raw instanceof Blob) {
      // WebKit can hand binary frames to the page as Blobs even though
      // binaryType was set before open. Reading a Blob is async, so chain the
      // reads to keep frames in message order.
      this.pendingBlobFrames = this.pendingBlobFrames
        .then(() => raw.arrayBuffer())
        .then((buffer) => this.handleFrame(buffer))
        .catch((error) =>
          console.warn("[ttyd] websocket frame could not be read", error),
        );
      return;
    }
    if (raw instanceof ArrayBuffer) {
      this.handleFrame(raw);
    } else if (ArrayBuffer.isView(raw)) {
      this.handleFrame(
        raw.buffer.slice(
          raw.byteOffset,
          raw.byteOffset + raw.byteLength,
        ) as ArrayBuffer,
      );
    }
  };

  private handleFrame = (rawData: ArrayBuffer): void => {
    const { textDecoder } = this;
    const cmd = String.fromCharCode(new Uint8Array(rawData)[0]);
    const data = rawData.slice(1);
    const payload = new Uint8Array(data);

    if (cmd === Command.HISTORY_PAGE) {
      const page = decodeHistoryPage(payload);
      Log.console.info(
        "[ttyd][ws]",
        cmd,
        page
          ? {
              generation: page.generation,
              start: page.start,
              end: page.end,
              oldest_row: page.oldest_row,
              rowCount: page.rows.length,
              rows: page.rows.map((row) => ({
                wrapped: row.wrapped,
                cellCount: row.cells.length,
                preview: row.cells.map((cell) => ({
                  text: cell.text,
                  width: cell.width,
                })),
              })),
            }
          : { bytes: payload.byteLength, valid: false },
      );
    } else if (cmd === Command.SCREEN_DIFF || cmd === Command.SCREEN_SNAPSHOT) {
      const frame = decodeScreenDiff(payload) ?? decodeScreenSnapshot(payload);
      Log.console.info(
        "[ttyd][ws]",
        cmd,
        frame
          ? {
              generation: frame.generation,
              revision: "revision" in frame ? frame.revision : undefined,
              active_screen: frame.active_screen,
              screen_rows: frame.screen_rows,
              columns: frame.columns,
              cursor: frame.cursor,
              ...(cmd === Command.SCREEN_DIFF
                ? { cell_runs: (frame as ScreenDiff).cell_runs }
                : { row_count: (frame as ScreenSnapshot).screen?.length }),
            }
          : {
              bytes: payload.byteLength,
              valid: false,
            },
      );
    } else {
      Log.console.info("[ttyd][ws]", cmd, binaryToEscapedString(payload));
    }

    switch (cmd) {
      case Command.OUTPUT:
        if (this.cellDiff) break;
        if (this.replayMeta) {
          this.replayMeta.received += data.byteLength;
          if (this.replayMeta.received >= this.replayMeta.total) {
            this.replayMeta = null;
          }
        }
        this.writeFunc(data);
        break;
      case Command.SET_REPLAY_META: {
        const { total, chunk } = JSON.parse(textDecoder.decode(data));
        if (typeof total === "number" && typeof chunk === "number") {
          this.replayMeta = { total, chunk, received: 0 };
        }
        break;
      }
      case Command.HISTORY_META: {
        const metadata = JSON.parse(
          textDecoder.decode(data),
        ) as HistoryMetadata;
        this.lazyScrollbackAddon.setMetadata(metadata);
        this.searchController.setMetadata(metadata);
        if (this.cellDiff) {
          this.screenFrameAddon.setMetadata(metadata);
        }
        break;
      }
      case Command.HISTORY_PAGE: {
        const page = decodeHistoryPage(payload);
        if (!page) {
          console.warn("[ttyd] history page format is incorrect");
          break;
        }
        this.lazyScrollbackAddon.applyPage(page);
        break;
      }
      case Command.HISTORY_ERROR: {
        const error = JSON.parse(textDecoder.decode(data)) as HistoryError;
        this.lazyScrollbackAddon.failPage();
        console.warn("[ttyd] history page unavailable", error.message);
        break;
      }
      case Command.HISTORY_RESET: {
        const generation = JSON.parse(textDecoder.decode(data)) as number;
        this.searchController.onHistoryReset();
        this.terminal.reset();
        this.lazyScrollbackAddon.reset();
        this.screenFrameAddon.reset();
        break;
      }
      case Command.SCREEN_DIFF: {
        if (!this.cellDiff) break;
        const diff = decodeScreenDiff(payload) as ScreenDiff | null;
        if (!diff) {
          console.warn("[ttyd] screen diff format is incorrect");
          break;
        }
        this.screenFrameAddon.applyDiff(diff);
        break;
      }
      case Command.SCREEN_SNAPSHOT: {
        if (!this.cellDiff) break;
        const snapshot = decodeScreenSnapshot(payload) as ScreenSnapshot | null;
        if (!snapshot) {
          console.warn("[ttyd] screen snapshot format is incorrect");
          break;
        }
        this.screenFrameAddon.applySnapshot(snapshot);
        break;
      }
      case Command.SESSION_META: {
        const metadata = decodeSessionMetadata(payload);
        if (!metadata) {
          console.warn("[ttyd] session metadata format is incorrect");
          break;
        }
        this.sessionMetadataCb?.(metadata);
        break;
      }
      case Command.SEARCH_RESULTS: {
        const results = decodeSearchResults(payload);
        if (!results) {
          console.warn("[ttyd] search results frame format is incorrect");
          break;
        }
        this.searchController.handleResults(results);
        break;
      }
      case Command.SEARCH_ERROR: {
        const error = decodeSearchError(payload);
        if (!error) {
          console.warn("[ttyd] search error frame format is incorrect");
          break;
        }
        this.searchController.handleError(error);
        break;
      }
      case Command.CLIPBOARD: {
        const request = decodeClipboardRequest(payload);
        if (!request) {
          console.warn("[ttyd] clipboard frame format is incorrect");
          break;
        }
        this.handleClipboardRequest(request);
        break;
      }
      case Command.COLOR_QUERY: {
        const query = decodeColorQuery(payload);
        if (!query) {
          console.warn("[ttyd] color query frame format is incorrect");
          break;
        }
        this.handleColorQuery(query);
        break;
      }
      case Command.SET_WINDOW_TITLE:
        this.title = textDecoder.decode(data);
        document.title = this.title;
        break;
      case Command.SET_PREFERENCES: {
        const urlPrefs = this.parseOptsFromUrlQuery(window.location.search);
        const preferences = {
          ...this.options.clientOptions,
          ...JSON.parse(textDecoder.decode(data)),
          ...urlPrefs,
        } as Preferences;
        this.applyPreferences(preferences, urlPrefs);
        break;
      }
      case Command.SET_TERMINAL_SIZE: {
        const { columns, rows } = JSON.parse(textDecoder.decode(data));
        if (typeof columns === "number" && typeof rows === "number") {
          this.terminal.resize(columns, rows);
        }
        break;
      }
      default:
        console.warn(`[ttyd] unknown command: ${cmd}`);
        break;
    }
  };

  private applyPreferences = (
    prefs: Preferences,
    urlOverrides: Preferences = {} as Preferences,
  ) => {
    const { terminal, fitAddon, register } = this;
    // SET_PREFERENCES arrives on every (re)connect; the addon outlives the
    // socket now, so only create it once.
    if ((prefs.enableZmodem || prefs.enableTrzsz) && !this.zmodemAddon) {
      this.zmodemAddon = new ZmodemAddon({
        zmodem: prefs.enableZmodem,
        trzsz: prefs.enableTrzsz,
        windows: prefs.isWindows,
        trzszDragInitTimeout: prefs.trzszDragInitTimeout,
        onSend: this.sendCb,
        sender: this.sendData,
        writer: this.writeData,
      });
      this.writeFunc = (data) => this.zmodemAddon?.consume(data);
      terminal.loadAddon(register(this.zmodemAddon));
    }

    for (const [key, value] of Object.entries(prefs)) {
      switch (key) {
        case "rendererType":
          this.setRendererType(value);
          break;
        case "disableLeaveAlert":
          if (value) {
            window.removeEventListener("beforeunload", this.onWindowUnload);
            console.log("[ttyd] Leave site alert disabled");
          }
          break;
        case "disableResizeOverlay":
          if (value) {
            console.log("[ttyd] Resize overlay disabled");
            this.resizeOverlay = false;
          }
          break;
        case "disableReconnect":
          if (value) {
            console.log("[ttyd] Reconnect disabled");
            this.reconnect = false;
            this.doReconnect = false;
          }
          break;
        case "enableZmodem":
          if (value) console.log("[ttyd] Zmodem enabled");
          break;
        case "enableTrzsz":
          if (value) console.log("[ttyd] trzsz enabled");
          break;
        case "trzszDragInitTimeout":
          if (value) console.log(`[ttyd] trzsz drag init timeout: ${value}`);
          break;
        case "enableSixel":
          if (value && !this.sixelLoaded) {
            this.sixelLoaded = true;
            terminal.loadAddon(register(new ImageAddon()));
            console.log("[ttyd] Sixel enabled");
          }
          break;
        case "closeOnDisconnect":
          if (value) {
            console.log(
              "[ttyd] close on disconnect enabled (Reconnect disabled)",
            );
            this.closeOnDisconnect = true;
            this.reconnect = false;
            this.doReconnect = false;
          }
          break;
        case "titleFixed":
          if (!value || value === "") return;
          console.log(`[ttyd] setting fixed title: ${value}`);
          this.titleFixed = value;
          document.title = value;
          break;
        case "isWindows":
          if (value) console.log("[ttyd] is windows");
          break;
        case "unicodeVersion":
          this.initUnicodeVersion(value as string | number);
          break;
        case "localEcho": {
          this.localEchoEnabled = !(
            value === false ||
            value === "false" ||
            value === 0
          );
          this.localEchoAddon.enabled = this.localEchoEnabled;
          console.log(
            `[ttyd] local echo ${this.localEchoEnabled ? "enabled" : "disabled"}`,
          );
          break;
        }
        case "localEchoTimeoutMs": {
          const ms = typeof value === "number" ? value : Number(value);
          if (Number.isFinite(ms) && ms > 0) {
            this.localEchoAddon.timeoutMs = ms;
            console.log(`[ttyd] local echo timeout: ${ms}ms`);
          }
          break;
        }
        case "pingInterval": {
          // Server-delivered idle heartbeat (terminal-keepalive). Absent or
          // zero keeps the feature off, exactly as before this change;
          // arrives on every (re)connect, so re-pacing is automatic.
          const secs = typeof value === "number" ? value : Number(value);
          const ms = Number.isFinite(secs) && secs > 0 ? secs * 1000 : 0;
          this.configureHeartbeat(ms);
          console.log(
            `[ttyd] idle heartbeat ${ms > 0 ? `every ${secs}s` : "disabled"}`,
          );
          break;
        }
        default: {
          // General owns these keys (add-general-settings-section): a server
          // frame must not stomp the user's stored choice on (re)connect.
          // Explicit URL-query overrides still apply for the load.
          if (isGeneralOwnedKey(key) && !(key in urlOverrides)) break;
          console.log(`[ttyd] option: ${key}=${JSON.stringify(value)}`);
          const topts = terminal.options as Record<string, unknown>;
          const prev = topts[key];
          if (prev instanceof Object && prev !== null) {
            topts[key] = Object.assign({}, prev as object, value as object);
          } else {
            topts[key] = value as object;
          }
          if (key.indexOf("font") === 0) this.fitTerminal();
          break;
        }
      }
    }
  };

  private setRendererType = (value: RendererType) => {
    const { terminal } = this;
    // xterm 6.x removed the canvas renderer; a stored preference (written by
    // an older engine) can still carry it — remap to the webgl start of the
    // webgl→dom fallback chain.
    if ((value as string) === "canvas") value = "webgl";
    const disposeWebglRenderer = () => {
      try {
        this.webglAddon?.dispose();
      } catch {
        // ignore
      }
      this.webglAddon = undefined;
    };
    const enableWebglRenderer = () => {
      if (this.webglAddon) return;
      this.webglAddon = new WebglAddon();
      try {
        this.webglAddon.onContextLoss(() => {
          this.webglAddon?.dispose();
          console.log("[ttyd] WebGL context lost, dom renderer takes over");
        });
        terminal.loadAddon(this.webglAddon);
        console.log("[ttyd] WebGL renderer loaded");
      } catch (e) {
        console.log(
          "[ttyd] WebGL renderer could not be loaded, falling back to dom renderer",
          e,
        );
        disposeWebglRenderer();
      }
    };

    switch (value) {
      case "webgl":
        enableWebglRenderer();
        break;
      case "dom":
        disposeWebglRenderer();
        console.log("[ttyd] dom renderer loaded");
        break;
      default:
        break;
    }
  };
}
