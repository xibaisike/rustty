import { beforeEach, describe, expect, test } from "vitest";
import { registerDefaultSidebarPanels } from "../../components/session";
import {
  getLeftRailPanels,
  getSurfacePanels,
  panelDefaultZone,
  resetSidebarRegistry,
} from "../surface/SidebarRegistry";

/** Minimal stand-in for the app config; registration only stores the panels'
 * content closures, which these tests never mount. */
const config = {
  wsBase: "ws://test/ws",
  tokenUrl: "/token",
  clientOptions: {},
  termOptions: {},
  flowControl: {},
} as never;

describe("default panel registrations (sidebar-placement delta)", () => {
  beforeEach(() => {
    resetSidebarRegistry();
    registerDefaultSidebarPanels(config);
  });

  test("the sessions panel stays on the left rail", () => {
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
  });

  test("info, files, search and git register as right-zone surfaces", () => {
    const surfaces = getSurfacePanels();
    // editor/diff/terminal: stage 3's multi-instance surfaces, registered so
    // zones can title them and the rail can list them (default right).
    // notebook: the agent-notebook surface (add-agent-notebook-mvp, 10.1).
    // output/ext-views: what the followed session's extensions write and
    // contribute (createOutputChannel / createTreeView).
    expect(surfaces.map((p) => p.id)).toEqual([
      "info",
      "files",
      "search",
      "git",
      "output",
      "ext-views",
      "editor",
      "diff",
      "terminal",
      "notebook",
    ]);
    for (const surface of surfaces) {
      expect(
        panelDefaultZone(surface),
        `surface "${surface.id}" does not default to the right zone`,
      ).toBe("right");
    }
  });

  test("info is the right zone's default surface", () => {
    expect(getSurfacePanels()[0]?.id).toBe("info");
  });

  test("every surface carries a tooltip description", () => {
    for (const surface of getSurfacePanels()) {
      expect(
        surface.description,
        `surface "${surface.id}" lacks a description`,
      )?.toBeTruthy();
    }
  });
});
