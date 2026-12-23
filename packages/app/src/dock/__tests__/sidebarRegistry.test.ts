import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  parkOnLeftRail,
  unparkFromLeftRail,
} from "../surface/leftRailMembership";
import {
  getLeftRailPanels,
  getPanelById,
  getPanelsBySide,
  getSidebarPanels,
  getSurfacePanels,
  isLeftRailPanel,
  isSurfacePanel,
  panelDefaultZone,
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
  sortRightPanels,
  visibleRightPanels,
} from "../surface/SidebarRegistry";

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
  defaultZone?: SidebarPanelDef["defaultZone"],
) => ({
  id,
  icon: null as any,
  label: id,
  content: (() => null) as any,
  position,
  defaultZone,
});

describe("SidebarRegistry", () => {
  beforeEach(() => {
    resetSidebarRegistry();
  });

  test("register adds panel to registry", () => {
    registerSidebarPanel(makePanel("test"));
    expect(getSidebarPanels()).toHaveLength(1);
    expect(getSidebarPanels()[0].id).toBe("test");
  });

  test("panels returned in registration order", () => {
    registerSidebarPanel(makePanel("a"));
    registerSidebarPanel(makePanel("b"));
    registerSidebarPanel(makePanel("c"));
    expect(getSidebarPanels().map((p) => p.id)).toEqual(["a", "b", "c"]);
  });

  test("duplicate id is rejected with console.warn", () => {
    registerSidebarPanel(makePanel("dup"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    registerSidebarPanel(makePanel("dup"));
    expect(getSidebarPanels()).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("dup"));
    warnSpy.mockRestore();
  });

  test("getPanelById returns panel or undefined", () => {
    registerSidebarPanel(makePanel("find-me"));
    expect(getPanelById("find-me")).toBeDefined();
    expect(getPanelById("find-me")!.id).toBe("find-me");
    expect(getPanelById("nope")).toBeUndefined();
  });
});

describe("panel side registration (sidebar-placement delta)", () => {
  beforeEach(() => {
    resetSidebarRegistry();
  });

  test("the sessions panel registers on the left rail", () => {
    registerSidebarPanel(makePanel("sessions", "left"));
    registerSidebarPanel(makePanel("info"));

    const sessions = getPanelById("sessions")!;
    expect(isLeftRailPanel(sessions)).toBe(true);
    expect(isSurfacePanel(sessions)).toBe(false);
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
    // The left rail hosts sessions exactly as before this change.
    expect(getPanelsBySide("left").map((p) => p.id)).toEqual(["sessions"]);
  });

  test("a surface registered with a default zone appears in the rail's visible set", () => {
    registerSidebarPanel(makePanel("notes", undefined, "bottom"));
    registerSidebarPanel(makePanel("info"));

    const notes = getPanelById("notes")!;
    expect(isSurfacePanel(notes)).toBe(true);
    expect(panelDefaultZone(notes)).toBe("bottom");
    // The context rail lists every surface wherever the zone layout places
    // it: notes opens in the bottom zone.
    const visible = visibleRightPanels(getSurfacePanels(), {});
    expect(visible.map((p) => p.id)).toEqual(["notes", "info"]);
  });

  test("a surface registered without a default zone is a right-zone surface", () => {
    registerSidebarPanel(makePanel("plain"));
    const plain = getPanelById("plain")!;
    expect(isSurfacePanel(plain)).toBe(true);
    expect(isLeftRailPanel(plain)).toBe(false);
    expect(panelDefaultZone(plain)).toBe("right");
    expect(getPanelsBySide("right").map((p) => p.id)).toEqual(["plain"]);
    expect(getPanelsBySide("left")).toEqual([]);
  });

  test("getSurfacePanels lists surfaces in registration order", () => {
    registerSidebarPanel(makePanel("sessions", "left"));
    registerSidebarPanel(makePanel("info"));
    registerSidebarPanel(makePanel("files"));

    expect(getSurfacePanels().map((p) => p.id)).toEqual(["info", "files"]);
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
  });
});

describe("parked panels (left-rail membership)", () => {
  beforeEach(() => {
    resetSidebarRegistry();
    registerSidebarPanel(makePanel("sessions", "left"));
    registerSidebarPanel(makePanel("info"));
    registerSidebarPanel(makePanel("files"));
    registerSidebarPanel(makePanel("git"));
  });

  test("a parked panel leaves the surfaces and joins the rail", () => {
    expect(parkOnLeftRail("git")).toBe(true);

    expect(getSurfacePanels().map((p) => p.id)).toEqual(["info", "files"]);
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions", "git"]);
    expect(isSurfacePanel(getPanelById("git")!)).toBe(false);
    expect(isLeftRailPanel(getPanelById("git")!)).toBe(false);
  });

  test("parked panels follow the registered ones, in join order", () => {
    parkOnLeftRail("git");
    parkOnLeftRail("info");

    expect(getLeftRailPanels().map((p) => p.id)).toEqual([
      "sessions",
      "git",
      "info",
    ]);
    expect(getPanelsBySide("left").map((p) => p.id)).toEqual([
      "sessions",
      "git",
      "info",
    ]);
    expect(getPanelsBySide("right").map((p) => p.id)).toEqual(["files"]);
  });

  test("a returned panel is a surface again", () => {
    parkOnLeftRail("git");
    expect(unparkFromLeftRail("git")).toBe(true);

    expect(getSurfacePanels().map((p) => p.id)).toEqual([
      "info",
      "files",
      "git",
    ]);
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
  });

  test("a parked panel leaves the rail's visible set", () => {
    parkOnLeftRail("git");

    expect(visibleRightPanels(getSurfacePanels(), {}).map((p) => p.id)).toEqual(
      ["info", "files"],
    );
  });

  test("resetting the registry clears the parked panels", () => {
    parkOnLeftRail("git");
    resetSidebarRegistry();
    registerSidebarPanel(makePanel("sessions", "left"));
    registerSidebarPanel(makePanel("git"));

    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
    expect(getSurfacePanels().map((p) => p.id)).toEqual(["git"]);
  });
});

describe("right rail composition helpers", () => {
  const registry = [
    makePanel("info"),
    makePanel("files"),
    makePanel("search"),
    makePanel("git"),
  ];

  test("empty persisted state keeps registration order and shows everything", () => {
    expect(visibleRightPanels(registry, {})).toEqual(registry);
    expect(
      visibleRightPanels(registry, { rightOrder: [], rightHidden: [] }),
    ).toEqual(registry);
  });

  test("a saved order reorders the rail", () => {
    const visible = visibleRightPanels(registry, {
      rightOrder: ["git", "info", "files", "search"],
    });
    expect(visible.map((p) => p.id)).toEqual([
      "git",
      "info",
      "files",
      "search",
    ]);
  });

  test("unknown and duplicate ids in the saved order are dropped", () => {
    const visible = visibleRightPanels(registry, {
      rightOrder: ["ghost", "info", "info", "gone"],
    });
    // "info" first (saved), then the rest in registration order.
    expect(visible.map((p) => p.id)).toEqual([
      "info",
      "files",
      "search",
      "git",
    ]);
  });

  test("a later-registered panel appends after the saved order", () => {
    const saved = ["git", "info", "files", "search"];
    const grown = [...registry, makePanel("tasks")];
    const visible = visibleRightPanels(grown, { rightOrder: saved });
    expect(visible.map((p) => p.id)).toEqual([
      "git",
      "info",
      "files",
      "search",
      "tasks",
    ]);
  });

  test("the hidden set removes panels from rail and digit order", () => {
    const visible = visibleRightPanels(registry, {
      rightOrder: ["git", "info", "files", "search"],
      rightHidden: ["info"],
    });
    expect(visible.map((p) => p.id)).toEqual(["git", "files", "search"]);
  });

  test("hiding every panel empties the rail", () => {
    expect(
      visibleRightPanels(registry, {
        rightHidden: ["info", "files", "search", "git"],
      }),
    ).toEqual([]);
  });

  test("sortRightPanels keeps hidden panels in the ordered set for the dialog", () => {
    const sorted = sortRightPanels(registry, [
      "git",
      "info",
      "files",
      "search",
    ]);
    expect(sorted.map((p) => p.id)).toEqual(["git", "info", "files", "search"]);
    // Hidden panels remain in the full sorted registry view (dialog lists
    // visible and hidden alike).
    expect(sorted).toHaveLength(4);
  });
});
