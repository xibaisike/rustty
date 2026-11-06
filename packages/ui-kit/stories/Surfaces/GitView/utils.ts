import type { Meta } from "@storybook/react";

import type { GitView } from "../../../src/surfaces/git-view/git-view";
import type {
  GitChange,
  RepositoryState,
} from "../../../src/surfaces/git-view/types";

/**
 * A working tree with something of everything: staged edits and an addition,
 * unstaged modifications and a deletion, a conflict, untracked files, and one
 * path that is both staged and unstaged so it lands in two groups.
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
    path: "src/conflict.rs",
    states: ["unstaged"],
    index: "A",
    working_dir: "A",
  },
  { path: "docs/adr.md", states: ["untracked"], index: " ", working_dir: "?" },
  {
    path: "packages/app/package.json",
    states: ["staged", "unstaged"],
    index: "M",
    working_dir: "M",
  },
];

/** What discovery reports for the worked examples: ttyx on main, diverged. */
export const READY: RepositoryState = {
  state: "ready",
  repository: "ttyx",
  branch: "main",
  ahead: 2,
  behind: 1,
};

/**
 * The source-control surface's own props, documented once and shared by every
 * GitView page.
 */
export const gitViewArgTypes = {
  repository: {
    control: false,
    description:
      "What discovery reported. Defaults to a ready repository with no branch.",
  },
  changes: {
    control: false,
    description: "Every changed path, grouped by state in the column.",
  },
  groups: { control: false, description: "Groups to render, in order." },
  openGroups: {
    control: false,
    description: "Which groups are open; all when omitted.",
  },
  expandedDirectories: {
    control: false,
    description: "Directory paths open inside every group.",
  },
  selectedPath: {
    control: "text",
    description: "The selected change, mirrored by the diff pane.",
  },
  pendingPaths: {
    control: false,
    description: "Paths whose mutation is in flight.",
  },
  readOnly: {
    control: "boolean",
    description:
      "A repository host that can only read: rows carry no stage/unstage/discard affordances and the commit box stays out.",
    table: { defaultValue: { summary: "false" } },
  },
  message: {
    control: "text",
    description: "The commit message, owned by the caller.",
  },
  commit: {
    control: false,
    description: "Ready, busy, or blocked with a reason.",
  },
  showChanges: {
    control: "boolean",
    description: "Hide the changes column to give the diff the whole surface.",
    table: { defaultValue: { summary: "true" } },
  },
  changesWidth: {
    control: "text",
    description: "Width of the changes column.",
  },
  headerActions: {
    control: false,
    description: "Actions in the repository header.",
  },
  toolbar: {
    control: false,
    description: "The caller's controls in the strip under the header.",
  },
  toolbarLabel: {
    control: "text",
    description: "Accessible label for the toolbar strip.",
  },
  diffLabel: {
    control: "text",
    description:
      "Accessible name of the diff region; hidden when the caller has no diff place.",
  },
  onSelect: { action: "selected", description: "A change was selected." },
  onAction: {
    action: "action",
    description: "Stage, unstage or discard was chosen.",
  },
  onToggleGroup: {
    action: "groupToggled",
    description: "A group heading asked to open or close.",
  },
  onToggleDirectory: {
    action: "directoryToggled",
    description: "A directory asked to open or close.",
  },
  onMessageChange: {
    action: "messageChanged",
    description: "The commit message changed.",
  },
  onCommit: {
    action: "commit",
    description: "Commit was requested while ready.",
  },
  onInitialize: {
    action: "initialize",
    description: "Initialize git in the no-repository state.",
  },
  onRetry: {
    action: "retry",
    description: "Retry discovery after a failure.",
  },
  children: {
    control: false,
    description: "The pane the consumer owns: a diff, history, anything.",
  },
} satisfies Meta<typeof GitView>["argTypes"];
