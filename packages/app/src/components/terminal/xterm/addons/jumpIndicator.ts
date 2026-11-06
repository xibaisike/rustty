import type { ITerminalAddon, IDisposable } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";
import type { CommandHistoryAddon, CommandEntry } from "./commandHistory";

const COLOR_SUCCESS = "#4caf50";
const COLOR_FAILURE = "#f44336";
const COLOR_UNKNOWN = "#2196f3";

export class JumpIndicatorAddon implements ITerminalAddon {
  private terminal!: Terminal;
  private disposables: IDisposable[] = [];
  private bar: HTMLDivElement | null = null;
  private focused: CommandEntry | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private history: CommandHistoryAddon) {}

  activate(terminal: Terminal): void {
    this.terminal = terminal;

    const bar = document.createElement("div");
    bar.className = "jump-indicator";
    bar.style.cssText = [
      "position:absolute",
      "right:4px",
      "width:3px",
      "border-radius:2px",
      "pointer-events:none",
      "opacity:0",
      "transition:opacity 0.3s",
      "z-index:100",
    ].join(";");
    terminal.element?.appendChild(bar);
    this.bar = bar;

    this.disposables.push(
      this.history.onFocusChange((entry) => this.onFocusChange(entry)),
      terminal.onScroll(() => this.onScroll()),
      terminal.onResize(() => this.updatePosition()),
      terminal.onData((data) => this.onData(data)),
      { dispose: () => bar.remove() },
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    if (this.fadeTimer !== undefined) clearTimeout(this.fadeTimer);
  }

  private onFocusChange(entry: CommandEntry | null): void {
    this.focused = entry;
    if (!entry) {
      this.hide();
      return;
    }
    if (this.fadeTimer !== undefined) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = undefined;
    }
    this.updatePosition();
    this.show(entry.exitCode);
  }

  private onScroll(): void {
    if (!this.focused) return;
    this.updatePosition();
    const { start, end } = this.focusedPixelRange();
    const h = this.terminal.element?.clientHeight ?? 0;
    if (end <= 0 || start >= h) {
      this.fadeOut();
    }
  }

  private onData(data: string): void {
    if (this.focused && data.length > 0 && data.charCodeAt(0) >= 32) {
      this.fadeOut();
    }
  }

  private charHeight(): number {
    const core = (this.terminal as any)._core;
    const h = core?._charSizeService?.height;
    if (h && h > 0) return h;
    return (this.terminal.element?.clientHeight ?? 300) / this.terminal.rows;
  }

  private focusedPixelRange(): { start: number; end: number } {
    const entry = this.focused;
    if (!entry) return { start: 0, end: 0 };

    const buf = this.terminal.buffer.active;
    const ydisp = buf.viewportY;
    const ch = this.charHeight();
    const totalHeight = this.terminal.element?.clientHeight ?? 0;

    const startLine = entry.outputStartMarker?.line ?? entry.promptMarker.line;
    const endLine = entry.outputEndMarker?.line ?? buf.cursorY + buf.baseY;

    const start = Math.max(0, (startLine - ydisp) * ch);
    const end = Math.min(totalHeight, (endLine - ydisp + 1) * ch);
    return { start, end };
  }

  private updatePosition(): void {
    const bar = this.bar;
    if (!bar || !this.focused) return;
    const { start, end } = this.focusedPixelRange();
    const height = Math.max(0, end - start);
    bar.style.top = `${start}px`;
    bar.style.height = `${height}px`;
  }

  private show(exitCode: number | undefined): void {
    const bar = this.bar;
    if (!bar) return;
    bar.style.backgroundColor =
      exitCode === undefined
        ? COLOR_UNKNOWN
        : exitCode === 0
          ? COLOR_SUCCESS
          : COLOR_FAILURE;
    bar.style.transition = "opacity 0.3s";
    bar.style.opacity = "1";
  }

  private hide(): void {
    if (!this.bar) return;
    this.bar.style.opacity = "0";
  }

  private fadeOut(): void {
    if (!this.bar) return;
    this.bar.style.opacity = "0";
    this.fadeTimer = setTimeout(() => {
      this.focused = null;
      this.fadeTimer = undefined;
    }, 300);
  }
}
