/**
 * PtyTransport (WP3) — the seam between an xterm cell view and a PTY session.
 *
 * The view (src/views/XtermCell.tsx) knows ONLY this interface; the binding
 * of a real session (the ttyx server's session channel) lands in a later
 * slice as another implementation. Development and stories run on
 * LocalEchoPty, a dependency-free mock in ./LocalEchoPty.
 *
 * Shape decisions (kept minimal on purpose):
 *  - STRING payloads, not bytes: xterm.js produces/consumes UTF-8 strings
 *    (its onData already decodes key input); byte framing belongs to the
 *    channel binding, not to this seam.
 *  - PUSH-based output with unsubscribe-returning subscriptions, matching
 *    the model store's `subscribe` convention (NotebookModel). Subscribe
 *    SYNCHRONOUSLY right after the factory returns: a real PTY starts
 *    emitting as soon as the shell spawns, and anything written before the
 *    first listener lands is gone — there is no replay buffer at this seam
 *    (scrollback is terminal state, never document state; PRODUCT.md).
 *  - `resize` is a one-way report (view → PTY); the view fits first, then
 *    reports `term.cols`/`term.rows`. The PTY never dictates geometry.
 *  - `dispose()` is idempotent and silences every listener; the view calls
 *    it on unmount and on Restart.
 */
export interface PtyTransport {
  /** Send user input bytes to the PTY. */
  write(data: string): void;
  /** Report a terminal resize. */
  resize(cols: number, rows: number): void;
  /**
   * PTY output; subscribe BEFORE the session can produce output you care
   * about — data emitted before the first listener lands may be missed.
   * Returns an unsubscribe function.
   */
  onData(cb: (data: string) => void): () => void;
  /** Process exited. Returns an unsubscribe function. */
  onExit(cb: (exit: PtyExit) => void): () => void;
  /** Tear down the session (idempotent). */
  dispose(): void;
}

/** Exit record: `code` is null when the process died without one (signal). */
export interface PtyExit {
  code: number | null;
}

/**
 * Factory the cell view receives (dependency injection seam; the app-side
 * binding to the ttyx server's session channel lands in a later slice).
 * `title` is the cell's current display title at session start.
 */
export type PtyTransportFactory = (cellId: string, title: string) => PtyTransport;
