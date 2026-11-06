/**
 * LocalEchoPty (WP3) — development/mock PtyTransport: a tiny line-buffered
 * echo shell, dependency-free and timer-free. Stories and tests run the
 * xterm cell against it while the real server session binding is unsliced.
 *
 * Behavior (a faithful miniature of a line discipline, not a real shell):
 *  - Prompt `$ `; typed printable characters echo as typed (xterm.js never
 *    echoes locally — echo is the PTY's job, so it lives here).
 *  - Backspace (\x7f) erases one character ("\b \b"); Enter (\r or \n) runs
 *    the buffered line; Ctrl-C (\x03) prints `^C`, drops the line, and
 *    re-prompts. Escape sequences (arrow keys, Alt+key) are swallowed — a
 *    mock has no history or editing to drive with them.
 *  - Commands: `help` (short list), `clear` (CSI 2J + cursor home), `exit`
 *    (prints `exit`, fires onExit {code: 0} so the exited state is
 *    reachable in stories/tests); anything else answers
 *    `<cmd>: command not found (local echo)`.
 *
 * Start semantics (seam contract, see PtyTransport.ts): the greeting is
 * emitted SYNCHRONOUSLY to the listeners present when the FIRST data
 * listener subscribes — subscribing is what starts the conversation, and a
 * view that subscribes immediately after construction never misses output.
 *
 * After `exit` or `dispose()`, writes are ignored and no events fire;
 * `dispose()` is idempotent.
 */
import type { PtyExit, PtyTransport, PtyTransportFactory } from "./PtyTransport";

const PROMPT = "$ ";
const GREETING = `\x1b[2mlocal echo shell (no PTY attached) — type "help" for commands\x1b[0m\r\n${PROMPT}`;
const HELP = `${[
  "local echo shell — commands:",
  "  help    show this list",
  "  clear   clear the screen",
  "  exit    end the session (code 0)",
  'anything else answers "<cmd>: command not found (local echo)"',
].join("\r\n")}\r\n`;
/** clear(1): erase the display and home the cursor. */
const CLEAR_SCREEN = "\x1b[2J\x1b[H";
const BACKSPACE = "\x7f";
const CTRL_C = "\x03";
const ESCAPE = "\x1b";

type DataListener = (data: string) => void;
type ExitListener = (exit: PtyExit) => void;

export class LocalEchoPty implements PtyTransport {
  readonly #dataListeners = new Set<DataListener>();
  readonly #exitListeners = new Set<ExitListener>();
  /** Current input line as code points (surrogate-safe backspace). */
  #line: string[] = [];
  #started = false;
  #exited = false;
  #disposed = false;

  write(data: string): void {
    if (this.#disposed || this.#exited) return;
    const chars = Array.from(data);
    let i = 0;
    while (i < chars.length) {
      const ch = chars[i]!;
      i += 1;
      if (ch === ESCAPE) {
        i = LocalEchoPty.#skipEscapeSequence(chars, i);
        continue;
      }
      if (ch === CTRL_C) {
        this.#line = [];
        this.#emitData(`^C\r\n${PROMPT}`);
        continue;
      }
      if (ch === BACKSPACE) {
        if (this.#line.length > 0) {
          this.#line.pop();
          this.#emitData("\b \b"); // move back, blank, move back
        }
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        const line = this.#line.join("");
        this.#line = [];
        this.#emitData("\r\n");
        this.#runCommand(line);
        continue;
      }
      if (ch >= " ") {
        this.#line.push(ch);
        this.#emitData(ch); // echo is the PTY's job (xterm never echoes locally)
      }
      // remaining control bytes (tab, bell, …): no mock behavior, dropped
    }
  }

  /** No size-dependent output today; the seam is exercised by the view/tests. */
  resize(_cols: number, _rows: number): void {}

  onData(cb: DataListener): () => void {
    if (this.#disposed) return () => {};
    this.#dataListeners.add(cb);
    // Lazy start: subscribing is what starts the conversation (see header).
    if (!this.#started) {
      this.#started = true;
      this.#emitData(GREETING);
    }
    return () => {
      this.#dataListeners.delete(cb);
    };
  }

  onExit(cb: ExitListener): () => void {
    if (this.#disposed) return () => {};
    this.#exitListeners.add(cb);
    return () => {
      this.#exitListeners.delete(cb);
    };
  }

  dispose(): void {
    this.#disposed = true;
    this.#dataListeners.clear();
    this.#exitListeners.clear();
    this.#line = [];
  }

  // ---------- internals ----------

  #runCommand(line: string): void {
    if (line === "help") {
      this.#emitData(`${HELP}${PROMPT}`);
    } else if (line === "clear") {
      this.#emitData(`${CLEAR_SCREEN}${PROMPT}`);
    } else if (line === "exit") {
      this.#emitData("exit\r\n");
      this.#exited = true;
      this.#emitExit({ code: 0 });
    } else if (line === "") {
      this.#emitData(PROMPT);
    } else {
      this.#emitData(`${line}: command not found (local echo)\r\n${PROMPT}`);
    }
  }

  #emitData(data: string): void {
    for (const cb of this.#dataListeners) cb(data);
  }

  #emitExit(exit: PtyExit): void {
    for (const cb of this.#exitListeners) cb(exit);
  }

  /**
   * Skip one escape sequence starting after the ESC byte: CSI (`\x1b[`) and
   * SS3 (`\x1bO`) run to a final byte in @–~; anything else is a two-byte
   * Alt/meta sequence. Returns the index past the sequence.
   */
  static #skipEscapeSequence(chars: string[], i: number): number {
    const introducer = chars[i];
    if (introducer === "[" || introducer === "O") {
      let j = i + 1;
      while (j < chars.length) {
        const code = chars[j]!.codePointAt(0)!;
        j += 1;
        if (code >= 0x40 && code <= 0x7e) break;
      }
      return j;
    }
    return i + 1;
  }
}

/**
 * Ready-made factory for the mock (stories, dev harness, and NotebookView's
 * default wiring until the server session binding lands): a FRESH
 * LocalEchoPty per session, so a cell's Restart never inherits state.
 */
export const localEchoPtyFactory: PtyTransportFactory = () => new LocalEchoPty();
