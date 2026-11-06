// DockTabs (change extract-dock-layout-into-ui-kit): a host's mixed
// tab strip — sortable chrome, activate/close/move intents, the host-move
// menu, and the empty-zone/center chrome split — all controlled props in,
// callbacks out.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type DockTab, DockTabs } from "../src/surfaces/dock/dock-tabs";

const tabs: DockTab[] = [
  { key: "editor::src/a.ts", label: "a.ts" },
  { key: "terminal::s1", label: "s1" },
  { key: "editor::docs/note.md", label: "note.md" },
];

function renderRow(overrides: Partial<Parameters<typeof DockTabs>[0]> = {}) {
  const props = {
    host: "right" as const,
    tabs,
    activeKey: "terminal::s1",
    onActivate: vi.fn(),
    onClose: vi.fn(),
    onReorder: vi.fn(),
    onMoveToHost: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<DockTabs {...props} />) };
}

const tabEl = (key: string) =>
  document.querySelector<HTMLElement>(`[data-zone-tab='${key}']`)!;

describe("DockTabs", () => {
  it("renders every tab's key, label, and close control", () => {
    renderRow();
    for (const tab of tabs) {
      const el = tabEl(tab.key);
      expect(el).not.toBeNull();
      expect(el.textContent).toContain(tab.label);
    }
    expect(screen.getByLabelText("Close s1")).not.toBeNull();
  });

  it("closing a tab reports its key", () => {
    const { props } = renderRow();
    fireEvent.click(screen.getByLabelText("Close s1"));
    expect(props.onClose).toHaveBeenCalledWith("terminal::s1");
  });

  it("activating a tab reports its key", () => {
    const { props } = renderRow();
    fireEvent.click(tabEl("editor::src/a.ts"));
    expect(props.onActivate).toHaveBeenCalledWith("editor::src/a.ts");
  });

  it("the move menu lists every host except the current one and reports the target", async () => {
    const { props } = renderRow();
    fireEvent.contextMenu(tabEl("editor::src/a.ts"), {
      clientX: 10,
      clientY: 10,
    });
    const menu = await waitFor(() => {
      const el = document.querySelector('[data-slot="dropdown-menu-content"]');
      if (!el) throw new Error("context menu not open");
      return el as HTMLElement;
    });
    expect(menu.textContent).toContain("Move to center");
    expect(menu.textContent).toContain("Move to floating zone");
    expect(menu.textContent).not.toContain("right zone");
    const item = [...menu.querySelectorAll("div,button")]
      .filter((el) => el.textContent === "Move to center")
      .at(-1)!;
    fireEvent.click(item);
    expect(props.onMoveToHost).toHaveBeenCalledWith(
      "editor::src/a.ts",
      "center",
    );
  });

  it("a zone hides when nothing is homed; the center keeps its bar", () => {
    const { container } = renderRow({ host: "left", tabs: [] });
    expect(container.querySelector('[data-zone-tabs="left"]')).toBeNull();

    renderRow({ host: "center", tabs: [] });
    expect(document.querySelector("[data-terminal-strip]")).not.toBeNull();
    expect(document.querySelector('[data-zone-tabs="center"]')).not.toBeNull();
  });

  it("renders the caller's icon and the center/zone chrome anchors", () => {
    const { container } = renderRow({
      host: "right",
      tabs: [
        {
          key: "editor::a.ts",
          label: "a.ts",
          icon: <img alt="glyph" src="/g.svg" />,
        },
      ],
    });
    expect(container.querySelector('[data-zone-tabs="right"]')).not.toBeNull();
    expect(
      tabEl("editor::a.ts").querySelector("img[alt='glyph']"),
    ).not.toBeNull();
  });

  it("lets the chrome variant own the tabs' look", () => {
    renderRow();
    const selected = tabEl("terminal::s1");
    const plain = tabEl("editor::src/a.ts");

    expect(selected).toHaveAttribute("role", "tab");
    expect(selected.className).toContain("rounded-t-lg");
    expect(selected.className).toContain("border-b-none");
    expect(selected.className).not.toContain("rounded-md");
    expect(selected.className).not.toContain("bg-interactive-selection");
    expect(plain.className).toContain("rounded-t-lg");

    // Chrome's separators key off the tabs being the tablist's direct children.
    const list = document.querySelector('[data-slot="tabs-list"]');
    for (const tab of tabs) {
      expect(tabEl(tab.key).parentElement).toBe(list);
    }
  });
});
