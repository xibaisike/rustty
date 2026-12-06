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
  toggleZone,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

const panel = (id: string, label = id): SidebarPanelDef => ({
  id,
  icon: null,
  label,
  content: () => null,
});

const floatingCard = () =>
  document.querySelector<HTMLElement>(
    '[data-context-zone="right"][data-floating-zone]',
  );

const dockedCard = () =>
  document.querySelector<HTMLElement>(
    '[data-context-zone="right"][data-context-panel-open]',
  );

async function waitForFloatingCard(): Promise<HTMLElement> {
  return waitFor(() => {
    const card = floatingCard();
    if (!card) throw new Error("floating editor card missing");
    return card;
  });
}

function openEditor(): void {
  act(() => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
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
  registerSidebarPanel(panel("info"));
  registerSidebarPanel(panel("files"));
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

describe("the editor surface's zone frame", () => {
  test("opens as a floating card with its pane and tab strip inside", async () => {
    render(<DockShell />);
    openEditor();

    const card = await waitForFloatingCard();
    expect(dockedCard()).toBeNull();
    expect(
      card.querySelector(
        '[data-pane-surface="editor"][data-pane-id="src/a.ts"]',
      ),
    ).not.toBeNull();
    expect(
      card.querySelector('[data-zone-tab="editor::src/a.ts"]'),
    ).not.toBeNull();
    // The zone keeps the open/active facts the store owns.
    expect(getSurfaceZonesState().zones.right.activeSurface).toBe("editor");
  });

  test("another surface in the same zone returns it to the docked frame, and the editor floats again", async () => {
    render(<DockShell />);
    openEditor();
    await waitForFloatingCard();

    act(() => activateSurface("files"));
    await waitFor(() => expect(floatingCard()).toBeNull());
    expect(dockedCard()).not.toBeNull();

    act(() => activateSurface(EDITOR_SURFACE_ID));
    await waitFor(() => expect(floatingCard()).not.toBeNull());
  });

  test("minimizing lists the editor in the floating bar and restoring brings it back", async () => {
    render(<DockShell />);
    openEditor();
    const card = await waitForFloatingCard();

    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(card.getAttribute("data-floating-minimized")).toBe("true"),
    );
    expect(card.hasAttribute("inert")).toBe(true);

    const pill = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-floating-pill="right"]',
      );
      if (!element) throw new Error("floating pill missing");
      return element;
    });
    expect(pill.textContent).toContain("Editor");

    fireEvent.click(pill);
    await waitFor(() =>
      expect(card.hasAttribute("data-floating-minimized")).toBe(false),
    );
  });

  test("closing and reopening the zone floats again, not minimized", async () => {
    render(<DockShell />);
    openEditor();
    const card = await waitForFloatingCard();

    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(floatingCard()?.getAttribute("data-floating-minimized")).toBe(
        "true",
      ),
    );

    act(() => toggleZone("right"));
    await waitFor(() => expect(floatingCard()).toBeNull());

    act(() => toggleZone("right"));
    const reopened = await waitForFloatingCard();
    expect(reopened.hasAttribute("data-floating-minimized")).toBe(false);
    expect(document.querySelector("[data-floating-bar]")).toBeNull();
  });

  test("renaming the card updates its title and its pill", async () => {
    render(<DockShell />);
    openEditor();
    const card = await waitForFloatingCard();

    fireEvent.click(within(card).getByRole("button", { name: "Rename panel" }));
    const input = screen.getByRole("textbox", { name: "Rename panel" });
    fireEvent.change(input, { target: { value: "  Scratch  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(card.querySelector(".ttyd-zone__title-label")?.textContent).toBe(
        "Scratch",
      ),
    );

    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-floating-pill="right"]')?.textContent,
      ).toContain("Scratch"),
    );
  });
});
