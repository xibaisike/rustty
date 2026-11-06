import type { ITerminalAddon, IDisposable, IMarker } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";

/** OSC 777;notify;title;body — Warp, Ghostty, urxvt desktop notifications. */
function parseNotify(data: string): { title: string; body: string } | null {
  if (!data.startsWith("notify;")) return null;
  const rest = data.slice("notify;".length);
  const sep = rest.indexOf(";");
  if (sep === -1) return { title: rest, body: "" };
  return { title: rest.slice(0, sep), body: rest.slice(sep + 1) };
}

const BODY_DELIMITER = "<||>";
const MAX_ENTRIES = 500;

export type NavigatorEventType = "SessionStart" | "UserPromptSubmit";

export interface NavigatorEntry {
  id: number;
  event: NavigatorEventType;
  sessionId: string;
  line: number;
  index: number;
}

export type NavigatorState = Readonly<{
  entries: readonly NavigatorEntry[];
  activeId: number | null;
}>;

export type NavigatorCallback = (state: NavigatorState) => void;

function parseNotifyBody(
  body: string,
): { sessionId: string; event: string } | null {
  const idx = body.indexOf(BODY_DELIMITER);
  if (idx === -1) return null;
  return {
    sessionId: body.slice(0, idx),
    event: body.slice(idx + BODY_DELIMITER.length),
  };
}

function isNavigatorEvent(event: string): event is NavigatorEventType {
  return event === "SessionStart" || event === "UserPromptSubmit";
}

export class Osc777Addon implements ITerminalAddon {
  private terminal!: Terminal;
  private disposables: IDisposable[] = [];
  private markers: IMarker[] = [];
  private entries: NavigatorEntry[] = [];
  private nextId = 1;
  private activeId: number | null = null;
  private cb?: NavigatorCallback;

  setCallback(cb: NavigatorCallback): void {
    this.cb = cb;
    this.emit();
  }

  scrollTo(id: number): boolean {
    const i = this.entries.findIndex((e) => e.id === id);
    if (i < 0) return false;
    const line = this.markers[i]?.line ?? this.entries[i].line;
    if (line < 0) return false;
    this.activeId = id;
    this.terminal.scrollToLine(line);
    this.emit();
    return true;
  }

  get state(): NavigatorState {
    return { entries: this.entries, activeId: this.activeId };
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    this.disposables.push(
      terminal.parser.registerOscHandler(777, (data) => {
        const notify = parseNotify(data);
        if (notify) {
          this.onNotify(notify.body);
        }
        return true;
      }),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    for (const m of this.markers) m.dispose();
    this.markers.length = 0;
    this.entries.length = 0;
  }

  private onNotify(body: string): void {
    const parsed = parseNotifyBody(body);
    if (!parsed || !isNavigatorEvent(parsed.event)) return;

    const marker = this.terminal.registerMarker(0);
    if (!marker) return;

    const id = this.nextId++;
    const index = this.entries.length + 1;
    const entry: NavigatorEntry = {
      id,
      event: parsed.event,
      sessionId: parsed.sessionId,
      line: marker.line,
      index,
    };

    this.markers.push(marker);
    this.entries.push(entry);

    if (this.entries.length > MAX_ENTRIES) {
      const removed = this.entries.shift()!;
      const oldMarker = this.markers.shift();
      oldMarker?.dispose();
      if (this.activeId === removed.id) {
        this.activeId = null;
      }
    }

    this.activeId = id;
    this.emit();
  }

  private emit(): void {
    const entries = this.entries.map((e, i) => ({
      ...e,
      line: this.markers[i]?.line ?? e.line,
    }));
    this.cb?.({ entries, activeId: this.activeId });
  }
}
