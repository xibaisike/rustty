import { isServerAvailable } from "../../server/endpoint";
import {
  createWatchUrl,
  parseWatchEvent,
  type WatchEvent,
} from "../../utils/fileApi";

const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 30000;

export class WatchHub {
  private source: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closed = false;
  constructor(
    // The project the watch belongs to: the stream is the one of the
    // project whose root the tree shows.
    private readonly project: string,
    private readonly path: string,
    private readonly onEvent: (event: WatchEvent) => void,
    private readonly onFailure: () => void,
    private readonly onRecover?: () => void,
  ) {}
  start(): void {
    if (this.source || this.closed) return;
    // No server: do not open an EventSource against the asset origin — its
    // error handler would retry forever.
    if (!isServerAvailable()) return;
    const source = new EventSource(createWatchUrl(this.project, this.path));
    this.source = source;
    source.onopen = () => {
      const wasReconnecting = this.reconnectAttempts > 0;
      this.reconnectAttempts = 0;
      if (wasReconnecting) this.onRecover?.();
    };
    source.onmessage = (message) => {
      const event = parseWatchEvent(message.data);
      if (event) this.onEvent(event);
    };
    // The browser retries transient drops (e.g. QUIC idle timeouts) on its own;
    // treat onerror only as a signal to notify and schedule our own reconnect
    // once the connection is fully closed (readyState CLOSED).
    source.onerror = () => {
      this.onFailure();
      if (source.readyState === EventSource.CLOSED) this.scheduleReconnect();
    };
  }
  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    this.source?.close();
    this.source = null;
    const delay = Math.min(
      RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempts,
      RECONNECT_MAX_DELAY_MS,
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start();
    }, delay);
  }
  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.source?.close();
    this.source = null;
  }
}
