// Dock context rail (change extract-dock-layout-into-ui-kit): tonal active
// state, capped badges folded into the accessible name, tooltip copy, drag
// reorder by callback, drag-out suppression, arrow-key navigation, and hover
// intents carrying the pointer type.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DockContextRail,
  DockContextRailItem,
  type DockRailItemDescriptor,
} from "../src/surfaces/dock/dock-context-rail";

const makeItem = (
  id: string,
  opts: Partial<DockRailItemDescriptor> = {},
): DockRailItemDescriptor => ({
  id,
  label: opts.label ?? id,
  description: opts.description ?? undefined,
  icon: <svg data-icon={id} />,
  currentZone: opts.currentZone ?? null,
  moveDestinations: opts.moveDestinations,
  badge: opts.badge ?? null,
});

/** jsdom lays out nothing; give the sortable nodes the vertical stack dnd-kit's
 * collision detection needs (36px pitch). */
function stubItemRects(container: HTMLElement) {
  const items = [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
  ];
  items.forEach((el, i) => {
    el.getBoundingClientRect = () => new DOMRect(0, i * 36, 28, 28);
  });
  return items;
}

async function dragItemTo(
  items: HTMLElement[],
  fromIndex: number,
  toIndex: number,
) {
  const start = items[fromIndex];
  // MouseSensor listens on the owner document once the activator mousedown
  // passes its 8px activation distance; events target an element and bubble.
  const bubbleTarget = items[Math.max(fromIndex, toIndex)];
  fireEvent.mouseDown(start, {
    button: 0,
    clientX: 14,
    clientY: fromIndex * 36 + 14,
  });
  fireEvent.mouseMove(bubbleTarget, {
    clientX: 14,
    clientY: fromIndex * 36 + 24,
  });
  fireEvent.mouseMove(bubbleTarget, {
    clientX: 14,
    clientY: toIndex * 36 + 14,
  });
  fireEvent.mouseUp(bubbleTarget, {
    clientX: 14,
    clientY: toIndex * 36 + 14,
  });
  // dnd-kit suppresses the click that follows a completed drag for ~200ms.
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/** The horizontal (narrow-mode) twin: same drag, along the x axis. */
async function dragItemToHorizontal(
  items: HTMLElement[],
  fromIndex: number,
  toIndex: number,
) {
  const start = items[fromIndex];
  const bubbleTarget = items[Math.max(fromIndex, toIndex)];
  fireEvent.mouseDown(start, {
    button: 0,
    clientX: fromIndex * 36 + 14,
    clientY: 14,
  });
  fireEvent.mouseMove(bubbleTarget, {
    clientX: fromIndex * 36 + 24,
    clientY: 14,
  });
  fireEvent.mouseMove(bubbleTarget, {
    clientX: toIndex * 36 + 14,
    clientY: 14,
  });
  fireEvent.mouseUp(bubbleTarget, {
    clientX: toIndex * 36 + 14,
    clientY: 14,
  });
  await new Promise((resolve) => setTimeout(resolve, 250));
}

describe("DockContextRailItem", () => {
  it("lights a lit item tonally and reports the pressed state", () => {
    const { container } = render(
      <DockContextRailItem
        item={makeItem("git")}
        isActive
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.className).toContain("ttyd-context-rail__item--active");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("git");
  });

  it("covers an inactive item quietly", () => {
    const { container } = render(
      <DockContextRailItem
        item={makeItem("files")}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.className).not.toContain("--active");
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("caps a large badge at 99+ and folds the real count into its name", () => {
    const { container } = render(
      <DockContextRailItem
        item={makeItem("git", {
          badge: {
            count: 120,
            ariaLabel: "Git, 120 changed files",
            description: "120 changed files",
          },
        })}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Git, 120 changed files");
    const badge = button.querySelector(".ttyd-context-rail__badge");
    expect(badge?.textContent).toBe("99+");
    expect(badge?.getAttribute("aria-hidden")).toBe("true");
  });

  it("leaves the badge off once the count is zero", () => {
    const { container } = render(
      <DockContextRailItem
        item={makeItem("git", {
          badge: { count: 0, ariaLabel: "Git", description: "none" },
        })}
        isActive={false}
        onSelect={() => {}}
      />,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.querySelector(".ttyd-context-rail__badge")).toBeNull();
    expect(button.getAttribute("aria-label")).toBe("Git");
  });
});

describe("the rail's move menu", () => {
  async function openMenu(item: DockRailItemDescriptor) {
    const onMoveToZone = vi.fn();
    const onMoveToLeftRail = vi.fn();
    render(
      <DockContextRail
        items={[item]}
        litIds={new Set()}
        onToggle={() => {}}
        onMoveToZone={onMoveToZone}
        onMoveToLeftRail={onMoveToLeftRail}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: item.label }), {
      clientX: 10,
      clientY: 10,
    });
    const menu = await waitFor(() => {
      const el = document.querySelector('[data-slot="dropdown-menu-content"]');
      if (!el) throw new Error("context menu not open");
      return el as HTMLElement;
    });
    const clickEntry = (label: string) => {
      const entry = [...menu.querySelectorAll("div,button")]
        .filter((el) => el.textContent === label)
        .at(-1) as HTMLElement;
      fireEvent.click(entry);
    };
    return { menu, onMoveToZone, onMoveToLeftRail, clickEntry };
  }

  it("offers the left rail beside the zone moves and reports its own intent", async () => {
    const { menu, onMoveToLeftRail, onMoveToZone, clickEntry } = await openMenu(
      makeItem("info", {
        moveDestinations: ["right", "bottom", "left-rail"],
      }),
    );

    expect(menu.textContent).toContain("Move to right zone");
    expect(menu.textContent).toContain("Move to bottom zone");
    expect(menu.textContent).toContain("Move to left rail");

    clickEntry("Move to left rail");
    expect(onMoveToLeftRail).toHaveBeenCalledWith("info");
    expect(onMoveToZone).not.toHaveBeenCalled();
  });

  it("omits what the caller withholds", async () => {
    const { menu, clickEntry, onMoveToZone } = await openMenu(
      makeItem("info", { moveDestinations: ["right", "bottom"] }),
    );

    expect(menu.textContent).not.toContain("Move to left rail");
    clickEntry("Move to right zone");
    expect(onMoveToZone).toHaveBeenCalledWith("info", "right");
  });

  it("never offers the item's current zone", async () => {
    const { menu } = await openMenu(
      makeItem("info", {
        currentZone: "right",
        moveDestinations: ["right", "bottom", "left-rail"],
      }),
    );

    expect(menu.textContent).not.toContain("Move to right zone");
    expect(menu.textContent).toContain("Move to bottom zone");
  });

  it("offers no moves for an item that lists none", async () => {
    const { menu } = await openMenu(makeItem("info"));

    expect(menu.textContent).not.toContain("Move to");
  });
});

describe("DockContextRail", () => {
  const items = [
    makeItem("info", { description: "Session state and branch." }),
    makeItem("files", { description: "Browse the workspace." }),
    makeItem("git", {
      description: "Review changes.",
      badge: {
        count: 3,
        ariaLabel: "Git, 3 changed files",
        description: "3 changed files",
      },
    }),
  ];

  it("lights exactly the caller-lit ids", () => {
    render(
      <DockContextRail
        items={items}
        litIds={new Set(["files"])}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "files" }).className).toContain(
      "ttyd-context-rail__item--active",
    );
    expect(
      screen.getByRole("button", { name: "info" }).className,
    ).not.toContain("--active");
  });

  it("hover reveals label, description, and badge line in the tooltip", async () => {
    const user = userEvent.setup();
    render(
      <DockContextRail items={items} litIds={new Set()} onToggle={() => {}} />,
    );

    await user.hover(
      screen.getByRole("button", { name: "Git, 3 changed files" }),
    );
    const tip = await waitFor(() => {
      const el = document.querySelector('[data-slot="tooltip-content"]');
      if (!el) throw new Error("tooltip not open");
      return el as HTMLElement;
    });

    expect(tip.textContent).toContain("git");
    expect(tip.textContent).toContain("Review changes.");
    expect(tip.textContent).toContain("3 changed files");
  });

  it("reports a drag reorder through onReorderItem", async () => {
    const onReorderItem = vi.fn();
    const { container } = render(
      <DockContextRail
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
      />,
    );
    const domItems = stubItemRects(container);

    await dragItemTo(domItems, 0, 2);

    expect(onReorderItem).toHaveBeenCalledWith("info", "git");
  });

  it("a cancelled drag reports nothing", async () => {
    const onReorderItem = vi.fn();
    const onZoneDragCancel = vi.fn();
    const { container } = render(
      <DockContextRail
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
        onZoneDragCancel={onZoneDragCancel}
      />,
    );
    const domItems = stubItemRects(container);
    const start = domItems[0];

    fireEvent.mouseDown(start, { button: 0, clientX: 14, clientY: 14 });
    fireEvent.mouseMove(start, { clientX: 14, clientY: 24 });
    fireEvent.keyDown(document, { code: "Escape", key: "Escape" });

    expect(onZoneDragCancel).toHaveBeenCalled();
    expect(onReorderItem).not.toHaveBeenCalled();
  });

  it("suppresses a reorder when the zone-drag seam consumes the drop", async () => {
    const onReorderItem = vi.fn();
    const onZoneDragStart = vi.fn();
    const onZoneDragEnd = vi.fn(() => true);
    const { container } = render(
      <DockContextRail
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
        onZoneDragStart={onZoneDragStart}
        onZoneDragEnd={onZoneDragEnd}
      />,
    );
    const domItems = stubItemRects(container);

    await dragItemTo(domItems, 0, 2);

    expect(onZoneDragStart).toHaveBeenCalledWith(
      { id: "info", label: "info" },
      expect.any(Number),
    );
    expect(onReorderItem).not.toHaveBeenCalled();
  });

  it("arrow keys move focus with wrap at the ends", () => {
    render(
      <DockContextRail items={items} litIds={new Set()} onToggle={() => {}} />,
    );
    const buttons = ["info", "files", "Git, 3 changed files"].map((name) =>
      screen.getByRole("button", { name }),
    );
    const toolbar = screen.getByRole("toolbar");

    buttons[0].focus();
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[2]);
    fireEvent.keyDown(toolbar, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(toolbar, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[2]);
  });

  it("narrow mode turns the strip horizontal and flips the toolbar flow", () => {
    const { container } = render(
      <DockContextRail
        narrow
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
      />,
    );
    expect(container.querySelector(".ttyd-context-rail--narrow")).toBeTruthy();
    const toolbar = screen.getByRole("toolbar");
    expect(toolbar.getAttribute("aria-orientation")).toBe("horizontal");

    const buttons = ["info", "files", "Git, 3 changed files"].map((name) =>
      screen.getByRole("button", { name }),
    );
    buttons[0].focus();
    fireEvent.keyDown(toolbar, { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[1]);
    fireEvent.keyDown(toolbar, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(toolbar, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(buttons[2]);
  });

  it("narrow mode opens tooltips upward", async () => {
    const user = userEvent.setup();
    render(
      <DockContextRail
        narrow
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
      />,
    );

    await user.hover(
      screen.getByRole("button", { name: "Git, 3 changed files" }),
    );
    const tip = await waitFor(() => {
      const el = document.querySelector('[data-slot="tooltip-content"]');
      if (!el) throw new Error("tooltip not open");
      return el as HTMLElement;
    });

    expect(tip.getAttribute("data-side")).toBe("top");
  });

  it("a narrow drag reorders along the row", async () => {
    const onReorderItem = vi.fn();
    const { container } = render(
      <DockContextRail
        narrow
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
      />,
    );
    // jsdom lays out nothing; give the sortable nodes the horizontal row the
    // narrow rail's collision detection needs (36px pitch).
    const domItems = [
      ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
    ];
    domItems.forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(i * 36, 0, 28, 28);
    });

    await dragItemToHorizontal(domItems, 0, 2);

    expect(onReorderItem).toHaveBeenCalledWith("info", "git");
  });

  it("narrow mode reports the strip's top edge as the zone-drag boundary", async () => {
    const onZoneDragStart = vi.fn();
    const onZoneDragEnd = vi.fn(() => true);
    const { container } = render(
      <DockContextRail
        narrow
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onZoneDragStart={onZoneDragStart}
        onZoneDragEnd={onZoneDragEnd}
      />,
    );
    const nav = container.querySelector(".ttyd-context-rail") as HTMLElement;
    nav.getBoundingClientRect = () => new DOMRect(0, 480, 600, 44);
    const domItems = [
      ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
    ];
    domItems.forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(i * 36, 500, 28, 28);
    });

    await dragItemToHorizontal(domItems, 0, 2);

    expect(onZoneDragStart).toHaveBeenCalledWith(
      { id: "info", label: "info" },
      480,
    );
  });

  it("reports the pointer type on hover and a leave intent on exit", () => {
    const onHoverItem = vi.fn();
    const onLeaveItems = vi.fn();
    render(
      <DockContextRail
        items={items}
        litIds={new Set()}
        onToggle={() => {}}
        onHoverItem={onHoverItem}
        onLeaveItems={onLeaveItems}
      />,
    );
    const info = screen.getByRole("button", { name: "info" });

    fireEvent.pointerEnter(info, { pointerType: "mouse" });
    expect(onHoverItem).toHaveBeenCalledWith("info", "mouse");

    fireEvent.pointerLeave(info);
    expect(onLeaveItems).toHaveBeenCalled();
  });

  it("reads a touch press as a selection, carrying the touch pointer type", () => {
    const onHoverItem = vi.fn();
    const onToggle = vi.fn();
    render(
      <DockContextRail
        items={items}
        litIds={new Set()}
        onToggle={onToggle}
        onHoverItem={onHoverItem}
      />,
    );
    const info = screen.getByRole("button", { name: "info" });

    fireEvent.pointerEnter(info, { pointerType: "touch" });
    expect(onHoverItem).toHaveBeenLastCalledWith("info", "touch");

    // A tap selects rather than merely hovering.
    fireEvent.click(info);
    expect(onToggle).toHaveBeenCalledWith("info");
  });
});
