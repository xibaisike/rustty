import type { ITerminalAddon, IDisposable } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";

export interface RunningJob {
  name: string;
  startedAt: number;
}

export interface StatusBarState {
  /** Server-delivered session cwd (from ';' session metadata frames). */
  cwd?: string;
  /** Server-delivered Git branch / HEAD commit (from ';' frames). */
  gitBranch?: string;
  gitCommit?: string;
  runningJob?: RunningJob;
}

export type StatusBarCallback = (state: Readonly<StatusBarState>) => void;

export class StatusBarAddon implements ITerminalAddon {
  private terminal!: Terminal;
  private disposables: IDisposable[] = [];
  private state: StatusBarState = {};
  private cb?: StatusBarCallback;
  private inputBuffer = "";

  setCallback(cb: StatusBarCallback): void {
    this.cb = cb;
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    this.disposables.push(
      terminal.onData((data) => this.onData(data)),
      terminal.parser.registerOscHandler(133, (data) => this.onOsc133(data)),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }

  private emit(): void {
    this.cb?.({ ...this.state });
  }

  private onData(data: string): void {
    if (data === "\r") {
      // saved for OSC 133;C which fires shortly after
      return;
    }
    if (data === "\x7f" || data === "\x08") {
      this.inputBuffer = this.inputBuffer.slice(0, -1);
      return;
    }
    if (data === "\x15") {
      this.inputBuffer = "";
      return;
    }
    if (data === "\x17") {
      this.inputBuffer = this.inputBuffer.replace(/\S+\s*$/, "");
      return;
    }
    if (data.length > 1) {
      this.inputBuffer += data
        .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
        .replace(/[\r\n]$/, "");
    } else if (data.charCodeAt(0) >= 32) {
      this.inputBuffer += data;
    }
  }

  private onOsc133(data: string): boolean {
    const code = data.charAt(0);
    if (code === "C") {
      const name = (this.inputBuffer || this.readCurrentLine()).trim();
      this.inputBuffer = "";
      this.state = {
        ...this.state,
        runningJob: { name, startedAt: Date.now() },
      };
      this.emit();
    } else if (code === "A") {
      if (this.state.runningJob) {
        this.state = { ...this.state, runningJob: undefined };
        this.emit();
      }
      this.inputBuffer = "";
    }
    return false;
  }

  private readCurrentLine(): string {
    const buffer = this.terminal.buffer.active;
    const absRow = buffer.cursorY + buffer.baseY;
    // command was typed on the line above where output starts
    const line = buffer.getLine(Math.max(0, absRow - 1));
    return line ? line.translateToString().trimEnd() : "";
  }
}
