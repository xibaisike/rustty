import type { ITerminalAddon, IDisposable, IMarker } from "@xterm/xterm";
import { Terminal } from "@xterm/xterm";

export class ShellIntegrationAddon implements ITerminalAddon {
  private terminal!: Terminal;
  private disposables: IDisposable[] = [];
  private outputStartMarker: IMarker | null = null;
  private sawCursorHome = false;

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    this.disposables.push(
      terminal.parser.registerOscHandler(133, (data) =>
        this.handleOsc133(data),
      ),
      // terminal.parser.registerCsiHandler({ final: 'A' }, params => this.clampCursorUp(params)),
      // terminal.parser.registerCsiHandler({ final: 'H' }, params => this.handleCursorHome(params)),
      // terminal.parser.registerCsiHandler({ final: 'J' }, params => this.handleEraseDisplay(params)),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.clearMarker();
  }

  private clearMarker(): void {
    this.outputStartMarker?.dispose();
    this.outputStartMarker = null;
  }

  private clampCursorUp(params: (number | number[])[]): boolean {
    const marker = this.outputStartMarker;
    if (!marker || marker.line < 0) return false;

    const core = (this.terminal as any)._core;
    const buf = core._bufferService?.buffer;
    if (!buf) return false;

    const markerY = marker.line - buf.ybase;
    if (markerY < 0 || markerY >= this.terminal.rows) return false;

    const raw = params[0];
    const amount = (Array.isArray(raw) ? raw[0] : (raw as number)) || 1;
    if (buf.y - amount < markerY) {
      buf.y = markerY;
      return true;
    }

    return false;
  }

  private handleCursorHome(params: (number | number[])[]): boolean {
    const p0 = params[0];
    const row = (Array.isArray(p0) ? p0[0] : (p0 as number)) || 1;
    const p1 = params[1];
    const col = (Array.isArray(p1) ? p1[0] : (p1 as number)) || 1;
    this.sawCursorHome = row === 1 && col === 1;
    return false;
  }

  private handleEraseDisplay(params: (number | number[])[]): boolean {
    if (!this.sawCursorHome) return false;
    this.sawCursorHome = false;
    const p0 = params[0];
    const ps = (Array.isArray(p0) ? p0[0] : (p0 as number)) || 0;
    if (ps !== 0) return false;
    this.eraseOutput(true);
    return false;
  }

  private handleOsc133(data: string): boolean {
    const type = data.charAt(0);
    switch (type) {
      case "A":
      case "D":
        this.clearMarker();
        return false;
      case "C":
        this.clearMarker();
        if (this.terminal.buffer.active.type === "normal") {
          this.outputStartMarker = this.terminal.registerMarker(0);
        }
        return false;
      case "R":
        if (data.startsWith("R;all=")) {
          this.clearMarker();
          return false;
        }
        this.eraseOutput();
        return true;
      default:
        return false;
    }
  }

  private eraseOutput(fromClearScreen = false): void {
    const marker = this.outputStartMarker;
    if (!marker || marker.line < 0) {
      // OSC 133 R with no marker → skip (R without a prior C is meaningless).
      // Clear-screen with no marker → erase the entire scrollback.
      // if (!fromClearScreen) return;
      return;
    }

    const buffer = this.terminal.buffer.active;
    if (buffer.type !== "normal") return;

    const core = (this.terminal as any)._core;
    const buf = core._bufferService?.buffer;
    if (!buf) return;

    const rows = this.terminal.rows;
    // When called from clear-screen with no marker, erase everything (markerLine=0
    // means eraseFrom=1, so we keep line 0 as the anchor and delete the rest).
    // With a valid marker, splice from markerLine+1 to preserve the marker row so
    // subsequent OSC 133 R calls (one per resize) remain anchored without needing
    // a new OSC 133 C.
    const markerLine =
      marker && marker.line >= 0 ? Math.max(0, marker.line) : 0;
    const endLine = buf.lines.length;
    const eraseFrom = Math.min(markerLine + 1, endLine);
    const deleteCount = Math.max(0, endLine - eraseFrom);

    if (deleteCount > 0) {
      buf.lines.splice(eraseFrom, deleteCount);
    }

    const attr = core._inputHandler?.getAttrData?.() ?? buf.savedCurAttrData;
    // Push exactly `rows` blank lines after the marker so it sits in the scrollback
    // zone (markerLine+1+rows total). Buffer.resize pops from the tail while
    // lines.length > newRows+ybase — those pops only reach the blank viewport rows,
    // never the marker itself.
    const targetLen = markerLine + 1 + rows;
    while (buf.lines.length < targetLen) {
      buf.lines.push(buf.getBlankLine(attr));
    }

    // Always assign ybase directly (not Math.min) so a resize-reduced ybase is
    // corrected back to the bottom of scrollback.
    buf.ybase = Math.max(0, buf.lines.length - rows);
    buf.x = 0;
    buf.y = 0;

    // Mark all viewport rows dirty so the renderer repaints after direct buffer edits.
    const dirtyTracker = core._inputHandler?._dirtyRowTracker;
    if (dirtyTracker) dirtyTracker.markRangeDirty(0, rows - 1);

    // Sync the DOM scrollbar — scrollToBottom() sets ydisp=ybase AND fires the
    // scroll event that xterm's viewport needs to update scrollTop.
    this.terminal.scrollToBottom();
  }
}
