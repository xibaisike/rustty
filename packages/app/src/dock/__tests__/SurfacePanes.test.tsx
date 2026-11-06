import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  registerPaneContent,
  resetPaneContentForTests,
  SurfacePanes,
} from "../components/surface/SurfacePanes";
import { ContextPanel } from "../adapters/ZoneFrame";
import {
  activateInstance,
  activateSurface,
  homeInstance,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { TERMINAL_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests, setZoneBody } from "../zone/zoneHosts";

/**
 * A pane content probe: records its mount count (a remount would bump the
 * marker and reset state) and exposes DOM nodes to compare by reference.
 */
let mounts = 0;

const Probe = ({ instanceId }: { instanceId: string }) => {
  const [created] = useState(() => ++mounts);
  return (
    <div data-testid={`probe-${instanceId}`}>
      <input
        aria-label={`probe ${instanceId}`}
        defaultValue={`${instanceId}#${created}`}
      />
    </div>
  );
};

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
  defaultZone?: SidebarPanelDef["defaultZone"],
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => <div data-testid={`panel-${id}`}>{id} panel</div>,
  position,
  defaultZone,
});

function registerPanels() {
  registerSidebarPanel(makePanel("sessions", "left"));
  for (const id of ["info", "files", "search", "git"]) {
    registerSidebarPanel(makePanel(id, undefined, "right"));
  }
  registerSidebarPanel(makePanel("monitor", undefined, "bottom"));
}

function stubBrowserApis() {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}

/** The shell seating (mirrors ContextPanel.test) plus the pane layer after it. */
function renderShell() {
  return render(
    <>
      <div data-workspace-row>
        <ContextPanel zone="left" />
        <div data-workspace-dock>
          <div data-center-host="" />
          <ContextPanel zone="bottom" />
        </div>
        <ContextPanel zone="right" />
      </div>
      <SurfacePanes />
    </>,
  );
}

const bodyOf = (container: ParentNode, zone: string) =>
  container.querySelector(
    `[data-context-zone="${zone}"] .ttyd-zone__body`,
  ) as HTMLElement;

const paneOf = (scope: ParentNode, instanceId: string) =>
  scope.querySelector(`[data-pane-id="${instanceId}"]`) as HTMLElement;

describe("SurfacePanes", () => {
  beforeEach(() => {
    mounts = 0;
    resetSidebarRegistry();
    resetSurfaceZonesStoreForTests();
    resetZoneHostsForTests();
    resetPaneContentForTests();
    stubBrowserApis();
    localStorage.clear();
    registerPanels();
    registerPaneContent(TERMINAL_SURFACE_ID, (id) => <Probe instanceId={id} />);
  });

  afterEach(() => {
    cleanup();
    resetPaneContentForTests();
    resetZoneHostsForTests();
    resetSurfaceZonesStoreForTests();
    resetSidebarRegistry();
    vi.unstubAllGlobals();
  });

  test("switching a zone's active surface hides the pane without remounting it", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    const { container } = renderShell();

    const body = bodyOf(container, "bottom");
    const pane = paneOf(container, "s1");
    const input = body.querySelector<HTMLInputElement>(
      'input[aria-label="probe s1"]',
    );
    expect(input).not.toBeNull();
    expect(pane.dataset.paneVisible).toBe("true");

    // Dirty the DOM state, then switch the zone to another surface.
    input!.value = "typed";
    act(() => {
      activateSurface("monitor");
    });

    // Same pane node, same input node, same mounted component: hidden, not
    // remounted. The inline panel takes the zone.
    expect(body.contains(pane)).toBe(true);
    expect(pane.dataset.paneVisible).toBe("false");
    expect(body.querySelector('input[aria-label="probe s1"]')).toBe(input);
    expect(input!.value).toBe("typed");
    expect(mounts).toBe(1);
    expect(
      (
        container.querySelector('[data-testid="panel-monitor"]')
          ?.parentElement ?? document.body
      ).contains(pane),
    ).toBe(true);

    // Switching back re-shows the very same instance.
    act(() => {
      activateInstance(TERMINAL_SURFACE_ID, "s1");
    });
    expect(paneOf(document, "s1")).toBe(pane);
    expect(pane.dataset.paneVisible).toBe("true");
    expect(mounts).toBe(1);
  });

  test("moving an instance between zones moves its DOM, never remounting", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    const { container } = renderShell();

    const bottomBody = bodyOf(document, "bottom");
    const rightBody = bodyOf(document, "right");
    const pane = paneOf(document, "s1");
    const input = pane.querySelector("input");
    expect(bottomBody.contains(pane)).toBe(true);

    act(() => {
      homeInstance(TERMINAL_SURFACE_ID, "s1", "right");
    });

    expect(bottomBody.contains(pane)).toBe(false);
    expect(rightBody.contains(pane)).toBe(true);
    expect(pane.querySelector("input")).toBe(input);
    expect(pane.dataset.paneVisible).toBe("true");
    expect(mounts).toBe(1);
    // The source zone showed the moved instance's surface and lost it.
    expect(
      rightBody.parentElement?.parentElement?.getAttribute("data-context-zone"),
    ).toBe("right");
  });

  test("the center host shows its active terminal pane", () => {
    const centerHost = document.createElement("div");
    document.body.appendChild(centerHost);

    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    openSurface(TERMINAL_SURFACE_ID, "s2");
    const { container } = renderShell();
    act(() => {
      setZoneBody("center", centerHost);
    });

    const pane = paneOf(document, "s2");
    expect(centerHost.contains(pane)).toBe(true);
    expect(pane.dataset.paneVisible).toBe("true");
    // The bottom zone's terminal stays open, hidden behind its tab.
    const bottomPane = paneOf(document, "s1");
    expect(bodyOf(document, "bottom").contains(bottomPane)).toBe(true);

    // Moving the center terminal into the bottom zone carries its DOM; the
    // center falls back to its next active terminal — there is none.
    act(() => {
      homeInstance(TERMINAL_SURFACE_ID, "s2", "bottom");
    });
    expect(centerHost.contains(pane)).toBe(false);
    expect(bodyOf(document, "bottom").contains(pane)).toBe(true);
    expect(mounts).toBe(2); // s1 and s2, each mounted once
    expect(pane.dataset.paneVisible).toBe("true");
    expect(bodyOf(document, "bottom").contains(pane)).toBe(true);
  });
});
