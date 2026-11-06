import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  useActiveSession,
} from "../../../dock/controller/ActiveSessionController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
} from "../../../dock/surface/SidebarRegistry";
import {
  onSidebarPanelRequest,
  type SidebarPanelRequest,
} from "../../../dock/sidebarActions";
import {
  resetSharedGitQueryStore,
} from "../../git/sharedGitQueryStore";
import {
  SessionInfoSection,
  SessionInfoSectionView,
  type SessionGitState,
} from "../SessionInfoSection";

// The container's repository watch is an EventSource hub; jsdom has none.
vi.mock("../../filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

const readyGit: SessionGitState = {
  kind: "ready",
  branch: "main",
  staged: 2,
  unstaged: 1,
  untracked: 3,
  total: 5,
  clean: false,
};

beforeEach(() => {
  resetSharedGitQueryStore();
  resetSidebarRegistry();
});

afterEach(cleanup);

describe("SessionInfoSectionView rows", () => {
  test("renders all four rows when metadata reports full context", () => {
    render(
      <SessionInfoSectionView
        active
        cwd="/workspace/project"
        shell="/bin/zsh"
        git={readyGit}
      />,
    );
    expect(screen.getByTestId("info-row-cwd").textContent).toContain(
      "/workspace/project",
    );
    expect(screen.getByTestId("info-row-shell").textContent).toContain(
      "/bin/zsh",
    );
    expect(screen.getByTestId("info-row-branch").textContent).toContain(
      "main",
    );
    expect(screen.getByTestId("info-row-changes").textContent).toContain(
      "5 changed · 2 staged · 1 unstaged · 3 untracked",
    );
  });

  test("shows a no-active-session placeholder without stale rows", () => {
    render(<SessionInfoSectionView active={false} git={{ kind: "noSession" }} />);
    expect(screen.getByTestId("info-no-session")).toBeTruthy();
    expect(screen.queryByTestId("info-row-cwd")).toBeNull();
    expect(screen.queryByTestId("info-row-branch")).toBeNull();
  });

  test("omits the shell row when metadata has not reported one", () => {
    render(
      <SessionInfoSectionView
        active
        cwd="/w"
        shell={null}
        git={readyGit}
      />,
    );
    expect(screen.queryByTestId("info-row-shell")).toBeNull();
    expect(screen.getByTestId("info-row-cwd")).toBeTruthy();
    expect(screen.getByTestId("info-row-branch")).toBeTruthy();
  });

  test("shows an explicit unknown state when the cwd is not reported", () => {
    render(
      <SessionInfoSectionView
        active
        cwd={undefined}
        shell={null}
        git={{ kind: "unknown" }}
      />,
    );
    const cwdRow = screen.getByTestId("info-row-cwd");
    expect(cwdRow.textContent).toContain("unknown");
    expect(cwdRow.textContent).not.toContain("/");
    // Git rows fall back to placeholders, not invented values.
    expect(screen.getByTestId("info-row-branch").textContent).toContain("—");
    expect(screen.getByTestId("info-row-changes").textContent).toContain("—");
  });

  test("shows a not-a-repository state while the cwd row keeps the directory", () => {
    render(
      <SessionInfoSectionView
        active
        cwd="/outside/repo"
        shell="/bin/sh"
        git={{ kind: "notARepository" }}
      />,
    );
    expect(screen.getByTestId("info-row-cwd").textContent).toContain(
      "/outside/repo",
    );
    expect(screen.getByTestId("info-row-branch").textContent).toContain(
      "Not a repository",
    );
    expect(screen.getByTestId("info-row-changes").textContent).toContain(
      "Not a repository",
    );
  });

  test("shows a clean state for a spotless repository", () => {
    render(
      <SessionInfoSectionView
        active
        cwd="/repo"
        shell={null}
        git={{ ...readyGit, clean: true, total: 0, staged: 0, unstaged: 0, untracked: 0 }}
      />,
    );
    expect(screen.getByTestId("info-row-changes").textContent).toContain(
      "Clean",
    );
  });
});

describe("SessionInfoSectionView interactions", () => {
  function stubClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    return writeText;
  }

  test("clicking the cwd row copies the working directory", () => {
    const writeText = stubClipboard();
    render(
      <SessionInfoSectionView
        active
        cwd="/workspace/project"
        shell={null}
        git={readyGit}
      />,
    );
    const row = screen.getByTestId("info-row-cwd");
    expect(row.getAttribute("title")).toContain("copy");
    fireEvent.click(row);
    expect(writeText).toHaveBeenCalledWith("/workspace/project");
  });

  test("clicking the branch row copies the branch name", () => {
    const writeText = stubClipboard();
    render(
      <SessionInfoSectionView
        active
        cwd="/w"
        shell={null}
        git={readyGit}
      />,
    );
    fireEvent.click(screen.getByTestId("info-row-branch"));
    expect(writeText).toHaveBeenCalledWith("main");
  });

  test("clicking the changes row requests the git panel on the right rail", () => {
    registerSidebarPanel({
      id: "git",
      icon: <span />,
      label: "Git",
      content: () => null,
      position: "right",
    });
    const requests: SidebarPanelRequest[] = [];
    const off = onSidebarPanelRequest((r) => requests.push(r));
    render(
      <SessionInfoSectionView
        active
        cwd="/w"
        shell={null}
        git={readyGit}
      />,
    );
    const row = screen.getByTestId("info-row-changes");
    expect(row.getAttribute("title")).toContain("Git changes");
    fireEvent.click(row);
    expect(requests).toEqual([{ side: "right", panelId: "git" }]);
    off();
    resetSidebarRegistry();
  });

  test("the changes-row request is a no-op when git is not registered right", () => {
    // No panels registered at all: the bus drops the request silently.
    const requests: SidebarPanelRequest[] = [];
    const off = onSidebarPanelRequest((r) => requests.push(r));
    render(
      <SessionInfoSectionView
        active
        cwd="/w"
        shell={null}
        git={readyGit}
      />,
    );
    fireEvent.click(screen.getByTestId("info-row-changes"));
    expect(requests).toEqual([]);
    off();
  });
});

/** Central state used as the wire-meta publisher for container tests. */
function SessionDriver({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

describe("SessionInfoSection container", () => {
  const meta = (cwd: string | null, shell: string | null = null) => ({
    cwd,
    git_branch: null,
    git_commit: null,
    shell,
  });

  function Driver() {
    const { publishSessionMeta, activateSession, deleteSession } =
      useActiveSession();
    return (
      <>
        <button
          onClick={() => {
            publishSessionMeta("a", meta("/workspace/a", "/bin/zsh"));
            activateSession("a");
          }}
        >
          activate a
        </button>
        <button
          onClick={() => {
            publishSessionMeta("b", meta("/workspace/b"));
            activateSession("b");
          }}
        >
          activate b
        </button>
        <button onClick={() => deleteSession("b")}>delete b</button>
        <SessionInfoSection />
      </>
    );
  }

  test("shows the no-session placeholder when only an editor has focus", () => {
    render(
      <SessionDriver>
        <SessionInfoSection />
      </SessionDriver>,
    );
    expect(screen.getByTestId("info-no-session")).toBeTruthy();
  });

  test("follows the active session and re-renders from its metadata", async () => {
    render(
      <SessionDriver>
        <Driver />
      </SessionDriver>,
    );

    act(() => screen.getByText("activate a").click());
    expect((await screen.findByTestId("info-row-cwd")).textContent).toContain(
      "/workspace/a",
    );
    expect(screen.getByTestId("info-row-shell").textContent).toContain(
      "/bin/zsh",
    );

    act(() => screen.getByText("activate b").click());
    expect(screen.getByTestId("info-row-cwd").textContent).toContain(
      "/workspace/b",
    );
    // Session b reported no shell: the row disappears with the switch.
    expect(screen.queryByTestId("info-row-shell")).toBeNull();

    act(() => screen.getByText("delete b").click());
    expect(screen.getByTestId("info-no-session")).toBeTruthy();
  });
});
