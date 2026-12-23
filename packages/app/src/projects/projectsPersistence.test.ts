import { beforeEach, describe, expect, test } from "vitest";

import { loadProjects, saveProjects } from "./projectsPersistence";

describe("projectsPersistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("round-trips the stored list, the active project and the collapsed groups", () => {
    saveProjects({
      projects: [
        { id: "default", alias: "Workspace", path: "/srv/project" },
        { id: "p-2", alias: "Docs", path: "/srv/docs" },
      ],
      activeId: "p-2",
      collapsed: ["p-2"],
    });

    expect(loadProjects()).toEqual({
      projects: [
        { id: "default", alias: "Workspace", path: "/srv/project" },
        { id: "p-2", alias: "Docs", path: "/srv/docs" },
      ],
      activeId: "p-2",
      collapsed: ["p-2"],
    });
  });

  test("reads an empty list when nothing is stored", () => {
    expect(loadProjects()).toEqual({
      projects: [],
      activeId: null,
      collapsed: [],
    });
  });

  test("ignores malformed storage instead of throwing", () => {
    localStorage.setItem("ttyd-projects", "{not json");
    expect(loadProjects()).toEqual({
      projects: [],
      activeId: null,
      collapsed: [],
    });

    localStorage.setItem("ttyd-projects", '"a string"');
    expect(loadProjects()).toEqual({
      projects: [],
      activeId: null,
      collapsed: [],
    });

    localStorage.setItem("ttyd-projects", "[]");
    expect(loadProjects()).toEqual({
      projects: [],
      activeId: null,
      collapsed: [],
    });
  });

  test("drops the entries that are not projects", () => {
    localStorage.setItem(
      "ttyd-projects",
      JSON.stringify({
        projects: [
          { id: "p-1", alias: "One", path: "/srv/one" },
          { id: 42, alias: "Two", path: "/srv/two" },
          { id: "p-3", path: "/srv/three" },
          null,
        ],
        activeId: 7,
      }),
    );

    const state = loadProjects();
    expect(state.projects).toEqual([
      { id: "p-1", alias: "One", path: "/srv/one" },
    ]);
    // A non-string active id reads as absent, not as a broken choice.
    expect(state.activeId).toBeNull();
  });

  test("reads a profile saved before the collapsed groups as none", () => {
    localStorage.setItem(
      "ttyd-projects",
      JSON.stringify({
        projects: [{ id: "p-1", alias: "One", path: "/srv/one" }],
        activeId: "p-1",
      }),
    );

    expect(loadProjects().collapsed).toEqual([]);
  });

  test("keeps only the collapsed ids that name a group, once each", () => {
    localStorage.setItem(
      "ttyd-projects",
      JSON.stringify({
        projects: [{ id: "p-1", alias: "One", path: "/srv/one" }],
        activeId: "p-1",
        collapsed: ["p-1", 42, "", null, "p-1"],
      }),
    );

    expect(loadProjects().collapsed).toEqual(["p-1"]);
  });

  test("reads a malformed collapsed set as none", () => {
    localStorage.setItem(
      "ttyd-projects",
      JSON.stringify({
        projects: [{ id: "p-1", alias: "One", path: "/srv/one" }],
        activeId: "p-1",
        collapsed: "p-1",
      }),
    );

    expect(loadProjects().collapsed).toEqual([]);
  });

  test("keeps an empty alias — it is a presentation choice, not a key", () => {
    saveProjects({
      projects: [{ id: "p-1", alias: "", path: "/srv/one" }],
      activeId: "p-1",
      collapsed: [],
    });
    expect(loadProjects().projects[0]?.alias).toBe("");
  });
});
