import { beforeEach, describe, expect, test } from "vitest";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "../components/shell/SessionSidebar";
import {
  loadActivePanels,
  resolveLeftPanel,
  resolveSidebarView,
  saveActivePanels,
  saveLeftRailMembers,
} from "../sidebarPersistence";
import {
  getLeftRailMembers,
  hydrateLeftRailMembers,
  resetLeftRailMembers,
} from "../surface/leftRailMembership";
import type { SidebarPanelDef } from "../surface/SidebarRegistry";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  visibleRightPanels,
} from "../surface/SidebarRegistry";

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: null as any,
  label: id,
  content: (() => null) as any,
});

describe("sidebarPersistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("saveActivePanels stores the session sidebar state as JSON", () => {
    saveActivePanels({ leftOpen: true, leftWidth: 300 });
    expect(localStorage.getItem("ttyd-sidebar-active")).toBe(
      '{"leftOpen":true,"leftWidth":300}',
    );
    expect(loadActivePanels()).toEqual({ leftOpen: true, leftWidth: 300 });
  });

  test("the sidebar's closed state persists explicitly", () => {
    saveActivePanels({ leftOpen: false, leftWidth: 280 });
    expect(loadActivePanels()).toEqual({ leftOpen: false, leftWidth: 280 });
    expect(resolveSidebarView(loadActivePanels())).toEqual({
      open: false,
      width: 280,
    });
  });

  test("the legacy left id is never written", () => {
    // The `left` field is only ever read — to migrate profiles saved before
    // the sidebar — never written.
    saveActivePanels({ leftOpen: true, leftWidth: 280 });
    expect(localStorage.getItem("ttyd-sidebar-active")).not.toContain('"left"');
  });

  test("the right side no longer persists a single panel id", () => {
    // The zone store owns the right side's selection (its own key); the
    // legacy `right` field is only ever read — by the zone store's one-way
    // migration seed — never written.
    saveActivePanels({ leftOpen: false, leftWidth: 280 });
    expect(localStorage.getItem("ttyd-sidebar-active")).toBe(
      '{"leftOpen":false,"leftWidth":280}',
    );
  });

  test("loadActivePanels returns empty state when nothing stored", () => {
    expect(loadActivePanels()).toEqual({});
  });

  test("legacy bare panel id migrates to the left field", () => {
    localStorage.setItem("ttyd-sidebar-active", "files");
    expect(loadActivePanels()).toEqual({ left: "files" });
  });

  test("legacy left id migrates to open", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"left":"sessions","right":"files"}',
    );
    expect(resolveSidebarView(loadActivePanels())).toEqual({
      open: true,
      width: SIDEBAR_DEFAULT_WIDTH,
    });
  });

  test("legacy null left migrates to closed", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"left":null}');
    expect(resolveSidebarView(loadActivePanels()).open).toBe(false);
  });

  test("a fresh profile starts open at the default width", () => {
    // Nothing persisted at all: absent leftOpen AND absent legacy left.
    expect(resolveSidebarView(loadActivePanels())).toEqual({
      open: true,
      width: SIDEBAR_DEFAULT_WIDTH,
    });
  });

  test("leftOpen wins over the legacy left id", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"left":null,"leftOpen":true,"leftWidth":320}',
    );
    expect(resolveSidebarView(loadActivePanels())).toEqual({
      open: true,
      width: 320,
    });
  });

  test("an out-of-bounds width clamps to the sidebar's bounds", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"leftWidth":40}');
    expect(resolveSidebarView(loadActivePanels()).width).toBe(
      SIDEBAR_MIN_WIDTH,
    );
    localStorage.setItem("ttyd-sidebar-active", '{"leftWidth":9000}');
    expect(resolveSidebarView(loadActivePanels()).width).toBe(
      SIDEBAR_MAX_WIDTH,
    );
  });

  test("malformed left state falls back to defaults", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"leftOpen":"yes","leftWidth":"wide"}',
    );
    expect(resolveSidebarView(loadActivePanels())).toEqual({
      open: true,
      width: SIDEBAR_DEFAULT_WIDTH,
    });
  });

  test("malformed JSON falls back to empty state", () => {
    localStorage.setItem("ttyd-sidebar-active", "{not json");
    expect(loadActivePanels()).toEqual({});
    expect(resolveSidebarView(loadActivePanels()).open).toBe(true);
  });

  test("rail order and hidden set round-trip through the same key", () => {
    saveActivePanels({
      leftOpen: true,
      leftWidth: 300,
      rightOrder: ["git", "info", "files", "search"],
      rightHidden: ["search"],
    });
    expect(loadActivePanels()).toEqual({
      leftOpen: true,
      leftWidth: 300,
      rightOrder: ["git", "info", "files", "search"],
      rightHidden: ["search"],
    });
    // One key governs the whole rail: no second storage entry appeared.
    expect(localStorage.length).toBe(1);
  });

  test("the hover-preview setting round-trips, and absent reads as on", () => {
    saveActivePanels({
      leftOpen: true,
      leftWidth: 300,
      rightOrder: [],
      rightHidden: [],
      railPeek: false,
    });
    expect(loadActivePanels().railPeek).toBe(false);

    saveActivePanels({ leftOpen: true, leftWidth: 300, railPeek: true });
    expect(loadActivePanels().railPeek).toBe(true);

    // A profile written before the setting: nothing stored, so the shell's
    // default — the affordance on — stands.
    localStorage.setItem("ttyd-sidebar-active", '{"leftOpen":true}');
    expect(loadActivePanels().railPeek).toBeUndefined();
  });

  test("a non-boolean hover-preview setting is dropped at read time", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"railPeek":"yes"}');
    expect(loadActivePanels().railPeek).toBeUndefined();
  });

  test("profiles saved before the rail fields read with defaults", () => {
    // An old profile stores only the per-side active panels.
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"left":"sessions","right":"files"}',
    );
    const saved = loadActivePanels();
    expect(saved.rightOrder).toBeUndefined();
    expect(saved.rightHidden).toBeUndefined();
    // Absent fields resolve to registration order / nothing hidden.
    const panels = [makePanel("info"), makePanel("git")];
    expect(visibleRightPanels(panels, saved).map((p) => p.id)).toEqual([
      "info",
      "git",
    ]);
  });

  test("non-string entries in the rail fields are dropped at read time", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"left":"l","right":null,"rightOrder":["git",7],"rightHidden":"search"}',
    );
    const saved = loadActivePanels();
    expect(saved.rightOrder).toBeUndefined();
    expect(saved.rightHidden).toBeUndefined();
    expect(saved.left).toBe("l");
    expect(saved.right).toBeNull();
  });

  test("values that do not look like JSON objects read as legacy ids", () => {
    // Only `{`-prefixed values are JSON state; anything else migrates as a
    // legacy bare id — which for the left side means the sidebar was open.
    localStorage.setItem("ttyd-sidebar-active", '"quoted"');
    const saved = loadActivePanels();
    expect(saved).toEqual({ left: '"quoted"' });
    expect(resolveSidebarView(saved).open).toBe(true);
  });

  test("fields with wrong types are dropped", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"left":42,"right":"files"}');
    expect(loadActivePanels()).toEqual({ right: "files" });
  });

  test("loadActivePanels handles localStorage unavailable", () => {
    const original = globalThis.localStorage;
    // Mock localStorage to throw
    Object.defineProperty(globalThis, "localStorage", {
      get: () => {
        throw new Error("SecurityError");
      },
      configurable: true,
    });
    expect(loadActivePanels()).toEqual({});
    Object.defineProperty(globalThis, "localStorage", {
      get: () => original,
      configurable: true,
    });
  });
});

describe("the panels parked on the left rail", () => {
  beforeEach(() => {
    localStorage.clear();
    resetSidebarRegistry();
    resetLeftRailMembers();
    registerSidebarPanel(makePanel("sessions"));
    registerSidebarPanel(makePanel("git"));
    registerSidebarPanel(makePanel("editor"));
  });

  test("round-trip through the same key", () => {
    saveLeftRailMembers(["git"]);

    expect(loadActivePanels().leftMembers).toEqual(["git"]);
    expect(localStorage.length).toBe(1);
  });

  test("a shell-layout save preserves the parked panels", () => {
    saveLeftRailMembers(["git"]);
    saveActivePanels({ leftOpen: true, leftWidth: 300 });

    const saved = loadActivePanels();
    expect(saved.leftMembers).toEqual(["git"]);
    expect(saved.leftOpen).toBe(true);
    expect(saved.leftWidth).toBe(300);
  });

  test("a membership save preserves the shell layout's fields", () => {
    saveActivePanels({ leftOpen: false, leftWidth: 280, leftPanel: "git" });
    saveLeftRailMembers(["git"]);

    const saved = loadActivePanels();
    expect(saved.leftOpen).toBe(false);
    expect(saved.leftWidth).toBe(280);
    expect(saved.leftPanel).toBe("git");
    expect(saved.leftMembers).toEqual(["git"]);
  });

  test("hydrating the loaded profile drops ids that no longer register", () => {
    saveLeftRailMembers(["git", "ghost", "editor"]);

    hydrateLeftRailMembers(loadActivePanels().leftMembers ?? []);

    expect(getLeftRailMembers()).toEqual(["git"]);
  });

  test("malformed entries are dropped at read time", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      '{"leftMembers":["git",7,"","editor"]}',
    );
    expect(loadActivePanels().leftMembers).toBeUndefined();

    localStorage.setItem("ttyd-sidebar-active", '{"leftMembers":"git"}');
    expect(loadActivePanels().leftMembers).toBeUndefined();
  });

  test("a profile saved before parking reads as nothing parked", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"leftOpen":true}');
    expect(loadActivePanels().leftMembers).toBeUndefined();
  });
});

describe("the left rail's active panel id", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("round-trips through the same key", () => {
    saveActivePanels({ leftOpen: true, leftWidth: 300, leftPanel: "projects" });
    expect(loadActivePanels().leftPanel).toBe("projects");
  });

  test("a profile saved before the rail hosted several panels names none", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"leftOpen":true}');
    expect(loadActivePanels().leftPanel).toBeUndefined();
  });

  test("a non-string or empty id is dropped at read time", () => {
    localStorage.setItem("ttyd-sidebar-active", '{"leftPanel":42}');
    expect(loadActivePanels().leftPanel).toBeUndefined();
    localStorage.setItem("ttyd-sidebar-active", '{"leftPanel":""}');
    expect(loadActivePanels().leftPanel).toBeUndefined();
  });

  test("the saved id resolves to the panel it names", () => {
    const panels = [makePanel("sessions"), makePanel("projects")];
    expect(resolveLeftPanel(panels, "projects")?.id).toBe("projects");
  });

  test("a stale id falls back to the first registered panel", () => {
    const panels = [makePanel("sessions"), makePanel("projects")];
    expect(resolveLeftPanel(panels, "gone")?.id).toBe("sessions");
  });

  test("an absent id falls back to the first registered panel", () => {
    const panels = [makePanel("sessions"), makePanel("projects")];
    expect(resolveLeftPanel(panels, undefined)?.id).toBe("sessions");
    expect(resolveLeftPanel(panels, null)?.id).toBe("sessions");
  });

  test("no registered left-rail panel resolves to nothing", () => {
    expect(resolveLeftPanel([], "projects")).toBeUndefined();
  });
});
