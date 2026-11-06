import type { ITerminalAddon, IDisposable, IMarker } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";

export interface CommandEntry {
  promptMarker: IMarker;
  outputStartMarker: IMarker | null;
  outputEndMarker: IMarker | null;
  command: string;
  exitCode: number | undefined;
  cwd: string | undefined;
}

const MAX_HISTORY = 100;

export class CommandHistoryAddon implements ITerminalAddon {
  private terminal!: Terminal;
  private disposables: IDisposable[] = [];

  private ring: CommandEntry[] = [];
  private pendingEntry: Partial<CommandEntry> | null = null;
  private lastCwd: string | undefined;

  private focusedIndex: number | null = null;
  private focusChangeCallbacks: Array<(entry: CommandEntry | null) => void> =
    [];

  get focusedEntry(): CommandEntry | null {
    if (this.focusedIndex === null) return null;
    return this.ring[this.focusedIndex] ?? null;
  }

  onFocusChange(cb: (entry: CommandEntry | null) => void): IDisposable {
    this.focusChangeCallbacks.push(cb);
    return {
      dispose: () => {
        const i = this.focusChangeCallbacks.indexOf(cb);
        if (i >= 0) this.focusChangeCallbacks.splice(i, 1);
      },
    };
  }

  private emitFocusChange(): void {
    const entry = this.focusedEntry;
    for (const cb of this.focusChangeCallbacks) cb(entry);
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    this.disposables.push(
      terminal.parser.registerOscHandler(133, (data) => this.onOsc133(data)),
      terminal.parser.registerOscHandler(7, (data) => this.onOsc7(data)),
      terminal.onData((data) => this.onData(data)),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    for (const e of this.ring) this.disposeEntry(e);
    this.ring.length = 0;
    this.pendingEntry = null;
  }

  private disposeEntry(e: CommandEntry): void {
    e.promptMarker.dispose();
    e.outputStartMarker?.dispose();
    e.outputEndMarker?.dispose();
  }

  private onOsc7(raw: string): boolean {
    try {
      const url = new URL(raw);
      this.lastCwd = decodeURIComponent(url.pathname);
    } catch {
      if (raw) this.lastCwd = raw;
    }
    return false;
  }

  private onOsc133(data: string): boolean {
    const code = data.charAt(0);
    switch (code) {
      case "A": {
        // Finalize previous entry's outputEndMarker
        if (this.ring.length > 0) {
          const last = this.ring[this.ring.length - 1];
          if (!last.outputEndMarker) {
            const buf = this.terminal.buffer.active;
            const line = Math.max(0, buf.cursorY + buf.baseY - 1);
            last.outputEndMarker = this.terminal.registerMarker(
              line - (buf.cursorY + buf.baseY),
            );
          }
        }
        const promptMarker = this.terminal.registerMarker(0);
        if (promptMarker) {
          this.pendingEntry = { promptMarker, cwd: this.lastCwd };
        }
        break;
      }
      case "C": {
        if (!this.pendingEntry?.promptMarker) break;
        const outputStartMarker = this.terminal.registerMarker(0);
        const command = this.readCurrentLine();
        const entry: CommandEntry = {
          promptMarker: this.pendingEntry.promptMarker,
          outputStartMarker: outputStartMarker ?? null,
          outputEndMarker: null,
          command,
          exitCode: undefined,
          cwd: this.pendingEntry.cwd,
        };
        this.pendingEntry = null;
        this.ring.push(entry);
        if (this.ring.length > MAX_HISTORY) {
          this.disposeEntry(this.ring.shift()!);
          if (this.focusedIndex !== null) {
            this.focusedIndex = Math.max(0, this.focusedIndex - 1);
          }
        }
        break;
      }
      case "D": {
        if (this.ring.length > 0) {
          const last = this.ring[this.ring.length - 1];
          if (last.exitCode === undefined) {
            const semi = data.indexOf(";");
            if (semi >= 0) {
              const n = parseInt(data.slice(semi + 1), 10);
              if (!isNaN(n)) last.exitCode = n;
            }
          }
        }
        break;
      }
    }
    return false;
  }

  private readCurrentLine(): string {
    const buf = this.terminal.buffer.active;
    const line = buf.getLine(buf.cursorY + buf.baseY);
    return line ? line.translateToString().trimEnd() : "";
  }

  private onData(data: string): void {
    if (
      this.focusedIndex !== null &&
      data.length > 0 &&
      data.charCodeAt(0) >= 32
    ) {
      this.focusedIndex = null;
      this.emitFocusChange();
    }
  }

  jumpPrev(): void {
    const start =
      this.focusedIndex === null ? this.ring.length - 1 : this.focusedIndex - 1;
    for (let i = start; i >= 0; i--) {
      const entry = this.ring[i];
      if (entry.promptMarker.line >= 0) {
        this.focusedIndex = i;
        this.terminal.scrollToLine(entry.promptMarker.line);
        this.emitFocusChange();
        return;
      }
    }
  }

  jumpNext(): void {
    if (this.focusedIndex === null) return;
    const start = this.focusedIndex + 1;
    for (let i = start; i < this.ring.length; i++) {
      const entry = this.ring[i];
      if (entry.promptMarker.line >= 0) {
        this.focusedIndex = i;
        this.terminal.scrollToLine(entry.promptMarker.line);
        this.emitFocusChange();
        return;
      }
    }
  }
}
