/**
 * OutlinePanel + AttentionBadge RTL tests (UIUX.md §5.4, §5.6, §6, §7).
 *
 * The rail is driven by the REAL model + controller pipeline (fixtures feed the
 * header trees), but navigation anchors are injected into the DOM here so the
 * tests do not depend on the tab-strip's DOM internals. Selection assertions go
 * through a probe reading the SAME useNotebookUI() store the tab strip writes.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import {
  NotebookContextProvider,
  useNotebookUI,
} from "../../src/controllers/NotebookProvider";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { NotebookModel } from "../../src/models/NotebookModel";
import { cellAnchorId, runBlockAnchorId } from "../../src/models/outline";
import { AttentionBadge } from "../../src/views/AttentionBadge";
import { OutlinePanel } from "../../src/views/OutlinePanel";
import { type FixtureKey, fixtureBytes } from "../helpers/fixtures";

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

function replay(
  model: NotebookModel,
  cellId: string,
  runId: string,
  key: FixtureKey,
  startedAt?: string,
): void {
  model.beginRun(cellId, runId, startedAt !== undefined ? { startedAt } : {});
  const adapter = new DshHeadlessAdapter();
  model.applyEvents(runId, [
    ...adapter.normalize(fixtureBytes(key)),
    ...adapter.end(),
  ]);
  model.flushNow();
}

function renderRail(model: NotebookModel, collapseCellId?: string) {
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  return render(
    <NotebookContextProvider controller={controller}>
      <OutlinePanel />
      <UiProbe />
      {collapseCellId !== undefined ? (
        <CollapseAction cellId={collapseCellId} />
      ) : null}
    </NotebookContextProvider>,
  );
}

/** Reads the view-local store the tab strip and the rail share. */
function UiProbe() {
  const { selectedRunByCell, collapsedByCell } = useNotebookUI();
  return (
    <div
      data-testid="ui-probe"
      data-selected={JSON.stringify(selectedRunByCell)}
      data-collapsed={JSON.stringify(collapsedByCell)}
    />
  );
}

function CollapseAction({ cellId }: { cellId: string }) {
  const { setCollapsed } = useNotebookUI();
  return (
    <button type="button" onClick={() => setCollapsed(cellId, true)}>
      collapse block
    </button>
  );
}

const appended: HTMLElement[] = [];

/** Inject a navigation target so scroll behaviour is tested without the tab DOM. */
function addAnchor(id: string): HTMLElement {
  const element = document.createElement("div");
  element.id = id;
  document.body.append(element);
  appended.push(element);
  return element;
}

function selection(): Record<string, string> {
  return JSON.parse(
    screen.getByTestId("ui-probe").dataset.selected ?? "{}",
  ) as Record<string, string>;
}

function collapsed(): Record<string, boolean> {
  return JSON.parse(
    screen.getByTestId("ui-probe").dataset.collapsed ?? "{}",
  ) as Record<string, boolean>;
}

afterEach(() => {
  for (const element of appended.splice(0)) element.remove();
  vi.restoreAllMocks();
});

describe("OutlinePanel — the document map (§5.6)", () => {
  it("renders cell → run → header tree in document order with outcome labels", () => {
    const model = new NotebookModel();
    const cellA = model.insertAgentCell({
      prompt: "# Research plan\nbody text",
    });
    replay(model, cellA, "a1", "successTools");
    const cellB = model.insertAgentCell({ prompt: "second" });
    replay(model, cellB, "b1", "errorAuth");

    renderRail(model);
    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const items = within(nav).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-outline-kind"))).toEqual(
      ["cell", "run", "agent", "tool", "tool", "cell", "run", "agent"],
    );
    expect(
      items.map((item) => item.getAttribute("data-outline-level")),
    ).toEqual(["1", "2", "3", "4", "4", "1", "2", "3"]);
    // cell labels are the prompt's first meaningful line, `#` stripped
    expect(items[0]?.textContent).toBe("Research plan");
    expect(items[5]?.textContent).toBe("second");
    expect(
      within(nav).getByRole("button", { name: "Go to Research plan" }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: "Go to run 1, done" }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: "Go to run 1, failed" }),
    ).toBeInTheDocument();
    // every status carries a word plus a chip (§7.2 — never color alone)
    const done = within(nav).getByRole("button", { name: "Go to run 1, done" });
    expect(done.querySelector(".xk-outline-outcome")?.textContent).toBe("done");
    const failed = within(nav).getByRole("button", {
      name: "Go to run 1, failed",
    });
    expect(
      failed.querySelector(".xk-outline-outcome")?.getAttribute("data-outcome"),
    ).toBe("failed");
    // tool entries keep their status pill
    const bash = within(nav).getByRole("button", { name: "Go to tool: bash" });
    expect(bash.textContent).toContain("error");
  });

  it("clicking a run entry selects that tab, expands the block, then scrolls", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "pick a run" });
    replay(model, cellId, "r1", "successSimple");
    replay(model, cellId, "r2", "successTools");
    addAnchor(runBlockAnchorId(cellId));
    renderRail(model, cellId);

    const scrolled: Element[] = [];
    const spy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element) {
        scrolled.push(this);
      });

    await user.click(screen.getByRole("button", { name: "collapse block" }));
    expect(collapsed()).toEqual({ [cellId]: true });

    await user.click(screen.getByRole("button", { name: "Go to run 1, done" }));
    // selection is what the tab strip reads (same store)
    expect(selection()).toEqual({ [cellId]: "r1" });
    expect(collapsed()).toEqual({}); // §5.6: clicking an entry expands the block
    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]?.id).toBe(runBlockAnchorId(cellId));

    await user.click(screen.getByRole("button", { name: "Go to run 2, done" }));
    expect(selection()).toEqual({ [cellId]: "r2" });
    await waitFor(() => expect(scrolled).toHaveLength(2));
    spy.mockRestore();
  });

  it("clicking a header-tree entry selects its run tab first, then scrolls to its anchor", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "two runs" });
    replay(model, cellId, "r1", "successTools"); // has tool: bash
    replay(model, cellId, "r2", "successSimple");
    const toolAnchor = addAnchor("h-tool-toolu_e908160e1c4e46c2b09f77f2");
    renderRail(model);

    const scrolled: Element[] = [];
    const spy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element) {
        scrolled.push(this);
      });

    // defaults to the newest run (r2); the r1 tool entry switches the tab first
    expect(selection()).toEqual({});
    await user.click(screen.getByRole("button", { name: "Go to tool: bash" }));
    expect(selection()).toEqual({ [cellId]: "r1" });
    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]).toBe(toolAnchor);
    spy.mockRestore();
  });

  it("marks the active run's entries (explicit selection, newest as fallback)", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "active markers" });
    replay(model, cellId, "r1", "successSimple");
    replay(model, cellId, "r2", "successSimple");
    renderRail(model);

    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const itemsOf = (runId: string): HTMLElement[] =>
      Array.from(
        nav.querySelectorAll<HTMLElement>(`[data-outline-run="${runId}"]`),
      );
    // no explicit selection yet → the newest run is active
    expect(itemsOf("r2").length).toBeGreaterThan(0);
    expect(itemsOf("r2").every((item) => item.dataset.active === "true")).toBe(
      true,
    );
    expect(itemsOf("r1").every((item) => item.dataset.active !== "true")).toBe(
      true,
    );
    expect(
      within(nav)
        .getByRole("button", { name: "Go to run 2, done" })
        .getAttribute("aria-current"),
    ).toBe("true");

    await user.click(
      within(nav).getByRole("button", { name: "Go to run 1, done" }),
    );
    expect(selection()).toEqual({ [cellId]: "r1" });
    expect(itemsOf("r1").every((item) => item.dataset.active === "true")).toBe(
      true,
    );
    expect(itemsOf("r2").every((item) => item.dataset.active !== "true")).toBe(
      true,
    );
  });

  it("marks a run waiting on the user with an amber dot on the run and cell entries", async () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "blocked" });
    model.beginRun(cellId, "r1", {
      startedAt: new Date(Date.now() - TWO_HOURS_MS).toISOString(),
    });
    model.applyEvents("r1", [
      { type: "permission-request", requestId: "p1", tool: "write_file" },
    ]);
    model.flushNow();
    renderRail(model);

    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const runItem = nav.querySelector<HTMLElement>(
      '[data-outline-kind="run"][data-outline-run="r1"]',
    );
    const cellItem = nav.querySelector<HTMLElement>(
      '[data-outline-kind="cell"]',
    );
    expect(runItem?.dataset.outlineWaiting).toBe("true");
    expect(cellItem?.dataset.outlineWaiting).toBe("true");
    expect(runItem?.querySelector(".xk-outline-waiting-dot")).not.toBeNull();
    expect(cellItem?.querySelector(".xk-outline-waiting-dot")).not.toBeNull();
    const runButton = within(runItem as HTMLElement).getByRole("button");
    expect(runButton).toHaveAccessibleName(
      "Go to run 1, running, waiting for you",
    );
    expect(runButton.getAttribute("title")).toContain("waiting for you");

    act(() => model.resolvePermission("r1", "p1", "allow-once"));
    await waitFor(() => {
      const item = nav.querySelector<HTMLElement>(
        '[data-outline-kind="run"][data-outline-run="r1"]',
      );
      expect(item?.dataset.outlineWaiting).toBeUndefined();
    });
    expect(nav.querySelector(".xk-outline-waiting-dot")).toBeNull();
  });

  it("shows the run's relative time in the title and hover meta (muted)", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "timed" });
    model.beginRun(cellId, "r1", {
      startedAt: new Date(Date.now() - TWO_HOURS_MS).toISOString(),
    });
    renderRail(model);
    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const button = within(nav).getByRole("button", {
      name: "Go to run 1, running",
    });
    expect(button.getAttribute("title")).toContain("2h ago");
    expect(button.querySelector(".xk-outline-time")?.textContent).toBe(
      "2h ago",
    );
  });

  it("keeps the empty state to one muted sentence and lists no entries", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "not run yet" });
    addAnchor(cellAnchorId(cellId));
    renderRail(model);
    const nav = screen.getByRole("navigation", { name: "Output outline" });
    expect(within(nav).queryAllByRole("listitem")).toHaveLength(0);
    expect(within(nav).getByText("No output yet")).toBeInTheDocument();
  });

  it("clicking a cell entry scrolls to the cell anchor without changing selection", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "cell scroll" });
    replay(model, cellId, "r1", "successSimple");
    addAnchor(cellAnchorId(cellId));
    renderRail(model);

    const scrolled: Element[] = [];
    const spy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(function (this: Element) {
        scrolled.push(this);
      });
    await user.click(screen.getByRole("button", { name: "Go to cell scroll" }));
    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]?.id).toBe(cellAnchorId(cellId));
    expect(selection()).toEqual({}); // navigating the cell is not a tab choice
    spy.mockRestore();
  });

  it("renders focusable buttons in document order without a focus trap", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "keyboard" });
    replay(model, cellId, "r1", "successTools");
    renderRail(model);
    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(5); // cell + run + agent + 2 tools
    for (const button of buttons)
      expect(button).not.toHaveAttribute("tabindex", "-1");
    await user.tab();
    expect(document.activeElement).toBe(buttons[0]);
    await user.tab();
    expect(document.activeElement).toBe(buttons[1]);
  });
});

// ------------------------------------------------ attention badge (§5.4/§7.5)

function renderBadge(model: NotebookModel) {
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  return render(
    <NotebookContextProvider controller={controller}>
      <AttentionBadge />
    </NotebookContextProvider>,
  );
}

function beginWaitingRun(model: NotebookModel): string {
  const cellId = model.insertAgentCell({ prompt: "blocked" });
  model.beginRun(cellId, "r1", { startedAt: new Date().toISOString() });
  model.applyEvents("r1", [
    { type: "permission-request", requestId: "p1", tool: "write_file" },
  ]);
  model.flushNow();
  return cellId;
}

class OffscreenIntersectionObserver {
  #callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.#callback = callback;
  }
  observe(target: Element): void {
    this.#callback(
      [
        {
          target,
          isIntersecting: false,
          intersectionRatio: 0,
        } as IntersectionObserverEntry,
      ],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

describe("AttentionBadge — live region + off-screen affordance (§5.4, §7.5)", () => {
  it("announces waiting and finished once per transition, never per chunk", async () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "blocked" });
    model.beginRun(cellId, "r1");
    renderBadge(model);
    expect(screen.getByRole("status").textContent).toBe("");

    act(() => {
      model.applyEvents("r1", [
        { type: "permission-request", requestId: "p1", tool: "write_file" },
      ]);
      model.flushNow();
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Run waiting for you",
      ),
    );

    // chunks keep streaming while blocked: the polite region must not chatter
    act(() => {
      model.applyEvents("r1", [
        { type: "message-chunk", kind: "text", text: "more output" },
      ]);
      model.flushNow();
    });
    expect(screen.getByRole("status")).toHaveTextContent("Run waiting for you");

    act(() => {
      model.applyEvents("r1", [{ type: "run-end", status: "completed" }]);
      model.flushNow();
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Run finished"),
    );
  });

  it("appears only off-screen with a factual label, and scrolls the cell to centre", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel();
    const cellId = beginWaitingRun(model);
    const cellElement = document.createElement("div");
    cellElement.dataset.cellId = cellId;
    document.body.append(cellElement);
    appended.push(cellElement);

    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver =
      OffscreenIntersectionObserver as unknown as typeof IntersectionObserver;
    try {
      renderBadge(model);
      const badge = await screen.findByRole("button", {
        name: "Go to the run waiting for you",
      });
      expect(badge).toHaveTextContent("1 waiting for you");
      expect(document.querySelectorAll(".xk-attention-badge")).toHaveLength(1);

      const scrolled: Element[] = [];
      const scrollOptions: ScrollIntoViewOptions[] = [];
      const spy = vi
        .spyOn(Element.prototype, "scrollIntoView")
        .mockImplementation(function (
          this: Element,
          options?: boolean | ScrollIntoViewOptions,
        ) {
          scrolled.push(this);
          if (options !== undefined && typeof options === "object")
            scrollOptions.push(options);
        });
      await user.click(badge);
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]).toBe(cellElement);
      expect(scrollOptions[0]).toMatchObject({
        behavior: "smooth",
        block: "center",
      });
      spy.mockRestore();
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });
});
