/**
 * XtermCell jsdom smoke tests (WP3): header chrome (title, live/exited
 * status dot, Restart), the xterm mount, and the PtyTransport seam in BOTH
 * directions — keystrokes leave via transport.write (fired through xterm's
 * real keydown path) and transport output enters term.write (spied on the
 * Terminal prototype). xterm internals stay shallow: jsdom has no layout,
 * so no rendered-glyph assertions.
 */
// FIRST import, by design: installs the jsdom shims before @xterm/xterm's
// module-load canvas probe evaluates (ESM import order).
import "./jsdom-xterm-shims";

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import type {
  PtyExit,
  PtyTransport,
  PtyTransportFactory,
} from "../../src/terminal";
import { XtermCell } from "../../src/views/XtermCell";

/** PtyTransport test double: records inbound calls, emits on demand. */
class SpyTransport implements PtyTransport {
  readonly written: string[] = [];
  readonly resizes: Array<{ cols: number; rows: number }> = [];
  disposed = false;
  readonly #dataListeners = new Set<(data: string) => void>();
  readonly #exitListeners = new Set<(exit: PtyExit) => void>();

  write(data: string): void {
    this.written.push(data);
  }

  resize(cols: number, rows: number): void {
    this.resizes.push({ cols, rows });
  }

  onData(cb: (data: string) => void): () => void {
    this.#dataListeners.add(cb);
    return () => void this.#dataListeners.delete(cb);
  }

  onExit(cb: (exit: PtyExit) => void): () => void {
    this.#exitListeners.add(cb);
    return () => void this.#exitListeners.delete(cb);
  }

  dispose(): void {
    this.disposed = true;
    this.#dataListeners.clear();
    this.#exitListeners.clear();
  }

  /** Test helper: feed PTY output into the cell. */
  emitData(data: string): void {
    for (const cb of this.#dataListeners) cb(data);
  }

  /** Test helper: end the PTY session. */
  emitExit(exit: PtyExit): void {
    for (const cb of this.#exitListeners) cb(exit);
  }
}

function renderXtermCell() {
  const model = new NotebookModel();
  const cellId = model.insertXtermCell({ title: "zsh · pts/4" });
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel({ idPrefix: "t" }),
  });
  const transports: SpyTransport[] = [];
  const createTransport = vi.fn(((
    _id: string,
    _title: string,
  ): PtyTransport => {
    const transport = new SpyTransport();
    transports.push(transport);
    return transport;
  }) satisfies PtyTransportFactory);
  const utils = render(
    <NotebookContextProvider controller={controller}>
      <XtermCell cellId={cellId} createTransport={createTransport} />
    </NotebookContextProvider>,
  );
  return { ...utils, cellId, transports, createTransport };
}

describe("XtermCell (WP3)", () => {
  it("renders the header chrome and mounts the terminal", () => {
    const { container, cellId, transports, createTransport } =
      renderXtermCell();
    const section = container.querySelector(
      `section[data-cell-kind="xterm"][data-cell-id="${cellId}"]`,
    );
    expect(section).not.toBeNull();
    expect(screen.getByText("zsh · pts/4")).toBeInTheDocument();
    const dot = container.querySelector('.xk-xterm-status[data-status="live"]');
    expect(dot).not.toBeNull();
    expect(dot).toHaveAttribute("aria-label", "session live");
    expect(screen.getByRole("button", { name: "Restart" })).toBeInTheDocument();
    // the terminal mounted inside the padded body
    expect(
      container.querySelector(".xk-xterm-body .xk-xterm-host .xterm"),
    ).not.toBeNull();
    // the factory got the seam arguments…
    expect(createTransport).toHaveBeenCalledWith(cellId, "zsh · pts/4");
    // …and mount reported the starting geometry (jsdom skips fit → xterm default)
    expect(transports[0]!.resizes).toContainEqual({ cols: 80, rows: 24 });
  });

  it("sends keystrokes from the terminal to the transport", () => {
    const { container, transports } = renderXtermCell();
    const textarea = container.querySelector<HTMLTextAreaElement>(
      ".xterm-helper-textarea",
    );
    expect(textarea).not.toBeNull();
    // xterm's keydown path needs `key` (single char) plus a keyCode >= 48
    fireEvent.keyDown(textarea!, { key: "x", keyCode: 88 });
    fireEvent.keyDown(textarea!, { key: "Enter", keyCode: 13 });
    expect(transports[0]!.written.join("")).toBe("x\r");
  });

  it("writes transport output into the terminal", () => {
    // Seam-level: jsdom renders no glyphs (zero char size), so assert the
    // handoff to term.write rather than pixels.
    const writeSpy = vi.spyOn(Terminal.prototype, "write");
    const { transports } = renderXtermCell();
    transports[0]!.emitData("hello from the pty");
    expect(writeSpy).toHaveBeenCalledWith("hello from the pty");
    writeSpy.mockRestore();
  });

  it("adopts OSC title escapes as the cell title through the model", async () => {
    const { container, transports } = renderXtermCell();
    act(() => transports[0]!.emitData("\x1b]0;renamed pts\x07"));
    // term.write parses asynchronously; the model update re-renders the header
    await waitFor(() =>
      expect(container.querySelector(".xk-xterm-title")?.textContent).toBe(
        "renamed pts",
      ),
    );
  });

  it("flips the status dot when the session exits", () => {
    const { container, transports } = renderXtermCell();
    expect(
      container.querySelector('.xk-xterm-status[data-status="live"]'),
    ).not.toBeNull();
    act(() => transports[0]!.emitExit({ code: 0 }));
    const dot = container.querySelector(
      '.xk-xterm-status[data-status="exited"]',
    );
    expect(dot).not.toBeNull();
    expect(dot).toHaveAttribute("aria-label", "session exited (code 0)");
  });

  it("maximizes the terminal to the notebook view and restores on Escape", async () => {
    const user = userEvent.setup();
    const { container } = renderXtermCell();
    const section = container.querySelector<HTMLElement>(
      'section[data-cell-kind="xterm"]',
    )!;
    expect(section).not.toHaveAttribute("data-maxed");

    await user.click(screen.getByRole("button", { name: "Maximize terminal" }));
    expect(section).toHaveAttribute("data-maxed", "true");
    expect(section).toHaveClass("xk-xterm-cell--max");
    expect(
      screen.getByRole("button", { name: "Restore terminal size" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.keyboard("{Escape}");
    expect(section).not.toHaveAttribute("data-maxed");
    expect(
      screen.getByRole("button", { name: "Maximize terminal" }),
    ).toBeInTheDocument();
  });

  it("restart disposes the session and recreates transport + terminal content", async () => {
    const user = userEvent.setup();
    const { container, transports, createTransport, cellId } =
      renderXtermCell();
    act(() => transports[0]!.emitExit({ code: 1 }));
    expect(
      container.querySelector('.xk-xterm-status[data-status="exited"]'),
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Restart" }));
    expect(createTransport).toHaveBeenCalledTimes(2);
    expect(createTransport).toHaveBeenLastCalledWith(cellId, "zsh · pts/4");
    expect(transports).toHaveLength(2);
    expect(transports[0]!.disposed).toBe(true);
    // fresh mount: exactly one live .xterm, status reset to live
    expect(container.querySelectorAll(".xterm")).toHaveLength(1);
    expect(
      container.querySelector('.xk-xterm-status[data-status="live"]'),
    ).not.toBeNull();
  });

  it("unmount disposes the transport and tears the terminal down", () => {
    const { container, transports, unmount } = renderXtermCell();
    expect(container.querySelector(".xterm")).not.toBeNull();
    unmount();
    expect(transports[0]!.disposed).toBe(true);
  });
});
