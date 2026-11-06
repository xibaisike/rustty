import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resetSharedGitQueryStore } from "../../components/git/sharedGitQueryStore";
import { SessionInfoSection } from "../../components/info/SessionInfoSection";
import {
  type ChangesResponse,
  fetchBranches,
  fetchChanges,
  fetchRepositoryContext,
  fetchStashes,
  fetchTags,
  type RepositoryContext,
} from "../../utils/gitApi";
import { ContextPanelRail } from "../adapters/ContextRail";
import { useActiveSession } from "../controller/ActiveSessionController";
import {
  activateSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";

// Repository watch is an EventSource hub; jsdom has none (same seam as the
// shared-store tests).
vi.mock("../../components/filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

vi.mock("../../utils/gitApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/gitApi")>();
  return {
    ...actual,
    fetchRepositoryContext: vi.fn(),
    fetchChanges: vi.fn(),
    fetchBranches: vi.fn(),
    fetchStashes: vi.fn(),
    fetchTags: vi.fn(),
  };
});

const context: RepositoryContext = {
  state: "ready",
  repository: "/repo",
  head: "abc123",
};
const branches = {
  truncated: false,
  branches: [
    {
      name: "main",
      remote: false,
      current: true,
      commit: "abc123",
      reachableCommits: 1,
      ahead: 0,
      behind: 0,
    },
  ],
};
const stashes = { entries: [], truncated: false };

function changesWith(n: number): ChangesResponse {
  return {
    entries: Array.from({ length: n }, (_, i) => ({
      path: `src/f${i}.ts`,
      oldPath: null,
      states: ["unstaged"],
    })),
    clean: n === 0,
    truncated: false,
  };
}

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id.charAt(0).toUpperCase() + id.slice(1),
  description: `${id} description`,
  content: () => null,
  position: "right",
});

const panels = [makePanel("info"), makePanel("files"), makePanel("git")];

/** The publish/activate affordance, kept as a component so tests can drive
 * the active session inside the provider. */
function Activator({ cwd = "/repo" }: { cwd?: string }) {
  const { publishSessionMeta, activateSession } = useActiveSession();
  return (
    <button
      onClick={() => {
        publishSessionMeta("s1", {
          cwd,
          git_branch: "main",
          git_commit: "abc123",
          shell: null,
        });
        activateSession("s1");
      }}
    >
      start
    </button>
  );
}

function Harness() {
  return (
    <>
      <Activator />
      <ContextPanelRail panels={panels} onTogglePanel={() => {}} />
    </>
  );
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  for (const panel of panels) registerSidebarPanel(panel);
  resetSharedGitQueryStore();
  vi.mocked(fetchRepositoryContext).mockResolvedValue(context);
  vi.mocked(fetchChanges).mockResolvedValue(changesWith(3));
  vi.mocked(fetchBranches).mockResolvedValue(branches as never);
  vi.mocked(fetchStashes).mockResolvedValue(stashes as never);
  vi.mocked(fetchTags).mockResolvedValue({ tags: [], truncated: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function startSession() {
  fireEvent.click(screen.getByText("start"));
  await waitFor(() => expect(vi.mocked(fetchChanges)).toHaveBeenCalled());
}

/** The rail shows the badge only while the Info surface is not on screen;
 * activating git in the right zone is how the shell leaves that state. */
function activateGitSurface() {
  act(() => activateSurface("git"));
}

function badge(container: HTMLElement) {
  return container.querySelector(".ttyd-context-rail__badge");
}

describe("context rail git change-count badge", () => {
  test("dirty repository renders the count and folds it into the accessible name", async () => {
    const { container } = render(<Harness />);
    activateGitSurface();
    await startSession();

    expect(badge(container)?.textContent).toBe("3");
    const gitButton = screen.getByRole("button", {
      name: "Git, 3 changed files",
    });
    expect(gitButton).toBeTruthy();
    // Other icons keep their plain labels.
    expect(screen.getByRole("button", { name: "Files" })).toBeTruthy();
  });

  test("a single change uses singular wording", async () => {
    vi.mocked(fetchChanges).mockResolvedValue(changesWith(1));
    const { container } = render(<Harness />);
    activateGitSurface();
    await startSession();

    expect(badge(container)?.textContent).toBe("1");
    expect(
      screen.getByRole("button", { name: "Git, 1 changed file" }),
    ).toBeTruthy();
  });

  test("large counts cap at 99+ on the chip", async () => {
    vi.mocked(fetchChanges).mockResolvedValue(changesWith(120));
    const { container } = render(<Harness />);
    activateGitSurface();
    await startSession();

    expect(badge(container)?.textContent).toBe("99+");
    // The accessible name carries the real count.
    expect(
      screen.getByRole("button", { name: "Git, 120 changed files" }),
    ).toBeTruthy();
  });

  test("clean repository shows no badge", async () => {
    vi.mocked(fetchChanges).mockResolvedValue(changesWith(0));
    const { container } = render(<Harness />);
    activateGitSurface();
    await startSession();

    expect(badge(container)).toBeNull();
    expect(screen.getByRole("button", { name: "Git" })).toBeTruthy();
  });

  test("a session outside a repository shows no badge", async () => {
    vi.mocked(fetchRepositoryContext).mockResolvedValue({
      state: "notARepository",
    });
    const { container } = render(<Harness />);
    activateGitSurface();
    fireEvent.click(screen.getByText("start"));
    await waitFor(() =>
      expect(vi.mocked(fetchRepositoryContext)).toHaveBeenCalled(),
    );

    expect(badge(container)).toBeNull();
  });

  test("the badge is suppressed while the Info surface is on screen", async () => {
    const { container } = render(<Harness />);
    await startSession();

    // Fresh profile: info is the right zone's active surface — the count is
    // on screen there, so the rail stays quiet.
    expect(badge(container)).toBeNull();
    expect(screen.getByRole("button", { name: "Git" })).toBeTruthy();
  });

  test("badge count joins the tooltip as its own line", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    activateGitSurface();
    await startSession();

    await user.hover(
      screen.getByRole("button", { name: "Git, 3 changed files" }),
    );
    const tip = await waitFor(() => {
      const el = document.querySelector('[data-slot="tooltip-content"]');
      if (!el) throw new Error("tooltip not open");
      return el as HTMLElement;
    });
    expect(tip.textContent).toContain("Git");
    expect(tip.textContent).toContain("git description");
    expect(tip.textContent).toContain("3 changed files");
  });

  test("Info panel and rail badge read the identical count from the shared store", async () => {
    render(
      <>
        <Activator />
        <ContextPanelRail panels={panels} onTogglePanel={() => {}} />
        <SessionInfoSection />
      </>,
    );
    activateGitSurface();
    await startSession();

    const badgeEl = screen
      .getByRole("navigation", { name: "Panel surfaces" })
      .querySelector(".ttyd-context-rail__badge");
    expect(badgeEl?.textContent).toBe("3");
    expect(screen.getByTestId("info-row-changes").textContent).toContain(
      "3 changed",
    );

    // One store, one set of queries: the second subscriber reused the
    // snapshot instead of re-fetching.
    await waitFor(() => {
      expect(vi.mocked(fetchChanges).mock.calls.length).toBe(1);
    });
  });
});
