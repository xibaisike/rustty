// The git surface (change add-file-git-surfaces tasks 4.1-4.6).
// DOM contracts the spec names: changes group by state and a path reads once
// per group, row actions come from the change's state and a busy row refuses
// them without hiding them, the commit box fires only when the caller says so
// and explains itself when it may not, the repository states carry no rows,
// and the diff region belongs to whoever injected it.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import { GitChangeRow, actionsForChangeStates } from "../src/surfaces/git-view/git-change-row";
import { GitChangesPanel } from "../src/surfaces/git-view/git-changes-panel";
import { GitCommitBox } from "../src/surfaces/git-view/git-commit-box";
import { GitCleanState, GitDiscoveryErrorState, GitNoRepositoryState } from "../src/surfaces/git-view/git-states";
import { GitView } from "../src/surfaces/git-view/git-view";
import type { GitChange } from "../src/surfaces/git-view/types";

const change = (path: string, states: GitChange["states"], extra: Partial<GitChange> = {}): GitChange => ({
  path,
  states,
  index: states.includes("staged") ? "M" : " ",
  working_dir: states.includes("untracked") ? "?" : states.includes("unstaged") ? "M" : " ",
  ...extra,
});

const CHANGES: readonly GitChange[] = [
  change("src/index.ts", ["staged"]),
  change("src/app.tsx", ["unstaged"], { additions: 12, deletions: 3 }),
  change("README.md", ["unstaged"]),
  change("docs/guide.md", ["untracked"]),
  // Staged and then edited again: it reads in both groups it belongs to.
  change("src/side.ts", ["staged", "unstaged"]),
];

describe("GitChangeRow", () => {
  it("marks the status letter with its word and keeps the path in the name", () => {
    const { container } = render(<GitChangeRow change={change("src/app.tsx", ["unstaged"])} />);
    const mark = container.querySelector("[data-slot='git-change-row-status']") as HTMLElement;

    expect(mark).toHaveTextContent("M");
    expect(mark).toHaveAccessibleName("Modified");
    expect(mark.getAttribute("style")).toContain("var(--status-warning)");
    expect(screen.getByRole("treeitem", { name: /app\.tsx/ })).toHaveAttribute("data-change-path", "src/app.tsx");
  });

  it("renders no letter when the caller reported no porcelain columns", () => {
    const { container } = render(
      <GitChangeRow change={{ path: "src/a.ts", states: ["unstaged"] }} />,
    );

    expect(container.querySelector("[data-slot='git-change-row-status']")).toBeNull();
    expect(screen.getByRole("treeitem", { name: /a\.ts/ })).toBeInTheDocument();
  });

  it("offers the mutations its state accepts", () => {
    expect(actionsForChangeStates(["staged"])).toEqual(["unstage", "discard"]);
    expect(actionsForChangeStates(["unstaged"])).toEqual(["stage", "discard"]);
    expect(actionsForChangeStates(["untracked"])).toEqual(["stage", "discard"]);
  });

  it("reports a mutation without touching the change list", () => {
    const onAction = vi.fn();
    const onSelect = vi.fn();
    const target = change("src/app.tsx", ["unstaged"]);
    render(<GitChangeRow change={target} onAction={onAction} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    expect(onAction).toHaveBeenCalledWith(target, "stage");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("disables a busy row's actions without hiding them", () => {
    const onAction = vi.fn();
    render(
      <GitChangeRow change={change("src/app.tsx", ["unstaged"])} busy pendingAction="stage" onAction={onAction} />,
    );

    const stage = screen.getByRole("button", { name: "Stage" });
    expect(stage).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled();
    fireEvent.click(stage);
    expect(onAction).not.toHaveBeenCalled();
    // The in-flight action spins; the row says it is busy.
    expect(stage.querySelector("use")?.getAttribute("href")).toBe("#kit-loader");
    expect(screen.getByRole("treeitem")).toHaveAttribute("aria-busy", "true");
  });

  it("shows the directory that tells a same-named path apart", () => {
    const { container } = render(
      <GitChangeRow change={change("packages/ui/index.ts", ["unstaged"])} directory="ui" />,
    );

    expect(container.querySelector("[data-slot='git-change-row-meta']")).toHaveTextContent("ui");
  });

  it("carries line stats as meta", () => {
    const { container } = render(<GitChangeRow change={change("src/app.tsx", ["unstaged"], { additions: 4, deletions: 1 })} />);
    const stats = container.querySelector("[data-slot='git-change-row-stats']") as HTMLElement;

    expect(stats).toHaveTextContent("+4");
    expect(stats).toHaveTextContent("-1");
  });
});

describe("GitChangesPanel", () => {
  it("groups by state under a heading that counts its own rows", () => {
    const { container } = render(<GitChangesPanel changes={CHANGES} />);

    expect(screen.getAllByRole("tree", { hidden: true })).toHaveLength(1);
    for (const group of ["Staged", "Unstaged", "Untracked"]) {
      expect(screen.getByRole("button", { name: new RegExp(group) })).toBeInTheDocument();
    }
    const staged = container.querySelector("[data-slot='git-changes-group'][data-group='staged']") as HTMLElement;
    expect(within(staged).getByRole("treeitem", { name: /index\.ts/ })).toBeInTheDocument();
    // Two changed paths, plus the directory row that holds them.
    expect(staged.querySelectorAll("[data-change-path]")).toHaveLength(2);
    expect(staged.querySelector("[data-directory-path='src']")).toBeInTheDocument();
    expect(within(staged).getByRole("button", { name: /Staged/ })).toHaveTextContent("2");
  });

  it("lists a path once per group its states place it in", () => {
    const { container } = render(<GitChangesPanel changes={CHANGES} />);
    const staged = container.querySelector("[data-slot='git-changes-group'][data-group='staged']")!;
    const unstaged = container.querySelector("[data-slot='git-changes-group'][data-group='unstaged']")!;

    expect(within(staged as HTMLElement).getAllByRole("treeitem", { name: /side\.ts/ })).toHaveLength(1);
    expect(within(unstaged as HTMLElement).getAllByRole("treeitem", { name: /side\.ts/ })).toHaveLength(1);
    expect(within(unstaged as HTMLElement).queryAllByRole("treeitem", { name: /guide\.md/ })).toHaveLength(0);
  });

  it("drops an empty group and says so when all of them are", () => {
    const { container, rerender } = render(<GitChangesPanel changes={[change("a.ts", ["unstaged"])]} />);

    expect(container.querySelector("[data-group='staged']")).toBeNull();
    expect(container.querySelector("[data-group='untracked']")).toBeNull();
    expect(container.querySelector("[data-group='unstaged']")).toBeInTheDocument();

    rerender(<GitChangesPanel changes={[]} />);
    expect(container.querySelector("[data-slot='git-changes-panel']")).toHaveTextContent(
      "Nothing is modified, staged, or untracked.",
    );
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("collapses a group through the caller, not by itself", () => {
    const onToggleGroup = vi.fn();
    const { container, rerender } = render(
      <GitChangesPanel changes={CHANGES} openGroups={["staged", "unstaged", "untracked"]} onToggleGroup={onToggleGroup} />,
    );
    const unstaged = container.querySelector("[data-group='unstaged']")!;
    expect(within(unstaged as HTMLElement).getByRole("treeitem", { name: /README/ })).toBeInTheDocument();

    fireEvent.click(within(unstaged as HTMLElement).getByRole("button", { name: /Unstaged/ }));
    expect(onToggleGroup).toHaveBeenCalledWith("unstaged", false);
    // The click alone changed nothing.
    expect(within(unstaged as HTMLElement).getByRole("treeitem", { name: /README/ })).toBeInTheDocument();

    // The caller honors it.
    rerender(<GitChangesPanel changes={CHANGES} openGroups={["staged", "untracked"]} onToggleGroup={onToggleGroup} />);
    const collapsed = container.querySelector("[data-group='unstaged']")!;
    expect(within(collapsed as HTMLElement).queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("expands a collapsed directory chain through the caller", () => {
    const onToggleDirectory = vi.fn();
    const rows = [
      change("packages/ui/src/a.ts", ["unstaged"]),
      change("packages/ui/src/b.ts", ["unstaged"]),
      change("packages/web/src/c.ts", ["unstaged"]),
    ];
    // "packages" open and its compacted chains closed: the state a caller can
    // still be asked to advance. (With nothing open, the chains are inside a
    // collapsed row; with no list at all, every chain is open by default.)
    const { container } = render(
      <GitChangesPanel changes={rows} expandedDirectories={["packages"]} onToggleDirectory={onToggleDirectory} />,
    );

    const directory = container.querySelector("[data-directory-path='packages/ui/src']") as HTMLElement;
    expect(directory).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector('[data-change-path="packages/ui/src/a.ts"]')).toBeNull();

    fireEvent.click(directory);
    expect(onToggleDirectory).toHaveBeenCalledWith("packages/ui/src", true);
    // The caller still has to honor it.
    expect(directory).toHaveAttribute("aria-expanded", "false");
    // Same-named chains read with the folder that tells them apart.
    expect(container.querySelector("[data-directory-path='packages/web/src']")).toBeInTheDocument();
  });

  it("opens every chain when the caller has no expansion state to keep", () => {
    const { container } = render(
      <GitChangesPanel
        changes={[
          change("packages/ui/src/a.ts", ["unstaged"]),
          change("packages/web/src/c.ts", ["unstaged"]),
        ]}
      />,
    );

    expect(container.querySelector('[data-change-path="packages/ui/src/a.ts"]')).toBeInTheDocument();
    expect(container.querySelector('[data-change-path="packages/web/src/c.ts"]')).toBeInTheDocument();
    expect(container.querySelector("[data-directory-path='packages/ui/src']")).toHaveAttribute("aria-expanded", "true");
  });

  it("selects a change with the cursor keys and reports it", () => {
    const onSelect = vi.fn();
    const { container } = render(<GitChangesPanel changes={CHANGES} onSelect={onSelect} />);
    const first = container.querySelector<HTMLElement>('[data-change-path="src/index.ts"]')!;

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(first);

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ path: expect.any(String) }));
  });

  it("renders no mutation affordances when the host can only read", () => {
    const onAction = vi.fn();
    const { container } = render(<GitChangesPanel changes={CHANGES} readOnly onAction={onAction} />);

    // The rows are all there; only their verbs are gone.
    expect(screen.getAllByRole("treeitem").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[data-change-path]").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unstage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  });

  it("scrolls a populated list inside a constrained host", () => {
    const { container } = render(<GitChangesPanel changes={CHANGES} />);

    expect(container.querySelector("[data-slot='git-changes-panel']")).toHaveClass("overflow-y-auto");
  });

  it("is a tree of its own label", () => {
    const { container } = render(<GitChangesPanel changes={CHANGES} />);
    expect(container.querySelector("[data-slot='git-changes-panel']")).toHaveAccessibleName("Changes");
  });
});

describe("GitCommitBox", () => {
  it("reports every edit", () => {
    const onMessageChange = vi.fn();
    render(<GitCommitBox message="" commit={{ status: "ready" }} onMessageChange={onMessageChange} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "Fix it" } });
    expect(onMessageChange).toHaveBeenCalledWith("Fix it");
  });

  it("submits only when the caller reports it submittable", () => {
    const onCommit = vi.fn();
    const { rerender } = render(
      <GitCommitBox message="Fix it" commit={{ status: "blocked", reason: "Stage a change first" }} onCommit={onCommit} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    expect(onCommit).not.toHaveBeenCalled();

    rerender(<GitCommitBox message="Fix it" commit={{ status: "ready" }} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    expect(onCommit).toHaveBeenCalledWith("Fix it");
  });

  it("submits on Ctrl+Enter when it may", () => {
    const onCommit = vi.fn();
    render(<GitCommitBox message="Fix it" commit={{ status: "ready" }} onCommit={onCommit} />);

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledWith("Fix it");

    onCommit.mockClear();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("puts the reason in the accessible description when it cannot commit", () => {
    render(<GitCommitBox message="" commit={{ status: "blocked", reason: "Nothing staged" }} />);
    const button = screen.getByRole("button", { name: "Commit" });
    const describedBy = button.getAttribute("aria-describedby");

    expect(button).toBeDisabled();
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy as string)).toHaveTextContent("Nothing staged");
  });

  it("spins while the caller is busy and keeps the reason readable", () => {
    const { container } = render(<GitCommitBox message="Fix it" commit={{ status: "busy", reason: "Committing…" }} />);
    const button = screen.getByRole("button", { name: /Commit/ });

    expect(button).toBeDisabled();
    expect(container.querySelector("use")?.getAttribute("href")).toBe("#kit-loader");
    expect(container.querySelector("[data-slot='git-commit-box-reason']")).toHaveTextContent("Committing…");
  });
});

describe("repository states", () => {
  it("offers one recovery action for a missing repository and no rows", () => {
    const onInitialize = vi.fn();
    render(<GitNoRepositoryState onInitialize={onInitialize} />);

    expect(screen.getByText("Not a repository")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Initialize a repository" }));
    expect(onInitialize).toHaveBeenCalled();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("offers one recovery action for a failed discovery and no rows", () => {
    const onRetry = vi.fn();
    render(<GitDiscoveryErrorState onRetry={onRetry} />);

    expect(screen.getByText("Repository could not be read")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("shows the caller's message when discovery failed with one, and offers no action without a handler", () => {
    render(<GitDiscoveryErrorState message="git died" />);
    expect(screen.getByText("git died")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says a clean working tree is clean", () => {
    render(<GitCleanState />);
    expect(screen.getByText("Working tree clean")).toBeInTheDocument();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("shows no action at all when the caller has none to give", () => {
    render(<GitNoRepositoryState />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("GitView", () => {
  const ready = { state: "ready", repository: "ttyx", branch: "main", ahead: 2, behind: 0 } as const;

  it("names the repository, the branch and the comparison in the header", () => {
    const { container } = render(
      <GitView repository={ready} changes={CHANGES}>
        <p>diff</p>
      </GitView>,
    );
    const header = container.querySelector("[data-slot='git-view-header']")!;

    expect(within(header as HTMLElement).getByText("ttyx")).toBeInTheDocument();
    expect(within(header as HTMLElement).getByLabelText("Branch: main")).toHaveTextContent("main");
    expect(within(header as HTMLElement).getByText(/2 ahead/)).toBeInTheDocument();
    expect(container.querySelector("[data-slot='git-view-diff']")).toHaveAccessibleName("Diff");
  });

  it("renders the caller's diff pane unchanged and scrolls each column on its own", () => {
    const { container } = render(
      <GitView repository={ready} changes={CHANGES} selectedPath="src/app.tsx">
        <pre data-testid="diff">@@ a @@</pre>
      </GitView>,
    );
    const diff = container.querySelector("[data-slot='git-view-diff']") as HTMLElement;
    const changes = container.querySelector("[data-slot='git-view-changes']") as HTMLElement;

    expect(within(diff).getByTestId("diff")).toHaveTextContent("@@ a @@");
    expect(diff).not.toContainElement(changes);
    expect(changes.className).toContain("flex-col");
    expect(diff.className).toContain("overflow-hidden");
    expect(diff.className).toContain("flex-1");
    // The selected change is the one the pane is showing.
    expect(changes.querySelector('[data-change-path="src/app.tsx"]')).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the commit box visible and disabled when the tree is clean", () => {
    const { container } = render(
      <GitView repository={ready} changes={[]} commit={{ status: "blocked", reason: "Nothing to commit" }}>
        <p>diff</p>
      </GitView>,
    );

    expect(screen.getByText("Working tree clean")).toBeInTheDocument();
    expect(container.querySelector("[data-slot='git-commit-box']")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Commit" })).toBeDisabled();
    expect(screen.getByText("Nothing to commit")).toBeInTheDocument();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("defaults to a blocked commit with its own reason when nothing is staged", () => {
    const { container } = render(
      <GitView repository={ready} changes={[]}>
        <p>diff</p>
      </GitView>,
    );

    expect(screen.getByRole("button", { name: "Commit" })).toBeDisabled();
    expect(container.querySelector("[data-slot='git-commit-box-reason']")).toHaveTextContent("Stage a change to commit");
  });

  it("renders the repository states instead of the changes column", () => {
    const { container, rerender } = render(
      <GitView repository={{ state: "noRepository" }} changes={CHANGES}>
        <p>diff</p>
      </GitView>,
    );

    expect(screen.getByText("Not a repository")).toBeInTheDocument();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
    expect(container.querySelector("[data-slot='git-commit-box']")).toBeNull();

    rerender(
      <GitView repository={{ state: "error", message: "git is unhappy" }} changes={CHANGES}>
        <p>diff</p>
      </GitView>,
    );
    expect(screen.getByText("git is unhappy")).toBeInTheDocument();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("issues no request while mounted", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const onAction = vi.fn();
      render(
        <GitView repository={ready} changes={CHANGES} onAction={onAction} commit={{ status: "ready" }} onCommit={() => {}}>
          <p>diff</p>
        </GitView>,
      );

      fireEvent.click(screen.getAllByRole("button", { name: "Stage" })[0] as HTMLElement);
      fireEvent.click(screen.getByRole("button", { name: "Commit" }));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders overridden copy", () => {
    render(
      <UiKitProvider
        strings={{
          gitView: {
            unstaged: "Nicht gestaged",
            stage: "Hinzufügen",
            noChangesCommitReason: "Nichts bereitzustellen",
            change: {
              modified: "Geändert",
              new: "Neu",
              deleted: "Gelöscht",
              renamed: "Umbenannt",
              copied: "Kopiert",
              conflicted: "Konflikt",
              untracked: "Unverfolgt",
            },
          },
        }}
      >
        <GitView repository={ready} changes={[change("src/app.tsx", ["unstaged"])]}>
          <p>diff</p>
        </GitView>
      </UiKitProvider>,
    );

    expect(screen.getByRole("button", { name: /Nicht gestaged/ })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Geändert/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hinzufügen" })).toBeInTheDocument();
  });

  it("hides the changes column when the caller only wants the diff", () => {
    const { container } = render(
      <GitView repository={ready} changes={CHANGES} showChanges={false}>
        <p>diff</p>
      </GitView>,
    );

    expect(container.querySelector("[data-slot='git-view-changes']")).toBeNull();
    expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
  });

  it("leaves out mutations and the commit box when the host can only read", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(
      <GitView repository={ready} changes={CHANGES} readOnly onAction={onAction}>
        <p>diff</p>
      </GitView>,
    );

    // The changes column still reads; nothing in it mutates and the box is out.
    expect(container.querySelectorAll("[data-change-path]").length).toBeGreaterThan(0);
    expect(container.querySelector("[data-slot='git-commit-box']")).toBeNull();
    expect(screen.queryByRole("button", { name: "Stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unstage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();

    // A writable host keeps both: the same rows grow their verbs and the box.
    rerender(
      <GitView repository={ready} changes={CHANGES} onAction={onAction}>
        <p>diff</p>
      </GitView>,
    );
    expect(container.querySelector("[data-slot='git-commit-box']")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Stage" }).length).toBeGreaterThan(0);
  });

  it("puts the caller's controls in the header and the strip", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <GitView
        repository={ready}
        changes={CHANGES}
        headerActions={<button type="button">Fetch</button>}
        toolbar={<button type="button">Refresh</button>}
      >
        <p>diff</p>
      </GitView>,
    );

    const header = container.querySelector("[data-slot='git-view-header']") as HTMLElement;
    await user.click(within(header).getByRole("button", { name: "Fetch" }));
    expect(within(screen.getByRole("toolbar")).getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });
});
