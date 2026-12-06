import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import {
  activateSurface,
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

const panel = (
  id: string,
  label = id,
  defaultZone?: "left" | "right" | "bottom",
): SidebarPanelDef => ({
  id,
  icon: null,
  label,
  content: () => <div data-testid={`panel-${id}`}>{label}</div>,
  defaultZone,
});

const floatingCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-floating-zone]`,
  );

const dockedCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-context-panel-open]`,
  );

async function waitForDockedCard(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const card = dockedCardOf(zone);
    if (!card) throw new Error(`${zone} docked card missing`);
    return card;
  });
}

async function waitForFloatingCard(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const card = floatingCardOf(zone);
    if (!card) throw new Error(`${zone} floating card missing`);
    return card;
  });
}

async function waitForPill(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const pill = document.querySelector<HTMLElement>(
      `[data-floating-pill="${zone}"]`,
    );
    if (!pill) throw new Error(`${zone} pill missing`);
    return pill;
  });
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  vi.restoreAllMocks();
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
  registerSidebarPanel(panel("info", "Info"));
  registerSidebarPanel(panel("files", "Files"));
  registerSidebarPanel(panel("lefty", "Lefty", "left"));
  registerSidebarPanel(panel("editor", "Editor"));
  registerPaneContent(EDITOR_SURFACE_ID, (id) => (
    <span data-testid="editor-instance">{id}</span>
  ));
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSurfaceZonesStoreForTests();
  vi.unstubAllGlobals();
});

describe("zone frame actions", () => {
  test("floats a docked panel from its origin zone", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));

    const docked = await waitForDockedCard("right");
    fireEvent.click(
      within(docked).getByRole("button", { name: "Float panel" }),
    );

    const floating = await waitForFloatingCard("right");
    expect(floating.querySelector('[data-testid="panel-info"]')).not.toBeNull();
    // The docked seat closes (the panel floats in the shell's layer): no open
    // right seat remains while the card is up.
    expect(
      document.querySelector(
        '[data-context-zone="right"][data-context-panel-open="true"]',
      ),
    ).toBeNull();
    // A single-instance panel has no center destination.
    expect(
      within(floating).queryByRole("button", { name: "Embed in center" }),
    ).toBeNull();
  });

  test("minimizes a docked zone into a pill named after the zone", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));

    const docked = await waitForDockedCard("right");
    fireEvent.click(
      within(docked).getByRole("button", { name: "Minimize panel" }),
    );

    const pill = await waitForPill("right");
    expect(pill.textContent).toContain("Right");
    expect(pill.getAttribute("data-floating-pill-zone")).toBe("right");

    fireEvent.click(pill);
    await waitFor(() =>
      expect(document.querySelector("[data-floating-bar]")).toBeNull(),
    );
    expect(
      document.querySelector('[data-context-zone="right"] [data-zone-card]')
        ?.className,
    ).not.toContain("ttyd-zone__card--closed");
  });

  test("minimized docked zones share one bar", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));
    act(() => activateSurface("lefty"));

    const right = await waitForDockedCard("right");
    const left = await waitForDockedCard("left");
    fireEvent.click(
      within(right).getByRole("button", { name: "Minimize panel" }),
    );
    fireEvent.click(
      within(left).getByRole("button", { name: "Minimize panel" }),
    );

    await waitFor(() => {
      expect(document.querySelectorAll("[data-floating-bar]")).toHaveLength(1);
      expect(document.querySelectorAll("[data-floating-pill]")).toHaveLength(2);
    });
    expect(
      screen.getByRole("button", { name: "Restore panel: Left" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Restore panel: Right" }),
    ).toBeTruthy();
  });

  test("a minimized floating card keeps its surface label", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));

    const docked = await waitForDockedCard("right");
    fireEvent.click(
      within(docked).getByRole("button", { name: "Float panel" }),
    );
    const floating = await waitForFloatingCard("right");

    fireEvent.click(
      within(floating).getByRole("button", { name: "Minimize panel" }),
    );
    // A popped-out panel's pill is keyed by its surface, not its origin zone.
    const pill = await waitForPill("surface:info");
    expect(pill.textContent).toContain("Info");

    fireEvent.click(pill);
    await waitFor(() =>
      expect(floating.hasAttribute("data-floating-minimized")).toBe(false),
    );
  });

  test("opens a tab in the floating zone", async () => {
    render(<DockShell />);
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "float" }));

    const floating = await waitForFloatingCard("float");
    expect(floating.querySelector('[data-pane-id="src/a.ts"]')).not.toBeNull();
    expect(
      document.querySelector('[data-zone-tab="editor::src/a.ts"]'),
    ).not.toBeNull();
  });

  test("minimizes the floating zone into the shell's bar and restores it", async () => {
    render(<DockShell />);
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "float" }));

    const floating = await waitForFloatingCard("float");
    fireEvent.click(
      within(floating).getByRole("button", { name: "Minimize panel" }),
    );

    const pill = await waitForPill("float");
    expect(pill.textContent).toContain("Floating");
    expect(pill.getAttribute("data-floating-pill-zone")).toBeNull();
    await waitFor(() =>
      expect(floating.getAttribute("data-floating-minimized")).toBe("true"),
    );

    fireEvent.click(pill);
    await waitFor(() =>
      expect(floating.hasAttribute("data-floating-minimized")).toBe(false),
    );
    expect(document.querySelector("[data-floating-bar]")).toBeNull();
  });

  test("embeds the floating editor's shown tab in the center", async () => {
    render(<DockShell />);
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts"));
    const floating = await waitForFloatingCard("right");

    fireEvent.click(
      within(floating).getByRole("button", { name: "Embed in center" }),
    );

    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    const state = getSurfaceZonesState();
    expect(
      state.tabs.center.some(
        (tab) => tab.surfaceId === "editor" && tab.id === "src/a.ts",
      ),
    ).toBe(true);
    expect(state.activeTab.center).toEqual({
      surfaceId: "editor",
      id: "src/a.ts",
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-center-host] [data-pane-id="src/a.ts"]'),
      ).not.toBeNull(),
    );
  });
});
