// SectionedPanel (VSCode multi-collapse sections in a single panel): the DOM
// contracts named in the surface's grammar — the header row's title and "…"
// show/hide menu, stacked section headers toggle, expanded sections split the
// panel by weight, and the sash between two sections rebalances their shares
// zero-sum (pointer, keys, reset).
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import {
  SectionedPanel,
  SectionedPanelSection,
} from "../src/surfaces/sectioned-panel";

interface SetupOptions {
  weights?: Record<string, number>;
  onWeightsChange?: (weights: Record<string, number>) => void;
  outlineDefaultOpen?: boolean;
  workspaceDefaultOpen?: boolean;
}

// Sections as a mapped array: sashes are interleaved between the panel's
// direct children, and an array flattens into them (a fragment would not).
function sections({
  outlineDefaultOpen = true,
  workspaceDefaultOpen = true,
}: SetupOptions) {
  return [
    <SectionedPanelSection
      key="editors"
      id="editors"
      title="Open Editors"
      badge={2}
      actions={
        <button type="button" aria-label="Refresh editors">
          r
        </button>
      }
    >
      <p>editors body</p>
    </SectionedPanelSection>,
    <SectionedPanelSection
      key="workspace"
      id="workspace"
      title="Workspace"
      weight={3}
      defaultOpen={workspaceDefaultOpen}
    >
      <p>workspace body</p>
    </SectionedPanelSection>,
    <SectionedPanelSection
      key="outline"
      id="outline"
      title="Outline"
      defaultOpen={outlineDefaultOpen}
    >
      <p>outline body</p>
    </SectionedPanelSection>,
  ];
}

function setup(options: SetupOptions = {}) {
  return render(
    <SectionedPanel
      weights={options.weights}
      onWeightsChange={options.onWeightsChange}
    >
      {sections(options)}
    </SectionedPanel>,
  );
}

const section = (id: string) =>
  document.querySelector<HTMLElement>(`[data-section-id="${id}"]`)!;
const sashes = () => screen.getAllByRole("separator");

/** jsdom has no layout: the sash math reads section heights off rects. */
function stubHeights(heights: Record<string, number>) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height =
        (this.dataset?.sectionId && heights[this.dataset.sectionId]) ?? 0;
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 240,
        bottom: height,
        width: 240,
        height,
        toJSON: () => ({}),
      } as DOMRect;
    },
  );
}

/** jsdom has no pointer capture either; stub it on the sash being dragged. */
function stubCapture(element: HTMLElement) {
  Object.assign(element, {
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => false,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SectionedPanel sections", () => {
  it("renders every section header as a heading with a toggle, expanded by default", () => {
    setup();

    // The badge joins its section's accessible name (like VSCode's),
    // so header buttons are addressed by the title alone.
    for (const name of [/Open Editors/, /^Workspace$/, /^Outline$/]) {
      const trigger = screen.getByRole("button", { name });
      expect(trigger).toHaveAttribute("aria-expanded", "true");
    }
    expect(screen.getByRole("heading", { name: "Workspace" })).toBeTruthy();
    expect(screen.getByText("workspace body")).toBeInTheDocument();
    // One sash between each two sections, and no more.
    expect(sashes()).toHaveLength(2);
  });

  it("toggles a section through its header button", async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.queryByText("workspace body")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workspace" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(section("workspace")).not.toHaveAttribute("data-open");
    // A collapsed section is its header only: it stops sharing the height.
    expect(section("workspace").className).toContain("flex-none");

    await user.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.getByText("workspace body")).toBeInTheDocument();
  });

  it("stays collapsed when defaultOpen is false, and reports the rest expanded", () => {
    setup({ outlineDefaultOpen: false });

    expect(screen.queryByText("outline body")).not.toBeInTheDocument();
    expect(section("outline")).not.toHaveAttribute("data-open");
    expect(section("editors")).toHaveAttribute("data-open");
  });

  it("reserves the scrollbar gutter on the stack and on every body", () => {
    setup();

    // Both the stack and each section's body scroller cross their overflow
    // threshold as sections toggle. An unreserved gutter appears one frame
    // after the layout commit, which slides the panel sideways — reserve it
    // up front so the toggle never shifts content.
    const panel = document.querySelector('[data-slot="sectioned-panel"]')!;
    const stack = panel.querySelector(":scope > .overlay-scrollbar-wrapper")!;
    expect(stack.classList).toContain(
      "overlay-scrollbar-wrapper--stable-gutter",
    );

    for (const id of ["editors", "workspace", "outline"]) {
      const body = section(id).querySelector(
        '[data-slot="sectioned-panel-section-content"] > .overlay-scrollbar-wrapper',
      )!;
      expect(body.classList, id).toContain(
        "overlay-scrollbar-wrapper--stable-gutter",
      );
    }
  });

  it("toggles in one commit: the body carries no transition", async () => {
    const user = userEvent.setup();
    setup();

    // Base UI keeps a transitioned panel mounted until the transition ends.
    // A collapsed section is `flex-none`, so the still-mounted body would
    // size it to the body's content height and shove the whole stack around
    // before snapping back — the flicker this guards against.
    const body = section("workspace").querySelector(
      '[data-slot="sectioned-panel-section-content"]',
    )!;
    expect(body.className).not.toMatch(/transition|opacity-0/);

    await user.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.queryByText("workspace body")).not.toBeInTheDocument();
  });

  it("renders badge and hover actions; actions are not part of the toggle", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <SectionedPanel>
        <SectionedPanelSection
          id="a"
          title="Alpha"
          badge={4}
          actions={
            <button type="button" aria-label="Alpha actions">
              …
            </button>
          }
          onOpenChange={onOpenChange}
        >
          <p>alpha body</p>
        </SectionedPanelSection>
      </SectionedPanel>,
    );

    expect(screen.getByText("4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Alpha actions" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("alpha body")).toBeInTheDocument();
  });

  it("splits the panel height by weight: default 1, `weight` tunes the share", () => {
    setup();

    expect(section("editors").style.flexGrow).toBe("1");
    expect(section("workspace").style.flexGrow).toBe("3");
  });

  it("honors controlled weights over a section's own weight", () => {
    setup({ weights: { workspace: 5 } });

    expect(section("workspace").style.flexGrow).toBe("5");
    expect(section("editors").style.flexGrow).toBe("1");
  });

  it("labels the sash from the kit strings, overridable through the provider", () => {
    const { unmount } = setup();
    expect(sashes()[0]!.getAttribute("aria-label")).toBe("Resize section");
    unmount();

    render(
      <UiKitProvider strings={{ resizeSection: "Größe ändern" }}>
        <SectionedPanel>{sections({})}</SectionedPanel>
      </UiKitProvider>,
    );
    expect(sashes()[0]!.getAttribute("aria-label")).toBe("Größe ändern");
  });

  it("colors the sash line with the border token at rest and the info blue on hover", () => {
    setup();

    // VSCode's sash is the border colour at rest (sash.hoverBorder only shows
    // on hover); the kit takes its blue from the info status token so themes
    // retint it.
    const line = sashes()[0]!.querySelector("div")!;
    expect(line.className).toContain("bg-[var(--border)]");
    expect(line.className).toContain(
      "group-hover/section-sash:bg-[var(--status-info)]",
    );
    expect(line.className).toContain(
      "group-focus-visible/section-sash:bg-[var(--status-info)]",
    );
    expect(line.className).toContain(
      "group-data-[dragging]/section-sash:bg-[var(--status-info)]",
    );
    expect(line.className).not.toContain("bg-transparent");
  });
});

describe("SectionedPanel header and views menu", () => {
  it("renders the 36px header row with the panel title", () => {
    render(<SectionedPanel title="Explorer">{sections({})}</SectionedPanel>);

    const header = document.querySelector<HTMLElement>(
      '[data-slot="sectioned-panel-header"]',
    )!;
    expect(header.className).toContain("h-9");
    expect(
      within(header).getByRole("heading", { name: "Explorer" }),
    ).toBeInTheDocument();
  });

  it('shows one "…" menu for more than one section, and none for a single section', () => {
    const { unmount } = setup();
    expect(
      screen.getByRole("button", { name: "Show or hide views" }),
    ).toBeInTheDocument();
    unmount();

    // The sidebar toolbar rule: the "…" button exists to show and hide views,
    // so a single-view panel drops it entirely.
    render(
      <SectionedPanel title="Outline">
        <SectionedPanelSection id="outline" title="Outline">
          <p>outline body</p>
        </SectionedPanelSection>
      </SectionedPanel>,
    );
    expect(
      screen.queryByRole("button", { name: "Show or hide views" }),
    ).toBeNull();
  });

  it("lists every view as a checkbox item and toggles the one clicked", async () => {
    const user = userEvent.setup();
    const onHiddenSectionsChange = vi.fn();
    render(
      <SectionedPanel onHiddenSectionsChange={onHiddenSectionsChange}>
        {sections({})}
      </SectionedPanel>,
    );

    await user.click(
      screen.getByRole("button", { name: "Show or hide views" }),
    );
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(3);

    const workspaceItem = within(menu).getByRole("menuitemcheckbox", {
      name: "Workspace",
    });
    expect(workspaceItem).toHaveAttribute("aria-checked", "true");

    await user.click(workspaceItem);
    expect(onHiddenSectionsChange).toHaveBeenLastCalledWith(["workspace"]);
    expect(screen.queryByText("workspace body")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    // The hidden view leaves the stack with its sash, and the menu stays open
    // (still listing every view) so several can be toggled in a row.
    expect(sashes()).toHaveLength(1);
    expect(
      within(menu).getByRole("menuitemcheckbox", { name: "Workspace" }),
    ).toHaveAttribute("aria-checked", "false");

    await user.click(
      within(menu).getByRole("menuitemcheckbox", { name: "Workspace" }),
    );
    expect(onHiddenSectionsChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("workspace body")).toBeInTheDocument();
  });

  it("honors a controlled hidden list and keeps the menu reachable", async () => {
    const user = userEvent.setup();
    const onHiddenSectionsChange = vi.fn();
    render(
      <SectionedPanel
        hiddenSections={["outline"]}
        onHiddenSectionsChange={onHiddenSectionsChange}
      >
        {sections({})}
      </SectionedPanel>,
    );

    expect(screen.queryByText("outline body")).not.toBeInTheDocument();
    expect(sashes()).toHaveLength(1);

    await user.click(
      screen.getByRole("button", { name: "Show or hide views" }),
    );
    const menu = await screen.findByRole("menu");
    const outlineItem = within(menu).getByRole("menuitemcheckbox", {
      name: "Outline",
    });
    expect(outlineItem).toHaveAttribute("aria-checked", "false");

    await user.click(outlineItem);
    expect(onHiddenSectionsChange).toHaveBeenCalledWith([]);
    // Controlled: the parent still owns the list, so the view stays hidden.
    expect(screen.queryByText("outline body")).not.toBeInTheDocument();
  });

  it("can turn the views menu off", () => {
    render(
      <SectionedPanel showSectionMenu={false}>{sections({})}</SectionedPanel>,
    );

    // Nothing else fills the header, so the panel opens straight into the
    // stack rather than leaving an empty 36px bar.
    expect(
      document.querySelector('[data-slot="sectioned-panel-header"]'),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Show or hide views" }),
    ).toBeNull();
  });
});

describe("SectionedPanel sashes", () => {
  it("dragging a sash rebalances the pair zero-sum and reports every section", () => {
    const onWeightsChange = vi.fn();
    setup({ onWeightsChange });
    stubHeights({ editors: 100, workspace: 300, outline: 200 });
    const sash = sashes()[0]!;
    stubCapture(sash);

    fireEvent.pointerDown(sash, { pointerId: 7, clientY: 100, button: 0 });
    fireEvent.pointerMove(sash, { pointerId: 7, clientY: 140 });
    fireEvent.pointerUp(sash, { pointerId: 7, clientY: 140 });

    // pair: editors (100px, w1) + workspace (300px, w3); +40px to editors
    // makes 140/400 of the pair: w 1.4 vs 2.6 — the pair total keeps 4.
    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 1.4,
      workspace: 2.6,
      outline: 1,
    });
    expect(section("editors").style.flexGrow).toBe("1.4");
    expect(section("workspace").style.flexGrow).toBe("2.6");
    expect(section("outline").style.flexGrow).toBe("1");
    expect(sash).toHaveAttribute("aria-valuenow", "35");
  });

  it("clamps the drag at the sections' minimum height", () => {
    const onWeightsChange = vi.fn();
    setup({ onWeightsChange });
    stubHeights({ editors: 100, workspace: 300, outline: 200 });
    const sash = sashes()[0]!;
    stubCapture(sash);

    fireEvent.pointerDown(sash, { pointerId: 7, clientY: 100, button: 0 });
    fireEvent.pointerMove(sash, { pointerId: 7, clientY: 1000 });

    // editors may not pass 400 - 56 = 344px of the pair: w 3.44 vs 0.56.
    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 3.44,
      workspace: 0.56,
      outline: 1,
    });
  });

  it("arrow keys move the boundary by a fixed step, Enter resets the pair", () => {
    const onWeightsChange = vi.fn();
    setup({ onWeightsChange });
    stubHeights({ editors: 100, workspace: 300, outline: 200 });
    const sash = sashes()[0]!;

    fireEvent.keyDown(sash, { key: "ArrowDown" });
    // 100 + 16 = 116px of 400 → w 1.16.
    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 1.16,
      workspace: 2.84,
      outline: 1,
    });

    fireEvent.keyDown(sash, { key: "ArrowUp" });
    fireEvent.keyDown(sash, { key: "Enter" });
    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 1,
      workspace: 3,
      outline: 1,
    });
    expect(section("editors").style.flexGrow).toBe("1");
    expect(section("workspace").style.flexGrow).toBe("3");
  });

  it("double-click resets the pair to its initial weights", () => {
    const onWeightsChange = vi.fn();
    setup({ onWeightsChange });
    stubHeights({ editors: 100, workspace: 300, outline: 200 });
    const sash = sashes()[0]!;
    stubCapture(sash);

    fireEvent.pointerDown(sash, { pointerId: 7, clientY: 100, button: 0 });
    fireEvent.pointerMove(sash, { pointerId: 7, clientY: 160 });
    fireEvent.pointerUp(sash, { pointerId: 7, clientY: 160 });
    fireEvent.doubleClick(sash);

    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 1,
      workspace: 3,
      outline: 1,
    });
  });

  it("acts on the expanded pair around it, skipping collapsed sections between them", () => {
    const onWeightsChange = vi.fn();
    setup({ onWeightsChange, workspaceDefaultOpen: false });
    stubHeights({ editors: 100, outline: 300 });
    // The middle sash sits between the collapsed workspace header and the
    // expanded outline; the pair it moves is the two expanded sections.
    const sash = sashes()[1]!;
    stubCapture(sash);

    fireEvent.pointerDown(sash, { pointerId: 7, clientY: 100, button: 0 });
    fireEvent.pointerMove(sash, { pointerId: 7, clientY: 150 });

    // pair: editors (100px, w1) + outline (300px, w1); +50px to editors
    // makes 150/400 of the pair: w 0.75 vs 1.25 — the pair total keeps 2.
    expect(onWeightsChange).toHaveBeenLastCalledWith({
      editors: 0.75,
      workspace: 3,
      outline: 1.25,
    });
  });
});
