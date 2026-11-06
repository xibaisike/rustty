/**
 * XtermCell (WP3) — the terminal cell view: the ONE dark card on the page
 * (surface brief: "the terminal cell gives them a live PTY beside the
 * records"). A full xterm.js Terminal bound to a PtyTransport (the seam in
 * src/terminal/PtyTransport.ts); which session it talks to is injected via
 * the `createTransport` factory, so this view never learns about channels.
 *
 * Wiring per mount (and per Restart):
 *   transport.onData  → term.write        (PTY output renders)
 *   term.onData       → transport.write   (keystrokes go to the PTY)
 *   term.onResize     → transport.resize  (fit-driven geometry reports)
 *   term.onTitleChange→ setXtermTitle     (OSC title escapes rename the tab)
 *   transport.onExit  → status dot flips to "exited"
 *
 * House MVC: the model holds ONLY identity + title (scrollback is terminal
 * state, never document state — PRODUCT.md); everything else here is
 * ephemeral view state disposed on unmount. jsdom-safe: fit() is skipped on
 * a zero-size host (no layout), and xterm's default DOM renderer needs no
 * GPU (the webgl addon is deliberately NOT used).
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Button, Icon } from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook } from "../controllers/NotebookProvider";
import type { PtyExit, PtyTransportFactory } from "../terminal/PtyTransport";

export interface XtermCellProps {
  cellId: string;
  /**
   * Session factory (DI seam). Must be REFERENTIALLY STABLE (module-level
   * or useCallback): a new factory identity restarts the session, like a
   * Restart click.
   */
  createTransport: PtyTransportFactory;
}

/** The dark-card terminal palette (surface brief: ANSI colors render as themselves). */
const TERMINAL_THEME = {
  background: "#15181D",
  foreground: "#DDE3EA",
  cursor: "#7DA2FF",
  selectionBackground: "rgba(125,162,255,0.28)",
  scrollbarSliderBackground: "rgba(221,227,234,0.16)",
  scrollbarSliderHoverBackground: "rgba(221,227,234,0.28)",
  scrollbarSliderActiveBackground: "rgba(221,227,234,0.36)",
} as const;

const TERMINAL_FONT_FAMILY =
  'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export function XtermCell({ cellId, createTransport }: XtermCellProps) {
  const { cells, setXtermTitle } = useNotebook();
  const cell = cells[cellId];
  const xtermCell =
    cell !== undefined && cell.kind === "xterm" ? cell : undefined;
  const isXterm = xtermCell !== undefined;
  const title = xtermCell?.title ?? "terminal";

  const hostRef = React.useRef<HTMLDivElement | null>(null);
  /** Restart nonce: bumping it disposes and recreates transport + terminal. */
  const [session, setSession] = React.useState(0);
  /** null = session live; set by transport.onExit (drives the status dot). */
  const [exit, setExit] = React.useState<PtyExit | null>(null);
  /**
   * View-local max (UIUX.md §2.4): the terminal expands to the notebook view
   * (full width AND height), never a viewport overlay outside the notebook —
   * the outline rail stays visible. Escape restores the inline card.
   */
  const [maxed, setMaxed] = React.useState(false);
  // The title at SESSION START feeds the factory; a live OSC rename updates
  // the model and must NOT restart the session (title is not an effect dep).
  const titleRef = React.useRef(title);
  // Declared before the session effect so it runs first in a shared commit.
  React.useEffect(() => {
    titleRef.current = title;
  }, [title]);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host || !isXterm) return;

    const transport = createTransport(cellId, titleRef.current);
    const term = new Terminal({
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: 12.5,
      lineHeight: 1.45,
      cursorBlink: true,
      theme: TERMINAL_THEME,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);

    // Seam wiring: subscribe BEFORE any output can arrive (see PtyTransport).
    const offData = transport.onData((data) => term.write(data));
    const offExit = transport.onExit((exitStatus) => setExit(exitStatus));
    const termDataSub = term.onData((data) => transport.write(data));
    const termResizeSub = term.onResize(({ cols, rows }) =>
      transport.resize(cols, rows),
    );
    const termTitleSub = term.onTitleChange((next) =>
      setXtermTitle(cellId, next),
    );

    // Fit once on mount, then on every container resize. jsdom/hidden hosts
    // have a zero box: fitting there computes NaN geometry, so skip it.
    const fit = (): void => {
      if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
      fitAddon.fit();
    };
    fit();
    // The PTY learns the starting size even when fit() changed nothing (no
    // onResize fires then); duplicate reports are idempotent (TIOCSWINSZ).
    transport.resize(term.cols, term.rows);

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === "function") {
      // The padded body is the stable outer box (the host resizes WITH the
      // terminal, so observing it could feed back).
      observer = new ResizeObserver(() => fit());
      observer.observe(host.parentElement ?? host);
    }

    if (session > 0) term.focus(); // a Restart click hands focus to the fresh session

    return () => {
      observer?.disconnect();
      termTitleSub.dispose();
      termResizeSub.dispose();
      termDataSub.dispose();
      offExit();
      offData();
      transport.dispose();
      term.dispose();
    };
  }, [cellId, createTransport, session, isXterm, setXtermTitle]);

  React.useEffect(() => {
    if (!maxed) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMaxed(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [maxed]);

  if (!isXterm) return null; // order change/deletion unmounted us: render nothing

  const onRestart = (): void => {
    setExit(null);
    setSession((n) => n + 1);
  };

  const statusLabel =
    exit === null
      ? "session live"
      : `session exited (code ${exit.code ?? "null"})`;
  return (
    <section
      className={`xk-cell xk-xterm-cell${maxed ? " xk-xterm-cell--max" : ""}`}
      data-cell-id={cellId}
      data-cell-kind="xterm"
      data-maxed={maxed ? "true" : undefined}
    >
      <header className="xk-xterm-header">
        <span
          className="xk-xterm-status"
          data-status={exit === null ? "live" : "exited"}
          role="img"
          aria-label={statusLabel}
          title={statusLabel}
        />
        <span className="xk-xterm-title" title={title}>
          {title}
        </span>
        <span className="xk-xterm-actions">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="xk-xterm-action"
            aria-label="Restart"
            title="Restart terminal session"
            onClick={onRestart}
          >
            <Icon name="restart" aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="xk-xterm-action"
            aria-label={maxed ? "Restore terminal size" : "Maximize terminal"}
            aria-pressed={maxed}
            title={maxed ? "Restore terminal size (Esc)" : "Maximize terminal"}
            onClick={() => setMaxed((current) => !current)}
          >
            <Icon name={maxed ? "fullscreen-exit" : "fullscreen"} aria-hidden />
          </Button>
        </span>
      </header>
      <div className="xk-xterm-body">
        <div className="xk-xterm-host" ref={hostRef} />
      </div>
    </section>
  );
}
