import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { isServerAvailable } = vi.hoisted(() => ({
  isServerAvailable: vi.fn(() => true),
}));
const { createSession, openTerminalSession } = vi.hoisted(() => ({
  createSession: vi.fn(
    async (_name: string, _options?: { project?: string; cwd?: string }) =>
      true,
  ),
  openTerminalSession: vi.fn((_name: string) => {}),
}));

vi.mock("../../../server/endpoint", () => ({ isServerAvailable }));
vi.mock("../../../dock/sessionActions", () => ({
  createSession,
  openTerminalSession,
}));

vi.mock("../../../server/actions", () => ({
  startServer: vi.fn(async () => ({ ok: true })),
}));

vi.mock("../../../settings/settingsIntents", () => ({
  requestSettingsOpen: vi.fn(),
}));

import { projectsApi } from "../../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../../projects/projectsStore";
import { WelcomePage } from "../WelcomePage";

/** The device-local list: two projects, the default one active. */
function seedProjects() {
  localStorage.setItem(
    "ttyd-projects",
    JSON.stringify({
      projects: [
        { id: "default", alias: "Core", path: "/srv/project" },
        { id: "project-1", alias: "Docs", path: "/srv/docs" },
      ],
      activeId: "default",
      collapsed: [],
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  __resetProjectsForTests();
  isServerAvailable.mockReturnValue(true);
  createSession.mockClear();
  openTerminalSession.mockClear();
  // jsdom lacks the observers the kit popup measures through.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WelcomePage", () => {
  it("names the server as the first action when the shell is offline", () => {
    isServerAvailable.mockReturnValue(false);
    render(<WelcomePage />);

    expect(screen.getByTestId("server-offline")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start server" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Server settings" }),
    ).toBeTruthy();
    // The session form belongs to a live server; it must not render offline.
    expect(screen.queryByPlaceholderText("Session name (optional)")).toBeNull();
  });

  it("starts a session in the active project", async () => {
    seedProjects();
    const user = userEvent.setup();
    render(<WelcomePage />);

    await user.type(screen.getByLabelText("Session name"), "work");
    await user.click(screen.getByRole("button", { name: "New session" }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession).toHaveBeenCalledWith("work", {
      project: "default",
      cwd: "",
    });
    expect(openTerminalSession).toHaveBeenCalledWith("work");
  });

  it("starts a session in a chosen project and leaves the active one alone", async () => {
    seedProjects();
    const user = userEvent.setup();
    render(<WelcomePage />);

    await user.click(screen.getByLabelText("Project"));
    await user.click(await screen.findByRole("option", { name: "Docs" }));
    await user.click(screen.getByRole("button", { name: "New session" }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession).toHaveBeenCalledWith(expect.any(String), {
      project: "project-1",
      cwd: "",
    });
    // Choosing a project here scopes the new session only.
    expect(projectsApi.activeId).toBe("default");
  });

  it("creates a plain session when the server offers no projects", async () => {
    const user = userEvent.setup();
    render(<WelcomePage />);

    expect(screen.queryByLabelText("Project")).toBeNull();
    await user.click(screen.getByRole("button", { name: "New session" }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("renders no decorative art", () => {
    seedProjects();
    const { container } = render(<WelcomePage />);

    expect(container.querySelector(".welcome-terminal")).toBeNull();
    expect(container.querySelector(".welcome-aura")).toBeNull();
    expect(screen.getByRole("button", { name: "New session" })).toBeTruthy();
  });
});
