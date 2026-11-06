import type { Meta } from "@storybook/react";

import type { GitChangesPanel } from "../../../src/surfaces/git-view/git-changes-panel";
import type { GitChange } from "../../../src/surfaces/git-view/types";

/**
 * A working tree with something of everything: staged edits and an addition,
 * unstaged modifications and a deletion, a conflict, untracked files, and one
 * path that is both staged and unstaged so it lands in two groups. The same
 * fixture the GitView pages read.
 */
export const CHANGES: readonly GitChange[] = [
  {
    path: "src/api.rs",
    states: ["staged"],
    index: "M",
    working_dir: " ",
    additions: 4,
    deletions: 1,
  },
  {
    path: "src/git_service.rs",
    states: ["staged"],
    index: "A",
    working_dir: " ",
  },
  {
    path: "src/ws.rs",
    states: ["unstaged"],
    index: " ",
    working_dir: "M",
    additions: 12,
    deletions: 3,
  },
  {
    path: "src/legacy/ws.rs",
    states: ["unstaged"],
    index: " ",
    working_dir: "D",
  },
  {
    path: "src/legacy/pty.rs",
    states: ["unstaged"],
    index: " ",
    working_dir: "M",
  },
  {
    path: "src/conflict.rs",
    states: ["unstaged"],
    index: "A",
    working_dir: "A",
  },
  {
    path: "src/both.rs",
    states: ["staged", "unstaged"],
    index: "M",
    working_dir: "M",
  },
  { path: "docs/adr.md", states: ["untracked"], index: " ", working_dir: "?" },
  {
    path: "packages/app/package.json",
    states: ["untracked"],
    index: " ",
    working_dir: "?",
  },
];

/**
 * The changes column's own props, documented once and shared by every
 * GitChangesPanel page.
 */
export const gitChangesPanelArgTypes = {
  changes: {
    control: false,
    description:
      "Every changed path; a path lands in each group its states name.",
  },
  groups: {
    control: false,
    description:
      "Groups to render, in order. Defaults to staged, unstaged, untracked.",
  },
  openGroups: {
    control: false,
    description:
      "Which groups are open. Every group is open when it is left out.",
  },
  expandedDirectories: {
    control: false,
    description: "Directory paths open inside every group.",
  },
  selectedPath: { control: "text", description: "The selected row." },
  pendingPaths: {
    control: false,
    description:
      "Paths whose mutation is in flight; their rows disable without hiding.",
  },
  onSelect: { action: "selected", description: "A change row was selected." },
  onToggleGroup: {
    action: "groupToggled",
    description: "A group heading asked to open or close.",
  },
  onToggleDirectory: {
    action: "directoryToggled",
    description: "A directory asked to open or close.",
  },
  onAction: {
    action: "action",
    description: "Stage, unstage or discard was chosen for a change.",
  },
} satisfies Meta<typeof GitChangesPanel>["argTypes"];
