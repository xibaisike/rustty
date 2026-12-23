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
  defaultZone?: "right" | "bottom",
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
  registerSidebarPanel(panel("bottomy", "Bottomy", "bottom"));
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

  test("a docked zone offers no minimize action", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));

    const docked = await waitForDockedCard("right");
    expect(
      within(docked).queryByRole("button", { name: "Minimize panel" }),
    ).toBeNull();
  });

  test("minimized floating cards share one bar", async () => {
    render(<DockShell />);
    act(() => activateSurface("info"));
    act(() => activateSurface("bottomy"));

    const right = await waitForDockedCard("right");
    fireEvent.click(within(right).getByRole("button", { name: "Float panel" }));
    const bottom = await waitForDockedCard("bottom");
    fireEvent.click(
      within(bottom).getByRole("button", { name: "Float panel" }),
    );

    const rightCard = await waitForFloatingCard("right");
    const bottomCard = await waitForFloatingCard("bottom");
    fireEvent.click(
      within(rightCard).getByRole("button", { name: "Minimize panel" }),
    );
    fireEvent.click(
      within(bottomCard).getByRole("button", { name: "Minimize panel" }),
    );

    await waitFor(() => {
      expect(document.querySelectorAll("[data-floating-bar]")).toHaveLength(1);
      expect(document.querySelectorAll("[data-floating-pill]")).toHaveLength(2);
    });
    expect(
      screen.getByRole("button", { name: "Restore panel: Info" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Restore panel: Bottomy" }),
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
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" }));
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

describe("floating zone visibility setting", () => {
  const savedLayout = () =>
    JSON.parse(localStorage.getItem("ttyd-sidebar-active") ?? "{}") as {
      floatVisible?: boolean;
    };

  test("the Features toggle hides the card into the bar and persists", async () => {
    render(<DockShell />);
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "float" }));
    const floating = await waitForFloatingCard("float");

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Features" }));
    const toggle = screen.getByRole("switch", { name: "Show floating zone" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await waitFor(() =>
      expect(floating.getAttribute("data-floating-minimized")).toBe("true"),
    );
    expect(savedLayout().floatVisible).toBe(false);
    // The hidden card keeps its way back: a Floating pill in the bottom bar.
    const pill = await waitForPill("float");
    expect(pill.textContent).toContain("Floating");

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Restoring from the pill turns the setting back on, so the two agree.
    fireEvent.click(pill);
    await waitFor(() =>
      expect(floating.hasAttribute("data-floating-minimized")).toBe(false),
    );
    expect(savedLayout().floatVisible).toBe(true);
  });

  test("a profile saved with the zone hidden opens float tabs into the bar", async () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ floatVisible: false }),
    );
    render(<DockShell />);
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "float" }));

    const floating = await waitForFloatingCard("float");
    await waitFor(() =>
      expect(floating.getAttribute("data-floating-minimized")).toBe("true"),
    );
    const pill = await waitForPill("float");

    fireEvent.click(pill);
    await waitFor(() =>
      expect(floating.hasAttribute("data-floating-minimized")).toBe(false),
    );
    expect(floating.querySelector('[data-pane-id="src/a.ts"]')).not.toBeNull();
    expect(savedLayout().floatVisible).toBe(true);
  });
});
