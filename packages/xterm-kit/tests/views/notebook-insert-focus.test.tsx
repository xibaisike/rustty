/**
 * New-cell reveal + focus (UIUX.md §2.3): every user-facing insert affordance
 * — toolbar, hover zone, empty state — scrolls the fresh cell into view and
 * focuses its primary input (prompt field / markdown source editor / terminal
 * keyboard sink). Model-level inserts (hydration, test prebuilds, run outputs)
 * must NOT move focus: the document never steals the caret in the background.
 */
// FIRST import, by design: installs the jsdom shims before @xterm/xterm's
// module-load canvas probe evaluates (ESM import order).
import "../terminal/jsdom-xterm-shims";

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { NotebookDocument } from "../../src/views/NotebookView";

function renderNotebook(options?: {
  prebuild?: (model: NotebookModel) => void;
}) {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  options?.prebuild?.(model);
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  const utils = render(
    <NotebookContextProvider controller={controller}>
      <NotebookDocument />
    </NotebookContextProvider>,
  );
  return { model, controller, ...utils };
}

describe("NotebookView — a new cell is revealed and focused", () => {
  it("toolbar chat insert: prompt field focused, card revealed nearest", async () => {
    const user = userEvent.setup();
    const scrollSpy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    renderNotebook();
    await user.click(screen.getByRole("button", { name: "Chat cell" }));

    const prompt = await screen.findByRole("textbox", { name: /^prompt / });
    await waitFor(() => expect(prompt).toHaveFocus());
    // One controlled reveal (never the browser's default focus jump): the
    // cell's own section scrolls, minimally — a visible insert must not move
    // the document.
    expect(scrollSpy).toHaveBeenCalledWith(
      expect.objectContaining({ block: "nearest" }),
    );
    scrollSpy.mockRestore();
  });

  it("toolbar text insert: mounts in edit mode with the source field focused", async () => {
    const user = userEvent.setup();
    renderNotebook();
    await user.click(screen.getByRole("button", { name: "Text cell" }));

    // A just-inserted text cell opens straight in its source editor (no Edit
    // click needed) and the caret is already there.
    const source = await screen.findByLabelText("markdown source");
    await waitFor(() => expect(source).toHaveFocus());
  });

  it("hover-zone terminal insert: keyboard sink focused, cell lands at that index", async () => {
    const user = userEvent.setup();
    renderNotebook({
      prebuild: (model) => {
        model.insertMarkdownCell({ text: "# doc" });
      },
    });
    // Hydration never steals focus: the prebuilt cell rendered unfocused.
    expect(document.activeElement).toBe(document.body);

    const zone = screen.getAllByRole("group", {
      name: /Insert cell at position/,
    })[0]!;
    await user.click(within(zone).getByRole("button", { name: "Terminal" }));

    await waitFor(() => {
      const sink = document.querySelector<HTMLElement>(
        ".xk-xterm-cell .xterm-helper-textarea",
      );
      expect(sink).not.toBeNull();
      expect(document.activeElement).toBe(sink);
    });
    // Inserted at the FIRST zone: the terminal precedes the existing text cell.
    const kinds = Array.from(
      document.querySelectorAll("section[data-cell-kind]"),
    ).map((el) => el.getAttribute("data-cell-kind"));
    expect(kinds).toEqual(["xterm", "markdown"]);
  });

  it("empty-state insert focuses the new chat cell's prompt", async () => {
    const user = userEvent.setup();
    renderNotebook();
    await user.click(screen.getByRole("button", { name: "New chat cell" }));

    const prompt = await screen.findByRole("textbox", { name: /^prompt / });
    await waitFor(() => expect(prompt).toHaveFocus());
  });

  it("the reveal request is one-shot: later edits never re-move focus or scroll", async () => {
    const user = userEvent.setup();
    const scrollSpy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    renderNotebook();
    await user.click(screen.getByRole("button", { name: "Chat cell" }));
    const prompt = await screen.findByRole("textbox", { name: /^prompt / });
    await waitFor(() => expect(prompt).toHaveFocus());
    const reveals = scrollSpy.mock.calls.length;

    // Typing updates the model snapshot (the effect's `cells` dep) but must
    // not re-trigger the consumed request.
    await user.type(prompt, "hello");
    expect(scrollSpy).toHaveBeenCalledTimes(reveals);

    // A second insert works again — and moves the caret to the NEW cell.
    await user.click(screen.getByRole("button", { name: "Text cell" }));
    const source = await screen.findByLabelText("markdown source");
    await waitFor(() => expect(source).toHaveFocus());
    expect(scrollSpy.mock.calls.length).toBeGreaterThan(reveals);
    scrollSpy.mockRestore();
  });
});
