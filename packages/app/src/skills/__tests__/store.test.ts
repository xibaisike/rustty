import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetSkillsForTests,
  __resetSkillsPrefsForTests,
  enabledSkillIds,
  getSkillsState,
  isSkillEnabled,
  loadSkills,
  missingSkillIds,
  pruneMissingSkills,
  resetSkillsEnabled,
  setSkillEnabled,
} from "../store";

const skills = [
  {
    id: "project:.agents:alpha",
    name: "Alpha",
    description: "First.",
    source: "project",
    rootLabel: ".agents/skills",
  },
  {
    id: "user:.pi:beta",
    name: "Beta",
    description: "",
    source: "user",
    rootLabel: ".pi/agent/skills",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  window.localStorage.clear();
  __resetSkillsPrefsForTests();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("skills store", () => {
  it("loads the discovery listing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ skills }))),
    );
    await loadSkills();
    const state = getSkillsState();
    expect(state.status).toBe("ready");
    expect(state.skills.map((skill) => skill.id)).toEqual([
      "project:.agents:alpha",
      "user:.pi:beta",
    ]);
  });

  it("drops entries that are not a complete listing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({ skills: [skills[0], { id: "x" }, null, "nope"] }),
        ),
      ),
    );
    await loadSkills();
    expect(getSkillsState().skills).toHaveLength(1);
  });

  it("reports a load failure without clearing the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({}, 500))),
    );
    await loadSkills();
    expect(getSkillsState().status).toBe("error");
    expect(getSkillsState().error).toContain("500");
  });

  it("persists the enabled ids per device", () => {
    setSkillEnabled("project:.agents:alpha", true);
    setSkillEnabled("user:.pi:beta", true);
    setSkillEnabled("project:.agents:alpha", false);
    expect(isSkillEnabled("project:.agents:alpha")).toBe(false);
    expect(enabledSkillIds()).toEqual(["user:.pi:beta"]);
    expect(window.localStorage.getItem("ttyd-skills-enabled")).toContain(
      "user:.pi:beta",
    );
  });

  it("keeps unknown enabled ids until the user prunes them", async () => {
    setSkillEnabled("project:.agents:gone", true);
    setSkillEnabled("user:.pi:beta", true);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ skills }))),
    );
    await loadSkills();
    expect(missingSkillIds()).toEqual(["project:.agents:gone"]);

    pruneMissingSkills();
    expect(enabledSkillIds()).toEqual(["user:.pi:beta"]);
    expect(missingSkillIds()).toEqual([]);
  });

  it("clears every id on reset", () => {
    setSkillEnabled("user:.pi:beta", true);
    resetSkillsEnabled();
    expect(enabledSkillIds()).toEqual([]);
    expect(isSkillEnabled("user:.pi:beta")).toBe(false);
  });

  it("falls back to defaults when the stored value is corrupt", () => {
    window.localStorage.setItem("ttyd-skills-enabled", "not json");
    __resetSkillsForTests();
    expect(getSkillsState().enabled).toEqual([]);
  });
});
