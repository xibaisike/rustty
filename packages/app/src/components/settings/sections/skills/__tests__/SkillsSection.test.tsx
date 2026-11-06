import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetSkillsForTests,
  __resetSkillsPrefsForTests,
  enabledSkillIds,
  loadSkills,
} from "../../../../../skills/store";
import { SkillsSection } from "../SkillsSection";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const listing = {
  skills: [
    {
      id: "project:.agents:alpha",
      name: "Alpha",
      description: "Does alpha things.",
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
  ],
};

beforeEach(() => {
  window.localStorage.clear();
  __resetSkillsPrefsForTests();
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SkillsSection", () => {
  it("groups discovered skills by root and source", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(listing))),
    );
    render(<SkillsSection />);

    expect(await screen.findByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Does alpha things.")).toBeTruthy();
    expect(screen.getByText("This project · .agents/skills")).toBeTruthy();
    expect(screen.getByText("Your account · .pi/agent/skills")).toBeTruthy();
    expect(screen.getByTestId("skills-summary").textContent).toContain(
      "No skills are enabled",
    );
  });

  it("enables a skill for this device and persists the id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(listing))),
    );
    render(<SkillsSection />);

    fireEvent.click(await screen.findByLabelText("Enable Alpha"));
    expect(enabledSkillIds()).toEqual(["project:.agents:alpha"]);
    expect(screen.getByTestId("skills-summary").textContent).toContain(
      "1 skill enabled",
    );

    fireEvent.click(screen.getByLabelText("Enable Beta"));
    expect(screen.getByTestId("skills-summary").textContent).toContain(
      "2 skills enabled",
    );
  });

  it("shows the stored enable state when the listing loads again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(listing))),
    );
    render(<SkillsSection />);
    fireEvent.click(await screen.findByLabelText("Enable Beta"));
    cleanup();

    __resetSkillsForTests();
    render(<SkillsSection />);
    expect(
      ((await screen.findByLabelText("Enable Beta")) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it("disables every skill with one action", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(listing))),
    );
    render(<SkillsSection />);
    fireEvent.click(await screen.findByLabelText("Enable Alpha"));
    fireEvent.click(screen.getByRole("button", { name: "Disable all" }));
    expect(enabledSkillIds()).toEqual([]);
    expect(
      (screen.getByLabelText("Enable Alpha") as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("explains an empty discovery result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ skills: [] }))),
    );
    render(<SkillsSection />);
    expect(await screen.findByText(/No skills found/)).toBeTruthy();
  });

  it("reports a discovery failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({}, 500))),
    );
    render(<SkillsSection />);
    expect((await screen.findByRole("alert")).textContent).toContain("500");
  });

  it("refreshes the listing on demand", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(listing)));
    vi.stubGlobal("fetch", fetchMock);
    render(<SkillsSection />);
    await screen.findByText("Alpha");
    const before = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(fetchMock.mock.calls.length).toBe(before + 1);
    await loadSkills();
  });
});
