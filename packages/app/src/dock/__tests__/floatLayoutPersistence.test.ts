import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
} from "../surface/SidebarRegistry";
import {
  clearPanelCardView,
  loadFloatedZones,
  loadFloatZoneView,
  loadPanelCardView,
  loadZoneCardView,
  saveFloatedZones,
  saveFloatZoneView,
  savePanelCardView,
  saveZoneCardView,
} from "../zone/floatLayoutPersistence";

beforeEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetSidebarRegistry();
  registerSidebarPanel({
    id: "info",
    icon: null,
    label: "info",
    content: () => null,
  });
});

describe("float layout persistence", () => {
  test("each slice round-trips without disturbing the others", () => {
    saveFloatedZones({ info: "right" });
    saveFloatZoneView({
      rect: { x: 100, y: 90, width: 500, height: 400 },
      minimized: true,
    });
    saveZoneCardView("bottom", {
      rect: { x: 40, y: 60, width: 400, height: 300 },
      renamed: "Scratch",
    });
    savePanelCardView("info", { expanded: true });

    expect(loadFloatedZones()).toEqual({ info: "right" });
    expect(loadFloatZoneView()).toEqual({
      rect: { x: 100, y: 90, width: 500, height: 400 },
      minimized: true,
    });
    expect(loadZoneCardView("bottom")).toEqual({
      rect: { x: 40, y: 60, width: 400, height: 300 },
      renamed: "Scratch",
    });
    expect(loadPanelCardView("info")).toEqual({ expanded: true });
  });

  test("patches merge into a card's stored view", () => {
    savePanelCardView("info", {
      rect: { x: 10, y: 20, width: 400, height: 300 },
    });
    savePanelCardView("info", { minimized: true });
    expect(loadPanelCardView("info")).toEqual({
      rect: { x: 10, y: 20, width: 400, height: 300 },
      minimized: true,
    });

    savePanelCardView("info", { renamed: "Notes" });
    savePanelCardView("info", { renamed: null });
    expect(loadPanelCardView("info").renamed).toBeUndefined();
  });

  test("clearing a panel card leaves the other slices alone", () => {
    saveFloatedZones({ info: "right" });
    savePanelCardView("info", { minimized: true });
    clearPanelCardView("info");
    expect(loadPanelCardView("info")).toEqual({});
    expect(loadFloatedZones()).toEqual({ info: "right" });
  });

  test("a restored rect clamps into the current viewport", () => {
    // jsdom's viewport is 1024×768.
    saveFloatZoneView({
      rect: { x: 2000, y: 2000, width: 5000, height: 5000 },
    });
    expect(loadFloatZoneView().rect).toEqual({
      x: 0,
      y: 0,
      width: 1024,
      height: 768,
    });

    saveZoneCardView("bottom", {
      rect: { x: 900, y: 700, width: 400, height: 300 },
    });
    expect(loadZoneCardView("bottom").rect).toEqual({
      x: 624,
      y: 468,
      width: 400,
      height: 300,
    });
  });

  test("a save from a small viewport keeps other cards' stored rects", () => {
    vi.stubGlobal("innerWidth", 1920);
    vi.stubGlobal("innerHeight", 1200);
    saveFloatZoneView({
      rect: { x: 1500, y: 900, width: 400, height: 300 },
    });
    vi.unstubAllGlobals();

    // jsdom's viewport is 1024×768; patching another slice must not clamp
    // the stored rect.
    savePanelCardView("info", { minimized: true });
    const stored = JSON.parse(
      localStorage.getItem("ttyd-dock-float-layout") ?? "{}",
    );
    expect(stored.floatZone.rect).toEqual({
      x: 1500,
      y: 900,
      width: 400,
      height: 300,
    });

    // Loading clamps for the current UI…
    expect(loadFloatZoneView().rect).toEqual({
      x: 624,
      y: 468,
      width: 400,
      height: 300,
    });
    // …but reopening on the original large window restores the saved rect.
    vi.stubGlobal("innerWidth", 1920);
    vi.stubGlobal("innerHeight", 1200);
    expect(loadFloatZoneView().rect).toEqual({
      x: 1500,
      y: 900,
      width: 400,
      height: 300,
    });
  });

  test("stale surfaces and malformed payloads read as absent", () => {
    saveFloatedZones({ info: "right", ghost: "bottom" });
    savePanelCardView("ghost", { minimized: true });
    expect(loadFloatedZones()).toEqual({ info: "right" });
    expect(loadPanelCardView("ghost")).toEqual({});

    localStorage.setItem("ttyd-dock-float-layout", "{not json");
    expect(loadFloatedZones()).toEqual({});
    expect(loadFloatZoneView()).toEqual({});
  });
});
