import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import { resetPaneContentForTests } from "../components/surface/SurfacePanes";
import { resetSurfaceZonesStoreForTests } from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * Regression: a popped-out (float) ContextPanel must not snap back into the
 * dock when the user activates another rail item. The pop-out is the user's
 * own choice to keep the panel over the workspace; another surface taking the
 * zone is not a reason to take it away.
 */

const makePanel = (
  id: string,
  defaultZone?: "left" | "right" | "bottom",
): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id,
  description: `${id} description`,
  content: () => <div data-testid={`panel-${id}`} />,
  position: "right",
  defaultZone,
});

const panels = [
  makePanel("info"),
  makePanel("files"),
  makePanel("bottomy", "bottom"),
];

const floatingCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-floating-zone]`,
  );

const dockedCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-context-panel-open="true"]`,
  );

const panelOnScreen = (id: string) =>
  document.querySelector(`[data-testid="panel-${id}"]`) !== null;

/** Opens the right zone on "info" and pops it out into a floating card. */
async function popOutInfo(): Promise<void> {
  // The seeded layout opens the right zone on the first surface ("info").
  await waitFor(() => expect(dockedCardOf("right")).not.toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Float panel" }));
  await waitFor(() => expect(floatingCardOf("right")).not.toBeNull());
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
  for (const panel of panels) registerSidebarPanel(panel);
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSurfaceZonesStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("pop-out presentation", () => {
  test("activating another rail item keeps the popped-out panel floating", async () => {
    render(<DockShell />);
    await popOutInfo();

    // Activating another rail item opens that surface in the zone…
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));

    // …while the popped-out panel keeps its card over the workspace.
    expect(floatingCardOf("right")).not.toBeNull();
    expect(panelOnScreen("info")).toBe(true);
    // The card still names the popped-out panel.
    expect(floatingCardOf("right")?.textContent).toContain("info");
    // The zone's own seat is docked again, showing the activated surface.
    expect(dockedCardOf("right")).not.toBeNull();
  });

  test("a pop-out in another zone is not disturbed by a rail click", async () => {
    render(<DockShell />);

    // The bottom zone's own panel, popped out into a card of its own.
    fireEvent.click(screen.getByRole("button", { name: "bottomy" }));
    await waitFor(() => expect(dockedCardOf("bottom")).not.toBeNull());
    fireEvent.click(
      within(dockedCardOf("bottom") as HTMLElement).getByRole("button", {
        name: "Float panel",
      }),
    );
    await waitFor(() => expect(floatingCardOf("bottom")).not.toBeNull());

    // A rail item opens in the right zone; the bottom card stays floating.
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));

    expect(floatingCardOf("bottom")).not.toBeNull();
    expect(panelOnScreen("bottomy")).toBe(true);
  });

  test("the popped-out panel keeps its bottom-bar pill while it floats", async () => {
    render(<DockShell />);
    await popOutInfo();

    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));

    const pill = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '[data-floating-pill="surface:info"]',
      );
      if (!found) throw new Error("the popped-out panel's pill missing");
      return found;
    });
    expect(pill.textContent).toContain("info");
  });

  test("the pill docks the popped-out panel back into its zone", async () => {
    render(<DockShell />);
    await popOutInfo();

    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));

    const pill = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '[data-floating-pill="surface:info"]',
      );
      if (!found) throw new Error("the popped-out panel's pill missing");
      return found;
    });
    fireEvent.click(pill);

    // The card is gone and the panel is back in the dock.
    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    await waitFor(() => expect(panelOnScreen("info")).toBe(true));
    // The rail icon returns with it.
    expect(screen.getByRole("button", { name: "info" })).toBeTruthy();
  });

  test("the floating card's close button closes the panel, not docks it", async () => {
    render(<DockShell />);
    await popOutInfo();

    fireEvent.click(
      within(floatingCardOf("right") as HTMLElement).getByRole("button", {
        name: "Close panel",
      }),
    );

    // The card is gone and the panel did not snap back into the dock.
    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    expect(panelOnScreen("info")).toBe(false);
    expect(dockedCardOf("right")).toBeNull();
    // The rail icon returns, unlit.
    const icon = screen.getByRole("button", { name: "info" });
    expect(icon.getAttribute("aria-pressed")).toBe("false");
  });

  test("closing a floating card leaves another surface's docked seat alone", async () => {
    render(<DockShell />);
    await popOutInfo();

    // Another surface takes the zone's docked seat while info floats.
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));

    fireEvent.click(
      within(floatingCardOf("right") as HTMLElement).getByRole("button", {
        name: "Close panel",
      }),
    );

    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    expect(panelOnScreen("info")).toBe(false);
    // The zone keeps showing files.
    expect(dockedCardOf("right")).not.toBeNull();
    expect(panelOnScreen("files")).toBe(true);
  });

  test("two panels from the same zone float at once", async () => {
    render(<DockShell />);
    await popOutInfo();

    // Open files in the zone and pop it out too: both cards stay up.
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Float panel" }));

    await waitFor(() => {
      expect(
        document.querySelector('[data-floating-pill="surface:info"]'),
      ).not.toBeNull();
      expect(
        document.querySelector('[data-floating-pill="surface:files"]'),
      ).not.toBeNull();
    });
    expect(document.querySelectorAll("[data-floating-zone]")).toHaveLength(2);
    expect(panelOnScreen("info")).toBe(true);
    expect(panelOnScreen("files")).toBe(true);
    // Both rail icons left for the bottom bar.
    expect(screen.queryByRole("button", { name: "info" })).toBeNull();
    expect(screen.queryByRole("button", { name: "files" })).toBeNull();

    // Docking one back leaves the other floating.
    fireEvent.click(
      document.querySelector(
        '[data-floating-pill="surface:info"]',
      ) as HTMLElement,
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-floating-pill="surface:info"]'),
      ).toBeNull(),
    );
    expect(
      document.querySelector('[data-floating-pill="surface:files"]'),
    ).not.toBeNull();
    expect(document.querySelectorAll("[data-floating-zone]")).toHaveLength(1);
  });
});

describe("rail render isolation", () => {
  test("a rail click in another zone does not re-render the right zone frame", async () => {
    // The right frame is a child of the rail column: a rail click re-renders
    // the shell, and without render isolation the frame re-renders with it.
    // Its docked panel's render count is the probe.
    resetSidebarRegistry();
    let filesRenders = 0;
    const CountingFiles = () => {
      filesRenders += 1;
      return <div data-testid="panel-files" />;
    };
    registerSidebarPanel(makePanel("info"));
    registerSidebarPanel({ ...makePanel("files"), content: CountingFiles });
    registerSidebarPanel(makePanel("bottomy", "bottom"));

    render(<DockShell />);
    await popOutInfo();
    fireEvent.click(screen.getByRole("button", { name: "files" }));
    await waitFor(() => expect(panelOnScreen("files")).toBe(true));
    const before = filesRenders;
    expect(before).toBeGreaterThan(0);

    // Opening the bottom zone re-renders the shell; the right frame's own
    // facts did not change, so its docked panel must not render again.
    fireEvent.click(screen.getByRole("button", { name: "bottomy" }));
    await waitFor(() => expect(panelOnScreen("bottomy")).toBe(true));
    expect(filesRenders).toBe(before);
  });
});
