import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  activeSessionApi,
  useActiveSession,
} from "../controller/ActiveSessionController";
import {
  activateSurface,
  activeSurfaceOfZone,
  resetSurfaceZonesStoreForTests,
  type SurfaceZonesState,
  setSurfaceSize,
  useShallow,
  useSurfaceZones,
} from "../controller/SurfaceZonesController";
import {
  resetZoneDragForTests,
  useZoneDrag,
} from "../controller/ZoneDragController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";

/**
 * The controllers' selector parameter: an optional zustand selector that
 * gates re-renders on the selected slice, with the no-arg form unchanged
 * (the whole snapshot, exactly as before selectors existed).
 */

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <span>{id}-icon</span>,
  label: id,
  content: () => <div data-testid={`panel-${id}`} />,
  position: "right",
});

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneDragForTests();
  localStorage.clear();
  registerSidebarPanel(makePanel("info"));
  registerSidebarPanel(makePanel("git"));
});

afterEach(cleanup);

describe("controller selectors", () => {
  test("useSurfaceZones(selector) yields the slice and skips unrelated commits", () => {
    let renders = 0;
    const selector = (state: SurfaceZonesState) =>
      activeSurfaceOfZone(state, "right");
    const { result } = renderHook(() => {
      renders++;
      return useSurfaceZones(selector);
    });
    // A fresh layout seeds the right zone open on the default surface.
    expect(result.current).toBe("info");

    act(() => activateSurface("git"));
    expect(result.current).toBe("git");
    const rendersAfterActivate = renders;

    // A commit that does not touch the right zone's active surface leaves
    // the selected slice identical (Object.is) — no re-render.
    act(() => setSurfaceSize("info", { width: 320 }));
    expect(renders).toBe(rendersAfterActivate);
  });

  test("useSurfaceZones() still returns the whole state", () => {
    const { result } = renderHook(() => useSurfaceZones());
    expect(result.current.zones.right).toBeDefined();
    expect(Array.isArray(result.current.tabs.center)).toBe(true);
  });

  test("useShallow keeps a fresh object slice from re-rendering on unrelated commits", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useSurfaceZones(
        useShallow((state) => ({
          active: activeSurfaceOfZone(state, "right"),
        })),
      );
    });
    expect(result.current.active).toBe("info"); // seeded open on the default

    act(() => activateSurface("git"));
    expect(result.current.active).toBe("git");
    const rendersAfterActivate = renders;

    // The selector builds a new object on every commit, but it is shallow-
    // equal across this one — useShallow returns the previous reference.
    act(() => setSurfaceSize("info", { width: 320 }));
    expect(renders).toBe(rendersAfterActivate);
  });

  test("useActiveSession(selector) yields the slice; no-arg yields the full api", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useActiveSession((state) => state.activeSessionId);
    });

    // The singleton outlives tests in this file: use a name of this run.
    const id = `sel-${Date.now()}`;
    act(() => activeSessionApi.activateSession(id));
    expect(result.current).toBe(id);
    const rendersAfterActivate = renders;

    // Another session's cwd does not touch the selected slice — no re-render.
    act(() => activeSessionApi.publishCwd(`${id}-other`, "/tmp/other"));
    expect(renders).toBe(rendersAfterActivate);

    const full = renderHook(() => useActiveSession());
    expect(full.result.current.activeSessionId).toBe(id);
    expect(typeof full.result.current.activateSession).toBe("function");
    expect(full.result.current.cwdBySession.get(`${id}-other`)).toBe(
      "/tmp/other",
    );
  });

  test("useZoneDrag(selector) yields the slice; no-arg yields the snapshot", () => {
    const slice = renderHook(() => useZoneDrag((state) => state.hovered));
    expect(slice.result.current).toBe(null);
    const full = renderHook(() => useZoneDrag());
    expect(full.result.current.drag).toBe(null);
    expect(full.result.current.hovered).toBe(null);
  });
});
