import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { GitView } from "../src/surfaces/git-view/git-view";
import type { GitChange } from "../src/surfaces/git-view/types";

const changes: GitChange[] = [
  { path: "src/app.ts", oldPath: undefined, states: ["unstaged"] },
];

/**
 * The caller-owned strip above the changes column (bulk actions, overflow
 * menus): it appears only while a ready repository has changes.
 */
test("git-view: the changes header renders only with ready changes", () => {
  render(
    <GitView
      data-testid="git"
      repository={{ state: "ready", repository: "repo", branch: "main" }}
      changes={changes}
      selectedPath={null}
      readOnly
      changesHeader={<div>case actions</div>}
      onSelect={() => {}}
    />,
  );
  expect(screen.getByText("case actions")).toBeTruthy();
  cleanup();

  // Nothing to mutate in a clean worktree: no strip.
  render(
    <GitView
      repository={{ state: "ready", repository: "repo", branch: "main" }}
      changes={[]}
      selectedPath={null}
      readOnly
      changesHeader={<div>case actions</div>}
      onSelect={() => {}}
    />,
  );
  expect(screen.queryByText("case actions")).toBeNull();
  cleanup();

  // Unresolved discovery frames stay headerless as well.
  render(
    <GitView
      repository={{ state: "noRepository" }}
      changes={changes}
      selectedPath={null}
      readOnly
      changesHeader={<div>case actions</div>}
      onSelect={() => {}}
      onInitialize={() => {}}
    />,
  );
  expect(screen.queryByText("case actions")).toBeNull();
});

afterEach(() => cleanup());
