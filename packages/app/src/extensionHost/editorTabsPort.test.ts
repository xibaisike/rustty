import type { UriComponents } from "@ttyx/extension-host";
import type { CodeEditorHandle } from "@ttyx/ui-kit/monaco";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../dock/controller/SurfaceZonesController";
import { EditorRegistry } from "./editorRegistry";
import { createEditorTabsPort } from "./editorTabsPort";
import { documentUri } from "./workspaceUri";

const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};

/** The events the registry subscribes to, standing in for Monaco's. */
const fakeHandle = (): CodeEditorHandle =>
  ({
    editor: {
      onDidChangeCursorSelection: () => ({ dispose() {} }),
      onDidScrollChange: () => ({ dispose() {} }),
      onDidFocusEditorText: () => ({ dispose() {} }),
    },
    model: { onDidChangeContent: () => ({ dispose() {} }) },
  }) as unknown as CodeEditorHandle;

let registry: EditorRegistry;
let port: ReturnType<typeof createEditorTabsPort>;
let dirty: boolean;

const mountEditor = (path: string): void => {
  registry.register({
    path,
    handle: fakeHandle(),
    isDirty: () => dirty,
    save: async () => true,
  });
};

beforeEach(() => {
  resetSurfaceZonesStoreForTests();
  window.localStorage.clear();
  registry = new EditorRegistry();
  dirty = false;
  port = createEditorTabsPort({ registry, root });
});

describe("editor tabs port", () => {
  it("reports every host that holds tabs as a group", () => {
    openSurface("editor", "notes.txt");
    openSurface("terminal", "session-1", { home: "right" });

    const groups = port.state();

    expect(groups.map((group) => group.id)).toEqual(["right", "center"]);
    expect(groups.map((group) => group.isActive)).toEqual([true, false]);
    expect(groups.map((group) => group.viewColumn)).toEqual([2, 0]);
  });

  it("reports an editor tab as the document it shows", () => {
    openSurface("editor", "docs/notes.txt");

    expect(port.state()[0].tabs).toEqual([
      {
        id: "editor::docs/notes.txt",
        label: "notes.txt",
        input: { kind: "document", uri: documentUri(root, "docs/notes.txt") },
        isDirty: false,
        isPinned: false,
        isPreview: false,
        isActive: true,
      },
    ]);
  });

  it("reports a tab's unsaved state from the editor that holds it", () => {
    mountEditor("notes.txt");
    openSurface("editor", "notes.txt");

    expect(port.state()[0].tabs[0].isDirty).toBe(false);
    dirty = true;
    expect(port.state()[0].tabs[0].isDirty).toBe(true);
  });

  it("reports a terminal tab as a terminal", () => {
    openSurface("terminal", "session-1");

    expect(port.state()[0].tabs[0]).toMatchObject({
      id: "terminal::session-1",
      label: "session-1",
      input: { kind: "terminal" },
    });
  });

  it("names the tab each group shows", () => {
    openSurface("editor", "a.txt");
    openSurface("editor", "b.txt");

    expect(port.state()[0].tabs.map((tab) => [tab.id, tab.isActive])).toEqual([
      ["editor::a.txt", false],
      ["editor::b.txt", true],
    ]);
  });

  it("reports the center as the active group while no tab is open", () => {
    expect(port.state()).toEqual([
      { id: "center", isActive: true, viewColumn: 0, tabs: [] },
    ]);
  });

  it("closes the tabs a call names", () => {
    openSurface("editor", "a.txt");
    openSurface("editor", "b.txt");

    expect(port.closeTabs(["editor::a.txt"])).toBe(true);
    expect(getSurfaceZonesState().tabs.center.map((tab) => tab.id)).toEqual([
      "b.txt",
    ]);
  });

  it("reports a tab it could not close", () => {
    openSurface("editor", "a.txt");

    expect(port.closeTabs(["editor::missing.txt"])).toBe(false);
    expect(port.closeTabs(["not a tab key"])).toBe(false);
    expect(getSurfaceZonesState().tabs.center).toHaveLength(1);
  });

  it("closes every tab of the groups a call names", () => {
    openSurface("editor", "a.txt");
    openSurface("terminal", "session-1", { home: "right" });

    expect(port.closeGroups(["right"])).toBe(true);
    expect(getSurfaceZonesState().tabs.right).toEqual([]);
    expect(getSurfaceZonesState().tabs.center).toHaveLength(1);
  });

  it("reports a group it does not have", () => {
    openSurface("editor", "a.txt");

    expect(port.closeGroups(["nowhere"])).toBe(false);
    expect(getSurfaceZonesState().tabs.center).toHaveLength(1);
  });

  it("tells listeners about dock and editor changes until they stop listening", () => {
    const listener = vi.fn();
    const stop = port.onDidChange(listener);

    openSurface("editor", "a.txt");
    const afterDock = listener.mock.calls.length;
    expect(afterDock).toBeGreaterThan(0);

    mountEditor("a.txt");
    expect(listener.mock.calls.length).toBeGreaterThan(afterDock);

    stop();
    const settled = listener.mock.calls.length;
    openSurface("editor", "b.txt");
    expect(listener.mock.calls.length).toBe(settled);
  });
});
