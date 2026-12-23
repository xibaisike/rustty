// DockShell composition: the default rail keeps the legacy panel-to-zone
// drag handoff controlled, and the drop overlay mounts beside the workspace
// row without becoming app-stateful kit chrome.
import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DockRailItemDescriptor } from "../src/surfaces/dock/dock-context-rail";
import { DockShell } from "../src/surfaces/dock/dock-shell";
import { DockZoneDropOverlay } from "../src/surfaces/dock/dock-zone-drop-overlay";

const items: DockRailItemDescriptor[] = [
  { id: "info", label: "Info", icon: <svg data-icon="info" /> },
  { id: "files", label: "Files", icon: <svg data-icon="files" /> },
];

function stubDragGeometry(container: HTMLElement) {
  const rail = container.querySelector<HTMLElement>(".ttyd-context-rail")!;
  rail.getBoundingClientRect = () => new DOMRect(900, 0, 44, 600);
  const buttons = [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
  ];
  buttons.forEach((button, index) => {
    button.getBoundingClientRect = () => new DOMRect(908, index * 36, 28, 28);
  });
  return buttons;
}

describe("DockShell floating layer", () => {
  it("mounts floating cards and the floor at the shell root, above the row", () => {
    const { container } = render(
      <DockShell
        items={items}
        onToggle={() => {}}
        floatingZones={<div data-floating-card-stub="">card</div>}
        floatingBar={<div data-floating-floor-stub="">bar</div>}
      />,
    );
    const shell = container.querySelector(".ttyd-shell") as HTMLElement;
    const layer = container.querySelector(
      "[data-floating-layer]",
    ) as HTMLElement;

    expect(layer).toHaveClass("ttyd-floating-layer");
    expect(layer.parentElement).toBe(shell);
    // Mounted last: floating chrome sits above the row and late chrome at
    // equal stacking.
    expect(shell.lastElementChild).toBe(layer);
    expect(layer.querySelector("[data-floating-card-stub]")).not.toBeNull();
    expect(layer.querySelector("[data-floating-floor-stub]")).not.toBeNull();
  });

  it("accepts several floating cards in the same layer", () => {
    const { container } = render(
      <DockShell
        items={items}
        onToggle={() => {}}
        floatingZones={
          <>
            <div data-floating-card-stub="first">first</div>
            <div data-floating-card-stub="second">second</div>
          </>
        }
      />,
    );
    const layer = container.querySelector(
      "[data-floating-layer]",
    ) as HTMLElement;
    expect(layer.querySelectorAll("[data-floating-card-stub]")).toHaveLength(2);
  });

  it("keeps the floating layer in the narrow layout", () => {
    const { container } = render(
      <DockShell
        narrow
        items={items}
        onToggle={() => {}}
        floatingBar={<div data-floating-floor-stub="">bar</div>}
      />,
    );
    expect(container.querySelector("[data-floating-layer]")).not.toBeNull();
  });
});

describe("DockShell status bar slot", () => {
  const bar = <div data-status-bar-stub="">status</div>;

  it("opens the wide row with the workspace column: no left zone beside it", () => {
    const { container } = render(
      <DockShell
        items={items}
        onToggle={() => {}}
        sidebar={<div data-sidebar-stub="">sidebar</div>}
      />,
    );
    const row = container.querySelector("[data-workspace-row]") as HTMLElement;
    expect(row.firstElementChild).toHaveAttribute("data-workspace-dock");
  });

  it("composes the bar beneath the workspace row, keeping the row's anchors", () => {
    const { container } = render(
      <DockShell items={items} onToggle={() => {}} statusBar={bar} />,
    );
    const shell = container.querySelector(".ttyd-shell") as HTMLElement;
    const main = shell.querySelector(".ttyd-shell-main") as HTMLElement;
    const row = main.querySelector("[data-workspace-row]") as HTMLElement;
    const status = shell.querySelector("[data-status-bar-stub]") as HTMLElement;

    // The row band is one flex line; the strip is the shell's floor after it.
    expect(row.parentElement).toBe(main);
    expect(main.nextElementSibling).toBe(status);
    expect(status.parentElement).toBe(shell);
    expect(main.querySelector("[data-workspace-dock]")).not.toBeNull();
    expect(main.querySelector("[data-center-host]")).not.toBeNull();
  });

  it("renders nothing when the slot is unset", () => {
    const { container } = render(
      <DockShell items={items} onToggle={() => {}} />,
    );
    expect(container.querySelector("[data-status-bar-stub]")).toBeNull();
    expect(container.querySelector(".ttyd-status-bar")).toBeNull();
  });

  it("keeps the narrow rail and the bar both mounted, the bar beneath the rail", () => {
    const { container } = render(
      <DockShell narrow items={items} onToggle={() => {}} statusBar={bar} />,
    );
    const shell = container.querySelector(".ttyd-shell") as HTMLElement;
    const rail = shell.querySelector(
      ".ttyd-context-rail--narrow",
    ) as HTMLElement;
    const status = shell.querySelector("[data-status-bar-stub]") as HTMLElement;
    const center = shell.querySelector(".ttyd-narrow-center") as HTMLElement;

    expect(rail).not.toBeNull();
    expect(status).not.toBeNull();
    // DOM order: center, rail, strip — the strip is the shell's last floor.
    expect(
      center.compareDocumentPosition(rail) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      rail.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps the floating layer above the strip in the stacking order", () => {
    const { container } = render(
      <DockShell
        items={items}
        onToggle={() => {}}
        statusBar={bar}
        floatingBar={<div data-floating-floor-stub="">bar</div>}
      />,
    );
    const shell = container.querySelector(".ttyd-shell") as HTMLElement;
    expect(shell.lastElementChild).toHaveAttribute("data-floating-layer");
  });
});

describe("DockShell panel-to-zone drag", () => {
  it("forwards the drag lifecycle and suppresses reorder after a consumed zone drop", async () => {
    const onZoneDragStart = vi.fn();
    const onZoneDragEnd = vi.fn(() => true);
    const onReorderItem = vi.fn();
    const { container } = render(
      <DockShell
        items={items}
        litIds={new Set(["info"])}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
        onZoneDragStart={onZoneDragStart}
        onZoneDragEnd={onZoneDragEnd}
        rowSiblings={
          <DockZoneDropOverlay
            drag={{
              label: "Info",
              targets: {
                "left-rail": { left: 0, top: 0, width: 300, height: 600 },
              },
            }}
            hovered="left-rail"
          />
        }
      />,
    );
    const buttons = stubDragGeometry(container);

    // The legacy shell mounts the drop overlay directly after its workspace
    // row; that ordering and the measurement anchors survive extraction.
    const row = container.querySelector("[data-workspace-row]")!;
    expect(row.nextElementSibling).toHaveAttribute("data-zone-drop");
    expect(
      container.querySelector('[data-zone-drop-target="left-rail"]'),
    ).toHaveClass("ttyd-zone-drop__target--active");

    fireEvent.mouseDown(buttons[0], {
      button: 0,
      clientX: 922,
      clientY: 14,
    });
    fireEvent.mouseMove(buttons[0], { clientX: 912, clientY: 24 });

    await waitFor(() => {
      expect(onZoneDragStart).toHaveBeenCalledWith(
        { id: "info", label: "Info" },
        900,
      );
    });

    fireEvent.mouseUp(buttons[0], { clientX: 200, clientY: 200 });

    expect(onZoneDragEnd).toHaveBeenCalledTimes(1);
    expect(onReorderItem).not.toHaveBeenCalled();
  });

  it("forwards cancellation without reporting a reorder", async () => {
    const onZoneDragCancel = vi.fn();
    const onReorderItem = vi.fn();
    const { container } = render(
      <DockShell
        items={items}
        onToggle={() => {}}
        onReorderItem={onReorderItem}
        onZoneDragCancel={onZoneDragCancel}
      />,
    );
    const buttons = stubDragGeometry(container);

    fireEvent.mouseDown(buttons[0], {
      button: 0,
      clientX: 922,
      clientY: 14,
    });
    fireEvent.mouseMove(buttons[0], { clientX: 912, clientY: 24 });
    fireEvent.keyDown(document, { key: "Escape", code: "Escape" });

    await waitFor(() => expect(onZoneDragCancel).toHaveBeenCalled());
    expect(onReorderItem).not.toHaveBeenCalled();
  });
});
