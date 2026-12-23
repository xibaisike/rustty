// The Git panel's view composition (change adopt-ui-kit-in-app, task 8.2;
// revised for the whole-surface adoption, then for the sectioned panel): the
// panel is the kit's `SectionedPanel` — repository title and refresh control in
// its header row, then the four views as sections of one height-bounded stack:
// Changes (the changes header actions over the kit's `GitChangesPanel`),
// Branches, Stashes (the stash's file list also borrows `GitChangesPanel`,
// read-only) and Tags. The kit deliberately leaves the dock-owned diff and the
// workspace watcher to the consumer; mutations live in the branch/stash row
// menus, the changes header and its overflow menu (`onBranch`, `onStash`,
// `onChanges`), each behind a prompt or a destructive confirmation where one is
// due. The change-list rows themselves stay `readOnly` (no per-file
// stage/discard) until the full Git surface gets its per-row actions, so the
// commit box stays out.
import {
  Button,
  buildChangesTree,
  type ChangesTreeDirectoryNode,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  type GitChange,
  type GitChangeState,
  GitChangesPanel,
  type GitChangesRowIconRenderer,
  GitCleanState,
  GitDiscoveryErrorState,
  GitNoRepositoryState,
  Input,
  type RepositoryState,
  SectionedPanel,
  SectionedPanelSection,
} from "@ttyx/ui-kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { useGitController } from "../../controller/GitController";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { openSurface } from "../../dock/controller/SurfaceZonesController";
import { DIFF_SURFACE_ID } from "../../dock/surface/surfaceInstances";
import { basenameOf } from "../../files/routing";
import type { GitQuerySnapshot } from "../../models/GitQueryModel";
import { useResolvedIconTheme } from "../../theme";
import type { WatchEvent } from "../../utils/fileApi";
import {
  type BranchEntry,
  type BranchOperation,
  type ChangesOperation,
  type CommitEntry,
  type CommitFileEntry,
  type FileDiff,
  fetchCommitFiles,
  fetchCommits,
  fetchStashDetail,
  GitApiError,
  type StashEntry,
  type StashOperation,
  type TagEntry,
} from "../../utils/gitApi";
import { fileGlyphNode, folderGlyphNode } from "../common/ThemeIconImage";
import {
  DEFAULT_PROJECT_ID,
  projectOwningPath,
  useProjects,
} from "../../projects/ProjectsController";
import { WatchHub } from "../filesystem/WatchHub";
import {
  ChevronRightIcon,
  CollapseAllIcon,
  CommitMarkerIcon,
  DeleteIcon,
  DiscardIcon,
  ExpandAllIcon,
  GitIcon,
  MoreIcon,
  PullIcon,
  PushIcon,
  RefreshIcon,
  RenameIcon,
  SaveIcon,
  StageIcon,
  StashApplyIcon,
  StashIcon,
  StashPopIcon,
  SwitchBranchIcon,
  TagIcon,
  WarningIcon,
} from "../icons";
import {
  commitFileToGitChange,
  stashFileToGitChange,
  toGitChanges,
  toRepositoryState,
} from "./gitSurfaceAdapter";

export interface GitDiffTarget {
  sessionId: string;
  cwd: string;
  path: string;
  oldPath?: string;
  source: "staged" | "unstaged" | "untracked" | "stash" | "commit";
  stashId?: string;
  /** Required when `source` is `commit`: the commit the file is diffed in. */
  commitId?: string;
}

export function encodeGitDiffTarget(target: GitDiffTarget): string {
  return encodeURIComponent(JSON.stringify(target));
}

export function decodeGitDiffTarget(value: string): GitDiffTarget {
  return JSON.parse(decodeURIComponent(value)) as GitDiffTarget;
}

export function isGitWatchEvent(event: WatchEvent): boolean {
  return [
    "create",
    "modify",
    "delete",
    "rename",
    "resync-required",
    "error",
  ].includes(event.kind);
}

function errorText(error: Error): string {
  return error instanceof GitApiError
    ? error.message
    : error.message || "Git request failed.";
}

/**
 * Discovery failures carry the surface's sentence, except when the backend
 * itself is unavailable: that is not "the repository could not be read", so
 * the capability error is stated in the caller's words.
 */
function discoveryErrorText(error: Error): string {
  return error instanceof GitApiError && error.code === "capability_unavailable"
    ? `Git is unavailable: ${error.message}`
    : errorText(error);
}

/** The snapshot's repository context as the kit surface's discovery state. */
function repositoryStateFor(snapshot: GitQuerySnapshot): RepositoryState {
  switch (snapshot.status) {
    case "ready":
      return toRepositoryState(snapshot.data.context) ?? { state: "ready" };
    case "notARepository":
      return { state: "noRepository" };
    case "error":
      return { state: "error", message: discoveryErrorText(snapshot.error) };
    default:
      return { state: "ready" };
  }
}

/** Tinted notice cards, the same grammar the search panel's notices wear. */
const NOTICE_ERROR =
  "mx-2 my-1.5 flex items-start gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--status-error)_24%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_6%,transparent)] px-2 py-1.5 typography-micro text-[color:var(--destructive)]";
const NOTICE_WARNING =
  "mx-2 my-1.5 flex items-start gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--status-warning)_28%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_7%,transparent)] px-2 py-1.5 typography-micro text-muted-foreground";
/** Accordion row: one hover/selection grammar across every ref list. */
const REF_ROW =
  "flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors duration-150 hover:bg-interactive-hover";
const REF_ROW_EXPANDED =
  " bg-interactive-selection text-interactive-selection-foreground";
/** The guide rule an expanded row's detail hangs under. */
const REF_GUIDE =
  "ms-4 mt-0.5 flex flex-col gap-1 border-s border-[color-mix(in_srgb,var(--foreground)_10%,transparent)] py-1 ps-2";
/** Short object ids read as quiet chips, tabular so columns of them align. */
const HASH_CHIP =
  "shrink-0 rounded-[3px] bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] px-1 typography-code tabular-nums text-muted-foreground";
const ROW_CHEVRON =
  "shrink-0 transition-transform duration-150 motion-reduce:transition-none";

function StateMessage({
  children,
  error = false,
}: {
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? "alert" : "status"}
      className={
        error
          ? NOTICE_ERROR
          : "mx-2 my-1 flex items-center gap-1.5 px-1.5 py-1 typography-micro italic text-muted-foreground"
      }
    >
      {error && <WarningIcon size={14} className="mt-px shrink-0" />}
      <span>{children}</span>
    </div>
  );
}

/**
 * View container — wires the controller to the pure view.
 * The shared store outlives this panel; it is disposed only by tests.
 */
export function GitPanel() {
  const {
    status,
    data,
    refreshing,
    error,
    refreshError,
    setContext,
    refresh,
    invalidate,
    performStash,
    performBranch,
    performChanges,
  } = useGitController();

  const { activeSessionId, cwdBySession } = useActiveSession();
  const cwd = activeSessionId ? cwdBySession.get(activeSessionId) : undefined;
  const [watchAvailable, setWatchAvailable] = useState(true);
  // The repository path the Git service reports is relative to the project
  // that owns the session's working directory, so the watch names that
  // project; the active project is the fallback when no project owns it.
  const { activeId, projects } = useProjects();
  const watchProject =
    projectOwningPath(projects, cwd)?.id ?? activeId ?? DEFAULT_PROJECT_ID;

  const snapshot: GitQuerySnapshot = useMemo(() => {
    if (status === "ready") {
      return { status, data, refreshing, error: null, refreshError };
    }
    if (status === "error") {
      return {
        status,
        data: null,
        refreshing: false,
        error: error!,
        refreshError: null,
      };
    }
    return {
      status: status as "unavailable" | "loading" | "notARepository",
      data: null,
      refreshing: false,
      error: null,
      refreshError: null,
    };
  }, [status, data, refreshing, error, refreshError]);

  useEffect(() => {
    setContext(
      activeSessionId && cwd ? { sessionId: activeSessionId, cwd } : null,
    );
  }, [activeSessionId, cwd, setContext]);

  const repository =
    snapshot.status === "ready" ? snapshot.data.context.repository : null;

  useEffect(() => {
    if (repository === null) {
      setWatchAvailable(false);
      return;
    }
    setWatchAvailable(true);
    const hub = new WatchHub(
      watchProject,
      repository,
      (event) => {
        if (isGitWatchEvent(event)) {
          if (event.kind === "error") setWatchAvailable(false);
          invalidate();
        }
      },
      () => setWatchAvailable(false),
      () => {
        setWatchAvailable(true);
        invalidate();
      },
    );
    hub.start();
    return () => hub.close();
  }, [repository, watchProject, invalidate]);

  return (
    <GitPanelView
      snapshot={snapshot}
      requestContext={
        activeSessionId && cwd ? { sessionId: activeSessionId, cwd } : null
      }
      watchAvailable={watchAvailable}
      onRefresh={() => void refresh()}
      onStash={(operation, options) => performStash(operation, options)}
      onBranch={(operation, options) => performBranch(operation, options)}
      onChanges={(operation) => performChanges(operation)}
    />
  );
}

/**
 * The panel header's title: what repository surface the sections describe.
 * The kit's own `GitView` header carried this; the `SectionedPanel` header
 * row takes it over, so the panel keeps one 36px header instead of two.
 */
function RepositoryTitle({ repository }: { repository: RepositoryState }) {
  if (repository.state !== "ready") return null;
  return (
    <span
      data-slot="git-panel-repository"
      className="flex min-w-0 items-center gap-2"
    >
      <span
        className="min-w-0 truncate font-medium"
        title={repository.repository}
      >
        {repository.repository ?? "Repository"}
      </span>
      {repository.branch ? (
        <span
          data-slot="git-panel-branch"
          className="inline-flex min-w-0 shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] px-2 py-px typography-meta text-muted-foreground"
          title={repository.branch}
        >
          <SwitchBranchIcon size={12} />
          <span className="min-w-0 truncate">{repository.branch}</span>
        </span>
      ) : null}
    </span>
  );
}

function RefreshControl({
  refreshing,
  disabled,
  onRefresh,
}: {
  refreshing: boolean;
  disabled: boolean;
  onRefresh: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 shrink-0"
      aria-label="Refresh Git"
      title="Refresh Git"
      onClick={onRefresh}
      disabled={disabled}
    >
      <RefreshIcon
        size={16}
        className={
          refreshing ? "animate-spin motion-reduce:animate-none" : undefined
        }
      />
    </Button>
  );
}

/** One line of a context/dropdown menu, shared by both kinds. */
type MenuEntry =
  | {
      kind: "item";
      key: string;
      label: string;
      icon?: React.ReactNode;
      destructive?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { kind: "separator"; key: string };

/** Renders the same entries into a context menu or a dropdown menu. */
function MenuEntries({
  Item,
  Separator,
  entries,
}: {
  Item: React.ComponentType<{
    disabled?: boolean;
    variant?: "default" | "destructive";
    onClick?: () => void;
    children?: React.ReactNode;
  }>;
  Separator: React.ComponentType;
  entries: readonly MenuEntry[];
}) {
  return (
    <>
      {entries.map((entry) =>
        entry.kind === "separator" ? (
          <Separator key={entry.key} />
        ) : (
          <Item
            key={entry.key}
            disabled={entry.disabled}
            variant={entry.destructive ? "destructive" : undefined}
            onClick={entry.onSelect}
          >
            {entry.icon}
            {entry.label}
          </Item>
        ),
      )}
    </>
  );
}

/**
 * The Changes section's action strip (D12): the stage/discard icon buttons on
 * the right, and one menu — the strip's right-click or the overflow "…" —
 * carrying discard, stage, the two stash flavors, and collapse-all.
 */
function ChangesHeader({
  busy,
  onStageAll,
  onDiscardAll,
  onStashAll,
  onStashStaged,
  onCollapseAll,
}: {
  busy: boolean;
  onStageAll: () => void;
  onDiscardAll: () => void;
  onStashAll: () => void;
  onStashStaged: () => void;
  onCollapseAll: () => void;
}) {
  const entries: readonly MenuEntry[] = [
    {
      kind: "item",
      key: "discard",
      label: "Discard All Changes…",
      icon: <DiscardIcon />,
      destructive: true,
      disabled: busy,
      onSelect: onDiscardAll,
    },
    {
      kind: "item",
      key: "stage",
      label: "Stage All Changes",
      icon: <StageIcon />,
      disabled: busy,
      onSelect: onStageAll,
    },
    {
      kind: "item",
      key: "stash-all",
      label: "Stash All Changes…",
      icon: <StashIcon />,
      disabled: busy,
      onSelect: onStashAll,
    },
    {
      kind: "item",
      key: "stash-staged",
      label: "Stash Staged Changes…",
      icon: <StashIcon />,
      disabled: busy,
      onSelect: onStashStaged,
    },
    { kind: "separator", key: "kinds" },
    {
      kind: "item",
      key: "collapse",
      label: "Collapse All",
      icon: <CollapseAllIcon />,
      onSelect: onCollapseAll,
    },
  ];
  const strip = (
    <div
      role="toolbar"
      aria-label="Changes"
      className="flex items-center gap-1"
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label="Stage All Changes"
        title="Stage All Changes"
        disabled={busy}
        onClick={onStageAll}
      >
        <StageIcon size={15} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label="Discard All Changes"
        title="Discard All Changes"
        disabled={busy}
        onClick={onDiscardAll}
      >
        <DiscardIcon size={15} />
      </Button>
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label="More changes actions"
              title="More changes actions"
            />
          }
        >
          <MoreIcon size={15} />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <MenuEntries
            Item={DropdownMenuItem}
            Separator={DropdownMenuSeparator}
            entries={entries}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger render={strip} />
      <ContextMenuContent>
        <MenuEntries
          Item={ContextMenuItem}
          Separator={ContextMenuSeparator}
          entries={entries}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Paged commit history per expanded ref (D4). */
export interface RefHistory {
  commits: CommitEntry[];
  truncated: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: Error | null;
}

/** Changed-file listing per expanded commit. */
export interface CommitFilesState {
  files: CommitFileEntry[];
  truncated: boolean;
  loading: boolean;
  error: Error | null;
}

const COMMIT_PAGE_SIZE = 40;

/** History caches key branches, remote branches, and tags apart by kind. */
function branchHistoryKey(remote: boolean, name: string): string {
  return `${remote ? "remote-branch" : "branch"}:${name}`;
}
function tagHistoryKey(name: string): string {
  return `tag:${name}`;
}

export function GitPanelView({
  snapshot,
  requestContext,
  watchAvailable,
  onRefresh,
  onStash,
  onBranch,
  onChanges,
}: {
  snapshot: GitQuerySnapshot;
  requestContext: { sessionId: string; cwd: string } | null;
  watchAvailable: boolean;
  onRefresh: () => void;
  onStash: (
    operation: StashOperation,
    options?: { stashId?: string; message?: string },
  ) => Promise<void>;
  onBranch: (
    operation: BranchOperation,
    options: { name?: string; startPoint?: string; newName?: string },
  ) => Promise<void>;
  onChanges: (operation: ChangesOperation) => Promise<void>;
}) {
  // Themed row icons (register-builtin-theme-catalog, D8/D10), the same seam
  // the file explorer paints: the active catalog icon theme's glyphs replace
  // the kit's generic file/folder glyphs on the changes tree.
  const resolvedIconTheme = useResolvedIconTheme();
  const renderRowIcon = useMemo<GitChangesRowIconRenderer>(
    () => (target, expanded) =>
      target.kind === "directory"
        ? folderGlyphNode(resolvedIconTheme, target.name, expanded)
        : fileGlyphNode(resolvedIconTheme, basenameOf(target.change.path)),
    [resolvedIconTheme],
  );
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedStash, setSelectedStash] = useState<string | null>(null);
  const [stashFiles, setStashFiles] = useState<FileDiff[]>([]);
  const [stashError, setStashError] = useState<Error | null>(null);
  const [stashBusy, setStashBusy] = useState(false);
  const stashRequestRef = useRef<AbortController | null>(null);
  // History browsing state (D4): commits per expanded ref and files per
  // expanded commit, fetched lazily and discarded on every fresh snapshot.
  const [expandedRefs, setExpandedRefs] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [refsHistory, setRefsHistory] = useState<
    ReadonlyMap<string, RefHistory>
  >(new Map());
  const [expandedCommits, setExpandedCommits] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [commitFiles, setCommitFiles] = useState<
    ReadonlyMap<string, CommitFilesState>
  >(new Map());
  const historyRequestRef = useRef<AbortController | null>(null);
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState<Error | null>(null);
  const [changesBusy, setChangesBusy] = useState(false);
  const [changesError, setChangesError] = useState<Error | null>(null);
  const [createDialog, setCreateDialog] = useState<{
    open: boolean;
    startPoint?: string;
  }>({ open: false });
  // Prompts and confirmations the row/header menus raise: rename or tag a
  // branch, delete a branch, stash with a message (all, staged, or rename),
  // drop a stash, discard the whole worktree.
  const [branchPrompt, setBranchPrompt] = useState<{
    kind: "rename" | "tag";
    name: string;
  } | null>(null);
  const [branchDelete, setBranchDelete] = useState<string | null>(null);
  const [stashPrompt, setStashPrompt] = useState<{
    kind: "all" | "staged" | "rename";
    id?: string;
  } | null>(null);
  const [stashDrop, setStashDrop] = useState<string | null>(null);
  const [discardDialog, setDiscardDialog] = useState(false);

  const changes = useMemo(
    () =>
      toGitChanges(
        snapshot.status === "ready" ? snapshot.data.changes.entries : [],
      ),
    [snapshot],
  );
  const allDirectoryPaths = useMemo(() => {
    const out: string[] = [];
    for (const group of GROUPS) {
      collectDirectoryPaths(
        buildChangesTree(changes.filter((c) => c.states.includes(group))),
        out,
      );
    }
    return out;
  }, [changes]);
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [collapsedGroups, setCollapsedGroups] = useState<
    ReadonlySet<GitChangeState>
  >(new Set());
  const expandedDirectories = useMemo(
    () => allDirectoryPaths.filter((path) => !collapsedDirs.has(path)),
    [allDirectoryPaths, collapsedDirs],
  );
  const openGroups = useMemo(
    () => GROUPS.filter((group) => !collapsedGroups.has(group)),
    [collapsedGroups],
  );
  const repository = useMemo(() => repositoryStateFor(snapshot), [snapshot]);

  useEffect(() => {
    stashRequestRef.current?.abort();
    setSelectedPath(null);
    setSelectedStash(null);
    setStashFiles([]);
    setStashError(null);
    setCollapsedDirs(new Set());
    setCollapsedGroups(new Set());
  }, [requestContext?.sessionId, requestContext?.cwd]);

  // History browsing is dropped on context changes and on every refresh:
  // paged entries could have shifted underneath the caches (D4).
  useEffect(() => {
    historyRequestRef.current?.abort();
    setExpandedRefs(new Set());
    setRefsHistory(new Map());
    setExpandedCommits(new Set());
    setCommitFiles(new Map());
  }, [requestContext?.sessionId, requestContext?.cwd, snapshot.data]);

  const patchHistory = (key: string, patch: Partial<RefHistory>) => {
    setRefsHistory((previous) => {
      const entry: RefHistory = {
        commits: [],
        truncated: false,
        loading: false,
        loadingMore: false,
        error: null,
        ...previous.get(key),
        ...patch,
      };
      const next = new Map(previous);
      next.set(key, entry);
      return next;
    });
  };

  const patchCommitFiles = (key: string, patch: Partial<CommitFilesState>) => {
    setCommitFiles((previous) => {
      const entry: CommitFilesState = {
        files: [],
        truncated: false,
        loading: false,
        error: null,
        ...previous.get(key),
        ...patch,
      };
      const next = new Map(previous);
      next.set(key, entry);
      return next;
    });
  };

  /** Page keyed by cursor, or the fresh first page when none exists. */
  const loadMoreHistory = (key: string, ref: string) => {
    const entry = refsHistory.get(key);
    const cursor = entry?.commits[entry.commits.length - 1]?.id;
    void loadHistory(key, ref, cursor);
  };

  const loadHistory = async (key: string, ref: string, cursor?: string) => {
    if (!requestContext) return;
    const controller = new AbortController();
    historyRequestRef.current = controller;
    patchHistory(key, {
      loading: cursor === undefined,
      loadingMore: cursor !== undefined,
      error: null,
    });
    try {
      const page = await fetchCommits(
        requestContext,
        { ref, limit: COMMIT_PAGE_SIZE, cursor },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const prior =
        cursor === undefined ? [] : (refsHistory.get(key)?.commits ?? []);
      const seen = new Set(prior.map((commit) => commit.id));
      patchHistory(key, {
        commits: [
          ...prior,
          ...page.commits.filter((commit) => !seen.has(commit.id)),
        ],
        truncated: page.truncated,
        loading: false,
        loadingMore: false,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      patchHistory(key, {
        loading: false,
        loadingMore: false,
        error:
          error instanceof Error ? error : new Error("Unable to load commits."),
      });
    }
  };

  const toggleRef = (key: string, ref: string) => {
    if (expandedRefs.has(key)) {
      setExpandedRefs((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      return;
    }
    setExpandedRefs((previous) => new Set(previous).add(key));
    if (!refsHistory.has(key)) void loadHistory(key, ref);
  };

  const loadCommitFiles = async (commitId: string) => {
    if (!requestContext) return;
    patchCommitFiles(commitId, { loading: true, error: null });
    try {
      const response = await fetchCommitFiles(requestContext, commitId);
      patchCommitFiles(commitId, {
        files: response.files,
        truncated: response.truncated,
        loading: false,
      });
    } catch (error) {
      patchCommitFiles(commitId, {
        loading: false,
        error:
          error instanceof Error
            ? error
            : new Error("Unable to load commit files."),
      });
    }
  };

  const toggleCommit = (commitId: string) => {
    if (expandedCommits.has(commitId)) {
      setExpandedCommits((previous) => {
        const next = new Set(previous);
        next.delete(commitId);
        return next;
      });
      return;
    }
    setExpandedCommits((previous) => new Set(previous).add(commitId));
    if (!commitFiles.has(commitId)) void loadCommitFiles(commitId);
  };

  const openCommitFile = (commitId: string, file: CommitFileEntry) => {
    if (!requestContext) return;
    openSurface(
      DIFF_SURFACE_ID,
      encodeGitDiffTarget({
        ...requestContext,
        path: file.path,
        oldPath: file.oldPath ?? undefined,
        source: "commit",
        commitId,
      }),
    );
  };

  const runBranch = async (
    operation: BranchOperation,
    options: { name?: string; startPoint?: string; newName?: string },
  ) => {
    setBranchBusy(true);
    setBranchError(null);
    try {
      await onBranch(operation, options);
      setCreateDialog({ open: false });
      setBranchPrompt(null);
      setBranchDelete(null);
    } catch (error) {
      setCreateDialog({ open: false });
      setBranchPrompt(null);
      setBranchDelete(null);
      setBranchError(
        error instanceof Error ? error : new Error("Branch operation failed."),
      );
    } finally {
      setBranchBusy(false);
    }
  };

  const selectStash = async (id: string) => {
    if (!requestContext) return;
    stashRequestRef.current?.abort();
    const controller = new AbortController();
    stashRequestRef.current = controller;
    setSelectedStash(id);
    setStashError(null);
    try {
      const detail = await fetchStashDetail(
        requestContext,
        id,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setStashFiles(detail.files);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStashFiles([]);
      setStashError(
        error instanceof Error ? error : new Error("Unable to inspect stash."),
      );
    }
  };

  const runStash = async (
    operation: StashOperation,
    stashId?: string,
    message?: string,
  ) => {
    setStashBusy(true);
    setStashError(null);
    try {
      await onStash(
        operation,
        stashId !== undefined || message !== undefined
          ? { stashId, message }
          : undefined,
      );
      if (operation === "drop" || operation === "pop") {
        setSelectedStash(null);
        setStashFiles([]);
      }
      setStashPrompt(null);
      setStashDrop(null);
    } catch (error) {
      setStashPrompt(null);
      setStashDrop(null);
      setStashError(
        error instanceof Error ? error : new Error("Stash operation failed."),
      );
    } finally {
      setStashBusy(false);
    }
  };

  /** Changes-column mutations: stage all, discard all, stash from changes. */
  const runChanges = async (operation: ChangesOperation) => {
    setChangesBusy(true);
    setChangesError(null);
    try {
      await onChanges(operation);
      setDiscardDialog(false);
    } catch (error) {
      setDiscardDialog(false);
      setChangesError(
        error instanceof Error ? error : new Error("Changes operation failed."),
      );
    } finally {
      setChangesBusy(false);
    }
  };

  /** Stash-all / stash-staged start on the Changes tab: report there. */
  const stashFromChanges = async (message?: string) => {
    const operation = stashPrompt?.kind === "staged" ? "pushStaged" : "push";
    setChangesBusy(true);
    setChangesError(null);
    try {
      await onStash(operation, message !== undefined ? { message } : undefined);
      setStashPrompt(null);
    } catch (error) {
      setStashPrompt(null);
      setChangesError(
        error instanceof Error ? error : new Error("Stash operation failed."),
      );
    } finally {
      setChangesBusy(false);
    }
  };

  const collapseAllChanges = () => {
    setCollapsedGroups(new Set(GROUPS));
    setCollapsedDirs(new Set(allDirectoryPaths));
  };

  const collapseStash = (id: string) => {
    if (selectedStash === id) {
      stashRequestRef.current?.abort();
      setSelectedStash(null);
      setStashFiles([]);
    }
  };

  const openChange = (change: GitChange) => {
    if (!requestContext) return;
    const source = change.states.includes("unstaged")
      ? "unstaged"
      : change.states.includes("staged")
        ? "staged"
        : "untracked";
    setSelectedPath(change.path);
    openSurface(
      DIFF_SURFACE_ID,
      encodeGitDiffTarget({
        ...requestContext,
        path: change.path,
        oldPath: change.oldPath ?? undefined,
        source,
      }),
    );
  };

  const openStashFile = (file: FileDiff) => {
    if (!requestContext || !selectedStash) return;
    const path = file.newPath ?? file.oldPath;
    if (!path) return;
    openSurface(
      DIFF_SURFACE_ID,
      encodeGitDiffTarget({
        ...requestContext,
        path,
        oldPath: file.oldPath ?? undefined,
        source: "stash",
        stashId: selectedStash,
      }),
    );
  };

  // Only a resolved snapshot describes branches, stashes, and tags: until then
  // the panel holds the Changes section and its state frame alone. The mapping
  // is an array on purpose — the panel interleaves sashes between its direct
  // section children, and a fragment would fence the sections off.
  const repositorySections =
    snapshot.status === "ready"
      ? [
          <SectionedPanelSection
            key="branches"
            id="branches"
            title="Branches"
            actions={
              <Button
                size="xs"
                variant="outline"
                className="gap-1.5"
                disabled={branchBusy}
                onClick={() => setCreateDialog({ open: true })}
              >
                New Branch
              </Button>
            }
            badge={
              snapshot.data.branches.branches.length > 0
                ? snapshot.data.branches.branches.length
                : undefined
            }
          >
            <BranchesView
              branches={snapshot.data.branches.branches}
              detached={snapshot.data.context.head === null}
              busy={branchBusy}
              error={branchError}
              expandedRefs={expandedRefs}
              history={refsHistory}
              expandedCommits={expandedCommits}
              commitFiles={commitFiles}
              renderRowIcon={renderRowIcon}
              onToggleRef={toggleRef}
              onLoadMore={loadMoreHistory}
              onToggleCommit={toggleCommit}
              onRetryCommitFiles={(id) => void loadCommitFiles(id)}
              onOpenCommitFile={openCommitFile}
              onCreateBranch={(startPoint) =>
                setCreateDialog({ open: true, startPoint })
              }
              onSwitchBranch={(name) => void runBranch("switch", { name })}
              onPull={() => void runBranch("pull", {})}
              onPush={() => void runBranch("push", {})}
              onRenameBranch={(name) =>
                setBranchPrompt({ kind: "rename", name })
              }
              onCreateTag={(name) => setBranchPrompt({ kind: "tag", name })}
              onDeleteBranch={(name) => setBranchDelete(name)}
            />
          </SectionedPanelSection>,
          <SectionedPanelSection
            key="stashes"
            id="stashes"
            title="Stashes"
            actions={
              <Button
                size="xs"
                variant="outline"
                className="gap-1.5"
                disabled={stashBusy}
                onClick={() => void runStash("push")}
              >
                <SaveIcon size={14} /> Stash changes
              </Button>
            }
            badge={
              snapshot.data.stashes.entries.length > 0
                ? snapshot.data.stashes.entries.length
                : undefined
            }
          >
            <StashesView
              entries={snapshot.data.stashes.entries}
              selected={selectedStash}
              files={stashFiles}
              busy={stashBusy}
              error={stashError}
              refreshing={snapshot.refreshing}
              renderRowIcon={renderRowIcon}
              onSelect={(id) => void selectStash(id)}
              onCollapse={collapseStash}
              onOpenFile={openStashFile}
              onOperation={(operation, id) =>
                operation === "drop" && id
                  ? setStashDrop(id)
                  : void runStash(operation, id)
              }
              onRename={(id) => setStashPrompt({ kind: "rename", id })}
              onRefresh={onRefresh}
            />
          </SectionedPanelSection>,
          <SectionedPanelSection
            key="tags"
            id="tags"
            title="Tags"
            badge={
              snapshot.data.tags.tags.length > 0
                ? snapshot.data.tags.tags.length
                : undefined
            }
          >
            <TagsView
              tags={snapshot.data.tags.tags}
              expandedRefs={expandedRefs}
              history={refsHistory}
              expandedCommits={expandedCommits}
              commitFiles={commitFiles}
              renderRowIcon={renderRowIcon}
              onToggleRef={toggleRef}
              onLoadMore={loadMoreHistory}
              onToggleCommit={toggleCommit}
              onRetryCommitFiles={(id) => void loadCommitFiles(id)}
              onOpenCommitFile={openCommitFile}
            />
          </SectionedPanelSection>,
        ]
      : [];

  return (
    <div className="git-panel flex h-full min-h-0 w-full flex-col overflow-hidden text-foreground">
      {!watchAvailable && (
        <div role="status" className={`${NOTICE_WARNING} mt-2 shrink-0`}>
          <WarningIcon
            size={14}
            className="mt-px shrink-0 text-[color:var(--status-warning)]"
          />
          <span>Live updates unavailable. Use refresh.</span>
        </div>
      )}
      {snapshot.refreshError && (
        <StateMessage error>
          Refresh failed: {errorText(snapshot.refreshError)}
        </StateMessage>
      )}
      {changesError && (
        <StateMessage error>{errorText(changesError)}</StateMessage>
      )}
      {snapshot.status === "unavailable" || snapshot.status === "loading" ? (
        // Discovery has not resolved to a repository yet: there is nothing for
        // the sections to describe, so the panel states the situation.
        <section
          aria-label="Git"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <StateMessage>
            {snapshot.status === "unavailable"
              ? "Select an active session with a working directory."
              : "Loading Git data…"}
          </StateMessage>
        </section>
      ) : (
        <>
          <SectionedPanel
            role="region"
            aria-label="Git"
            className="min-h-0 flex-1"
            title={<RepositoryTitle repository={repository} />}
            actions={
              <RefreshControl
                refreshing={snapshot.refreshing}
                disabled={!requestContext || snapshot.refreshing}
                onRefresh={onRefresh}
              />
            }
          >
            <SectionedPanelSection
              id="changes"
              title="Changes"
              weight={2}
              badge={changes.length > 0 ? changes.length : undefined}
              actions={
                repository.state === "ready" && changes.length > 0 ? (
                  <ChangesHeader
                    busy={changesBusy || stashBusy}
                    onStageAll={() => void runChanges("stageAll")}
                    onDiscardAll={() => setDiscardDialog(true)}
                    onStashAll={() => setStashPrompt({ kind: "all" })}
                    onStashStaged={() => setStashPrompt({ kind: "staged" })}
                    onCollapseAll={collapseAllChanges}
                  />
                ) : null
              }
            >
              {repository.state === "noRepository" ? (
                <GitNoRepositoryState />
              ) : repository.state === "error" ? (
                <GitDiscoveryErrorState
                  message={repository.message}
                  onRetry={snapshot.status === "error" ? onRefresh : undefined}
                />
              ) : changes.length === 0 ? (
                <GitCleanState />
              ) : (
                <GitChangesPanel
                  changes={changes}
                  openGroups={openGroups}
                  expandedDirectories={expandedDirectories}
                  selectedPath={selectedPath}
                  readOnly
                  renderRowIcon={renderRowIcon}
                  onSelect={openChange}
                  onToggleGroup={(group, open) =>
                    setCollapsedGroups((prev) => {
                      const next = new Set(prev);
                      if (open) next.delete(group);
                      else next.add(group);
                      return next;
                    })
                  }
                  onToggleDirectory={(path, expanded) =>
                    setCollapsedDirs((prev) => {
                      const next = new Set(prev);
                      if (expanded) next.delete(path);
                      else next.add(path);
                      return next;
                    })
                  }
                />
              )}
            </SectionedPanelSection>
            {repositorySections}
          </SectionedPanel>
          {createDialog.open && (
            <GitPromptDialog
              title="New branch"
              description={
                createDialog.startPoint
                  ? `Create and switch to a branch from ${createDialog.startPoint}.`
                  : "Create and switch to a branch from the current head."
              }
              label="Branch name"
              fieldId="git-new-branch-name"
              emptyMessage="Enter a branch name."
              busy={branchBusy}
              submitLabel="Create"
              busyLabel="Creating…"
              onSubmit={(name) =>
                void runBranch("create", {
                  name,
                  startPoint: createDialog.startPoint,
                })
              }
              onClose={() => setCreateDialog({ open: false })}
            />
          )}
          {branchPrompt && (
            <GitPromptDialog
              title={
                branchPrompt.kind === "rename"
                  ? `Rename branch '${branchPrompt.name}'`
                  : "Create tag"
              }
              description={
                branchPrompt.kind === "rename"
                  ? "The branch and everything it points to keep their history."
                  : `Tag the commit '${branchPrompt.name}' points to.`
              }
              label={
                branchPrompt.kind === "rename" ? "New branch name" : "Tag name"
              }
              fieldId={`git-branch-${branchPrompt.kind}-name`}
              emptyMessage={
                branchPrompt.kind === "rename"
                  ? "Enter a branch name."
                  : "Enter a tag name."
              }
              busy={branchBusy}
              submitLabel={branchPrompt.kind === "rename" ? "Rename" : "Create"}
              busyLabel={
                branchPrompt.kind === "rename" ? "Renaming…" : "Creating…"
              }
              onSubmit={(value) =>
                branchPrompt.kind === "rename"
                  ? void runBranch("rename", {
                      name: branchPrompt.name,
                      newName: value,
                    })
                  : void runBranch("createTag", {
                      name: branchPrompt.name,
                      newName: value,
                    })
              }
              onClose={() => setBranchPrompt(null)}
            />
          )}
          {branchDelete && (
            <GitConfirmDialog
              title={`Delete branch '${branchDelete}'?`}
              description="A branch that is not fully merged into its upstream or HEAD refuses to delete, so the work is never lost silently."
              confirmLabel="Delete"
              busyLabel="Deleting…"
              busy={branchBusy}
              onConfirm={() => void runBranch("delete", { name: branchDelete })}
              onClose={() => setBranchDelete(null)}
            />
          )}
          {stashPrompt && (
            <GitPromptDialog
              title={
                stashPrompt.kind === "rename"
                  ? "Rename stash"
                  : stashPrompt.kind === "staged"
                    ? "Stash staged changes"
                    : "Stash all changes"
              }
              description={
                stashPrompt.kind === "rename"
                  ? "Only the stash's message changes; its content is untouched."
                  : stashPrompt.kind === "staged"
                    ? "Only the staged changes move into the stash; the rest of the worktree stays as is."
                    : "All working-tree changes move into a new stash entry."
              }
              label="Message"
              fieldId={`git-stash-${stashPrompt.kind}-message`}
              optional={stashPrompt.kind !== "rename"}
              initialValue={
                stashPrompt.kind === "rename" && stashPrompt.id
                  ? (snapshot.data?.stashes.entries.find(
                      (entry) => entry.id === stashPrompt.id,
                    )?.message ?? "")
                  : ""
              }
              emptyMessage="Enter a stash message."
              busy={stashPrompt.kind === "rename" ? stashBusy : changesBusy}
              submitLabel={stashPrompt.kind === "rename" ? "Rename" : "Stash"}
              busyLabel={
                stashPrompt.kind === "rename" ? "Renaming…" : "Stashing…"
              }
              onSubmit={(message) =>
                stashPrompt.kind === "rename" && stashPrompt.id
                  ? void runStash("rename", stashPrompt.id, message)
                  : void stashFromChanges(message || undefined)
              }
              onClose={() => setStashPrompt(null)}
            />
          )}
          {stashDrop && (
            <GitConfirmDialog
              title="Drop stash?"
              description="The stashed changes will be lost. This cannot be undone."
              confirmLabel="Drop"
              busyLabel="Dropping…"
              busy={stashBusy}
              onConfirm={() => void runStash("drop", stashDrop)}
              onClose={() => setStashDrop(null)}
            />
          )}
          {discardDialog && (
            <GitConfirmDialog
              title="Discard all changes?"
              description="All tracked and untracked changes will be irreversibly lost."
              confirmLabel="Discard"
              busyLabel="Discarding…"
              busy={changesBusy}
              onConfirm={() => void runChanges("discardAll")}
              onClose={() => setDiscardDialog(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

const GROUPS: readonly GitChangeState[] = ["staged", "unstaged", "untracked"];

function collectDirectoryPaths(
  node: ChangesTreeDirectoryNode<GitChange>,
  out: string[] = [],
): string[] {
  for (const child of node.children.values()) {
    out.push(child.path);
    collectDirectoryPaths(child, out);
  }
  return out;
}

/** Shared history-browsing props every expandable ref view receives. */
interface HistoryBrowsingProps {
  expandedRefs: ReadonlySet<string>;
  history: ReadonlyMap<string, RefHistory>;
  expandedCommits: ReadonlySet<string>;
  commitFiles: ReadonlyMap<string, CommitFilesState>;
  renderRowIcon?: GitChangesRowIconRenderer;
  onToggleRef: (key: string, ref: string) => void;
  onLoadMore: (key: string, ref: string) => void;
  onToggleCommit: (commitId: string) => void;
  onRetryCommitFiles: (commitId: string) => void;
  onOpenCommitFile: (commitId: string, file: CommitFileEntry) => void;
}

function relativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

/**
 * The commits one expanded ref reveals (D5's stash-accordion shape): a lazy
 * paged list whose page size matches the service default, extended by an
 * explicit Load-more control while the service reports more pages.
 */
function CommitsBrowser({
  refKey,
  refName,
  history,
  expandedCommits,
  commitFiles,
  renderRowIcon,
  onLoadMore,
  onToggleCommit,
  onRetryCommitFiles,
  onOpenCommitFile,
}: {
  refKey: string;
  refName: string;
} & Pick<
  HistoryBrowsingProps,
  | "history"
  | "expandedCommits"
  | "commitFiles"
  | "renderRowIcon"
  | "onLoadMore"
  | "onToggleCommit"
  | "onRetryCommitFiles"
  | "onOpenCommitFile"
>) {
  const entry = history.get(refKey);
  if (entry === undefined || entry.loading) {
    return <StateMessage>Loading commits…</StateMessage>;
  }
  if (entry.error) {
    return (
      <StateMessage error>
        {errorText(entry.error)}{" "}
        <button
          type="button"
          className="font-medium underline underline-offset-2 transition-opacity duration-150 hover:opacity-75"
          onClick={() => onLoadMore(refKey, refName)}
        >
          Retry
        </button>
      </StateMessage>
    );
  }
  return (
    <div className="flex flex-col gap-0.5" role="list" aria-label="Commits">
      {entry.commits.length === 0 ? (
        <StateMessage>No commits.</StateMessage>
      ) : (
        entry.commits.map((commit) => {
          const expanded = expandedCommits.has(commit.id);
          const files = commitFiles.get(commit.id);
          return (
            <div key={commit.id} className="flex flex-col">
              <button
                type="button"
                aria-expanded={expanded}
                className={REF_ROW + (expanded ? REF_ROW_EXPANDED : "")}
                onClick={() => onToggleCommit(commit.id)}
              >
                <ChevronRightIcon
                  size={12}
                  className={ROW_CHEVRON + (expanded ? " rotate-90" : "")}
                />
                <CommitMarkerIcon size={12} className="shrink-0" />
                <code className={HASH_CHIP}>{commit.id.slice(0, 8)}</code>
                <span
                  className="min-w-0 flex-1 truncate typography-micro"
                  title={commit.summary}
                >
                  {commit.summary}
                </span>
                <span className="shrink-0 typography-micro tabular-nums text-muted-foreground">
                  {commit.author}
                  {relativeTime(commit.committedAt)
                    ? ` · ${relativeTime(commit.committedAt)}`
                    : ""}
                </span>
              </button>
              {expanded && (
                <div className={REF_GUIDE}>
                  {files === undefined || files.loading ? (
                    <StateMessage>Loading files…</StateMessage>
                  ) : files.error ? (
                    <StateMessage error>
                      {errorText(files.error)}{" "}
                      <button
                        type="button"
                        className="font-medium underline underline-offset-2 transition-opacity duration-150 hover:opacity-75"
                        onClick={() => onRetryCommitFiles(commit.id)}
                      >
                        Retry
                      </button>
                    </StateMessage>
                  ) : files.files.length === 0 ? (
                    <StateMessage>No changed files.</StateMessage>
                  ) : (
                    <GitChangesPanel
                      changes={files.files.map(commitFileToGitChange)}
                      groups={["staged"]}
                      readOnly
                      renderRowIcon={renderRowIcon}
                      onSelect={(change) => {
                        const file = files.files.find(
                          (candidate) => candidate.path === change.path,
                        );
                        if (file) onOpenCommitFile(commit.id, file);
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
      {entry.truncated && (
        <Button
          size="xs"
          variant="outline"
          className="mx-1 mt-1 self-start"
          disabled={entry.loadingMore}
          onClick={() => onLoadMore(refKey, refName)}
        >
          {entry.loadingMore ? "Loading…" : "Load more"}
        </Button>
      )}
    </div>
  );
}

/**
 * The branches pane (spec deltas 8.x/10.x): Local and Remote sections of
 * chevron rows. Expanding a row lazily shows the ref's paged commits; the
 * current branch wears a persistent marker that never collapses into row
 * selection. Creation and switching are explicit actions on the section
 * header and rows — hover-revealed row actions would fight the accordion.
 */
function BranchesView({
  branches,
  detached,
  busy,
  error,
  onCreateBranch,
  onSwitchBranch,
  onPull,
  onPush,
  onRenameBranch,
  onCreateTag,
  onDeleteBranch,
  ...browser
}: {
  branches: readonly BranchEntry[];
  detached: boolean;
  busy: boolean;
  error: Error | null;
  onCreateBranch: (startPoint?: string) => void;
  onSwitchBranch: (name: string) => void;
  onPull: () => void;
  onPush: () => void;
  onRenameBranch: (name: string) => void;
  onCreateTag: (branch: string) => void;
  onDeleteBranch: (name: string) => void;
} & HistoryBrowsingProps) {
  const sections: readonly {
    title: string;
    branches: readonly BranchEntry[];
  }[] = [
    { title: "Local", branches: branches.filter((branch) => !branch.remote) },
    { title: "Remote", branches: branches.filter((branch) => branch.remote) },
  ];
  return (
    <div
      className="flex flex-col gap-0.5 p-1"
      role="list"
      aria-label="Branches"
    >
      {error && <StateMessage error>{errorText(error)}</StateMessage>}
      {branches.length === 0 ? (
        <StateMessage>No branches.</StateMessage>
      ) : (
        <>
          {detached && (
            <div className="mx-2 my-1.5 flex items-start gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--status-warning)_28%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_7%,transparent)] px-2 py-1.5 typography-ui-label text-muted-foreground">
              <GitIcon
                size={13}
                className="mt-px shrink-0 text-[color:var(--status-warning)]"
              />
              <span>Detached HEAD</span>
            </div>
          )}
          {sections.map((section) =>
            section.branches.length === 0 ? null : (
              <section
                key={section.title}
                aria-label={`${section.title} branches`}
              >
                <h3 className="flex items-center gap-2 px-2 pt-2 pb-0.5 typography-micro font-semibold uppercase tracking-wide text-muted-foreground">
                  <span>{section.title}</span>
                  <span
                    aria-hidden
                    className="h-px min-w-2 flex-1 bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]"
                  />
                </h3>
                {section.branches.map((branch) => {
                  const key = branchHistoryKey(branch.remote, branch.name);
                  const expanded = browser.expandedRefs.has(key);
                  // The row's right-click menu: switch appears on local
                  // branches that are not checked out, pull/push only where
                  // they act — the checked-out local branch — rename/delete
                  // stay local, and delete never targets the current branch.
                  const isCurrent = branch.current && !detached;
                  const entries: MenuEntry[] = [
                    ...(!branch.remote && !branch.current
                      ? [
                          {
                            kind: "item" as const,
                            key: "switch",
                            label: "Switch Branch…",
                            icon: <SwitchBranchIcon />,
                            disabled: busy,
                            onSelect: () => onSwitchBranch(branch.name),
                          },
                        ]
                      : []),
                    ...(!branch.remote && isCurrent
                      ? [
                          {
                            kind: "item" as const,
                            key: "pull",
                            label: "Pull",
                            icon: <PullIcon />,
                            disabled: busy,
                            onSelect: onPull,
                          },
                          {
                            kind: "item" as const,
                            key: "push",
                            label: "Push",
                            icon: <PushIcon />,
                            disabled: busy,
                            onSelect: onPush,
                          },
                        ]
                      : []),
                    {
                      kind: "item" as const,
                      key: "new",
                      label: "New Branch from Here…",
                      icon: <SwitchBranchIcon />,
                      disabled: busy,
                      onSelect: () => onCreateBranch(branch.name),
                    },
                    ...(!branch.remote
                      ? [
                          {
                            kind: "item" as const,
                            key: "rename",
                            label: "Rename Branch…",
                            icon: <RenameIcon />,
                            disabled: busy,
                            onSelect: () => onRenameBranch(branch.name),
                          },
                        ]
                      : []),
                    {
                      kind: "item" as const,
                      key: "tag",
                      label: "Create Tag…",
                      icon: <TagIcon size={13} />,
                      disabled: busy,
                      onSelect: () => onCreateTag(branch.name),
                    },
                    ...(!branch.remote && !isCurrent
                      ? [
                          { kind: "separator" as const, key: "danger" },
                          {
                            kind: "item" as const,
                            key: "delete",
                            label: "Delete Branch",
                            icon: <DeleteIcon />,
                            destructive: true,
                            disabled: busy,
                            onSelect: () => onDeleteBranch(branch.name),
                          },
                        ]
                      : []),
                  ];
                  const row = (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className={REF_ROW + (expanded ? REF_ROW_EXPANDED : "")}
                      onClick={() => browser.onToggleRef(key, branch.name)}
                    >
                      <ChevronRightIcon
                        size={13}
                        className={ROW_CHEVRON + (expanded ? " rotate-90" : "")}
                      />
                      {/* The current-branch marker is persistent: weight
                          plus the status-success accent with its own label,
                          never the row's selection styling. Detached HEAD
                          has no current branch, so nothing wears it. */}
                      <strong
                        className={
                          "min-w-0 flex-1 truncate typography-ui-label" +
                          (branch.current && !detached
                            ? " font-medium text-[color:var(--status-success)]"
                            : "")
                        }
                      >
                        {branch.name}
                      </strong>
                      {branch.current && !detached && (
                        <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--status-success)_14%,transparent)] px-1.5 py-px typography-micro font-medium uppercase tracking-wide text-[color:var(--status-success)]">
                          Current
                        </span>
                      )}
                      <span className="shrink-0 typography-micro uppercase text-muted-foreground">
                        {branch.remote ? "Remote" : "Local"}
                      </span>
                    </button>
                  );
                  return (
                    <div role="listitem" key={key} className="flex flex-col">
                      <ContextMenu>
                        <ContextMenuTrigger render={row} />
                        <ContextMenuContent>
                          <MenuEntries
                            Item={ContextMenuItem}
                            Separator={ContextMenuSeparator}
                            entries={entries}
                          />
                        </ContextMenuContent>
                      </ContextMenu>
                      {expanded && (
                        <div className={REF_GUIDE}>
                          <code className={`${HASH_CHIP} self-start`}>
                            {branch.commit.slice(0, 8)}
                          </code>
                          <CommitsBrowser
                            refKey={key}
                            refName={branch.name}
                            history={browser.history}
                            expandedCommits={browser.expandedCommits}
                            commitFiles={browser.commitFiles}
                            renderRowIcon={browser.renderRowIcon}
                            onLoadMore={browser.onLoadMore}
                            onToggleCommit={browser.onToggleCommit}
                            onRetryCommitFiles={browser.onRetryCommitFiles}
                            onOpenCommitFile={browser.onOpenCommitFile}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            ),
          )}
        </>
      )}
    </div>
  );
}

/**
 * The tags pane (spec delta 9.x): read-only rows with the tag's short target
 * identifier and its annotation when one exists; expansion reveals the same
 * paged commit history a branch offers, keyed by the tag ref.
 */
function TagsView({
  tags,
  ...browser
}: {
  tags: readonly TagEntry[];
} & HistoryBrowsingProps) {
  if (tags.length === 0) return <StateMessage>No tags.</StateMessage>;
  return (
    <div className="flex flex-col gap-0.5 p-1" role="list" aria-label="Tags">
      {tags.map((tag) => {
        const key = tagHistoryKey(tag.name);
        const expanded = browser.expandedRefs.has(key);
        return (
          <div role="listitem" key={key} className="flex flex-col">
            <button
              type="button"
              aria-expanded={expanded}
              className={REF_ROW + (expanded ? REF_ROW_EXPANDED : "")}
              onClick={() => browser.onToggleRef(key, tag.name)}
            >
              <ChevronRightIcon
                size={13}
                className={ROW_CHEVRON + (expanded ? " rotate-90" : "")}
              />
              <TagIcon
                size={13}
                className="shrink-0 text-[color:var(--primary)]"
              />
              <strong className="min-w-0 flex-1 truncate typography-ui-label">
                {tag.name}
              </strong>
              <code className={HASH_CHIP}>{tag.commit.slice(0, 8)}</code>
            </button>
            {tag.message && (
              <small className="ms-6 truncate pb-0.5 typography-micro text-muted-foreground">
                {tag.message}
              </small>
            )}
            {expanded && (
              <div className={REF_GUIDE}>
                <CommitsBrowser
                  refKey={key}
                  refName={tag.name}
                  history={browser.history}
                  expandedCommits={browser.expandedCommits}
                  commitFiles={browser.commitFiles}
                  renderRowIcon={browser.renderRowIcon}
                  onLoadMore={browser.onLoadMore}
                  onToggleCommit={browser.onToggleCommit}
                  onRetryCommitFiles={browser.onRetryCommitFiles}
                  onOpenCommitFile={browser.onOpenCommitFile}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The menus' one-field prompt (spec delta 10.3's create-branch dialog,
 * generalized): one text field with inline validation, a busy state while
 * the operation runs, and — unless `optional` — no submit at all when the
 * value is empty. Create/rename branch, create tag, and the stash
 * messages all ride it.
 */
function GitPromptDialog({
  title,
  description,
  label,
  fieldId,
  initialValue = "",
  optional = false,
  emptyMessage,
  busy,
  submitLabel,
  busyLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  label: string;
  fieldId: string;
  initialValue?: string;
  optional?: boolean;
  emptyMessage: string;
  busy: boolean;
  submitLabel: string;
  busyLabel: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [valueError, setValueError] = useState(false);
  const submit = () => {
    if (!optional && value.trim().length === 0) {
      setValueError(true);
      return;
    }
    onSubmit(value.trim());
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="typography-ui-label">
            {label}
          </label>
          <Input
            id={fieldId}
            autoFocus
            value={value}
            aria-invalid={valueError}
            disabled={busy}
            onChange={(event) => {
              setValue(event.target.value);
              setValueError(false);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
          />
          {valueError && (
            <p
              className="typography-micro text-[color:var(--destructive)]"
              role="alert"
            >
              {emptyMessage}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={submit}>
            {busy ? busyLabel : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Destructive operations confirm before they run: delete branch, drop
 * stash, discard the whole worktree. The confirm button stays destructive
 * and mirrors the busy state while the mutation is in flight.
 */
function GitConfirmDialog({
  title,
  description,
  confirmLabel,
  busyLabel,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StashesView({
  entries,
  selected,
  files,
  busy,
  error,
  refreshing,
  renderRowIcon,
  onSelect,
  onCollapse,
  onOpenFile,
  onOperation,
  onRename,
  onRefresh,
}: {
  entries: readonly StashEntry[];
  selected: string | null;
  files: FileDiff[];
  busy: boolean;
  error: Error | null;
  refreshing: boolean;
  renderRowIcon?: GitChangesRowIconRenderer;
  onSelect: (id: string) => void;
  onCollapse: (id: string) => void;
  onOpenFile: (file: FileDiff) => void;
  onOperation: (operation: StashOperation, id?: string) => void;
  onRename: (id: string) => void;
  onRefresh: () => void;
}) {
  // The stash's files take the kit's changes panel: the tree shape, glyphs,
  // and keyboard roaming match the working-tree list, read-only like the
  // rest of the surface. Rows map back to their `FileDiff` on selection —
  // the diff target keeps the API's old/new paths.
  const stashChanges = files.map(stashFileToGitChange);
  return (
    <>
      {error && (
        <StateMessage error>
          {error instanceof GitApiError &&
          error.code === "capability_unavailable"
            ? `Stash capability unavailable: ${error.message}`
            : errorText(error)}
        </StateMessage>
      )}
      {entries.length === 0 ? (
        <StateMessage>No stashes.</StateMessage>
      ) : (
        <div className="flex flex-col gap-0.5" role="list" aria-label="Stashes">
          {entries.map((entry) => {
            const isSelected = selected === entry.id;
            // Apply/pop/rename act on this entry; expand/collapse mirror the
            // row's accordion; drop is destructive and confined last.
            const menu: readonly MenuEntry[] = [
              {
                kind: "item",
                key: "apply",
                label: "Apply Stash",
                icon: <StashApplyIcon />,
                disabled: busy,
                onSelect: () => onOperation("apply", entry.id),
              },
              {
                kind: "item",
                key: "pop",
                label: "Pop Stash",
                icon: <StashPopIcon />,
                disabled: busy,
                onSelect: () => onOperation("pop", entry.id),
              },
              { kind: "separator", key: "one" },
              {
                kind: "item",
                key: "rename",
                label: "Rename Stash…",
                icon: <RenameIcon />,
                disabled: busy,
                onSelect: () => onRename(entry.id),
              },
              { kind: "separator", key: "two" },
              {
                kind: "item",
                key: "toggle",
                label: isSelected ? "Collapse" : "Expand",
                icon: isSelected ? <CollapseAllIcon /> : <ExpandAllIcon />,
                onSelect: () =>
                  isSelected ? onCollapse(entry.id) : onSelect(entry.id),
              },
              {
                kind: "item",
                key: "refresh",
                label: "Refresh",
                icon: <RefreshIcon size={13} />,
                disabled: refreshing,
                onSelect: onRefresh,
              },
              { kind: "separator", key: "danger" },
              {
                kind: "item",
                key: "drop",
                label: "Drop Stash…",
                icon: <DeleteIcon />,
                destructive: true,
                disabled: busy,
                onSelect: () => onOperation("drop", entry.id),
              },
            ];
            const row = (
              <button
                type="button"
                aria-expanded={isSelected}
                className={
                  `${REF_ROW} typography-ui-label` +
                  (isSelected ? REF_ROW_EXPANDED : "")
                }
                onClick={() => onSelect(entry.id)}
              >
                <ChevronRightIcon
                  size={13}
                  className={ROW_CHEVRON + (isSelected ? " rotate-90" : "")}
                />
                <StashIcon
                  size={13}
                  className="shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate" title={entry.message}>
                  {entry.message}
                </span>
              </button>
            );
            return (
              <div key={entry.id} className="flex flex-col">
                <ContextMenu>
                  <ContextMenuTrigger render={row} />
                  <ContextMenuContent>
                    <MenuEntries
                      Item={ContextMenuItem}
                      Separator={ContextMenuSeparator}
                      entries={menu}
                    />
                  </ContextMenuContent>
                </ContextMenu>
                {selected === entry.id && (
                  <div className={REF_GUIDE}>
                    <div className="flex gap-1">
                      {(["apply", "pop", "drop"] as const).map((operation) => (
                        <Button
                          key={operation}
                          size="xs"
                          variant="outline"
                          className={
                            "gap-1" +
                            (operation === "drop"
                              ? " text-[color:var(--destructive)]"
                              : "")
                          }
                          title={
                            operation === "apply"
                              ? "Apply stash"
                              : operation === "pop"
                                ? "Pop stash"
                                : "Drop stash"
                          }
                          disabled={busy}
                          onClick={() => onOperation(operation, entry.id)}
                        >
                          {operation === "apply" ? (
                            <StashApplyIcon size={12} />
                          ) : operation === "pop" ? (
                            <StashPopIcon size={12} />
                          ) : (
                            <DeleteIcon size={12} />
                          )}
                          {operation}
                        </Button>
                      ))}
                    </div>
                    {files.length === 0 ? (
                      !error && <StateMessage>No changed files.</StateMessage>
                    ) : (
                      <GitChangesPanel
                        changes={stashChanges}
                        // A stash stores its tree as a commit: every file reads
                        // as staged, so the panel's one group is "Staged".
                        groups={["staged"]}
                        readOnly
                        renderRowIcon={renderRowIcon}
                        onSelect={(change) => {
                          const file = files.find(
                            (candidate) =>
                              (candidate.newPath ?? candidate.oldPath) ===
                              change.path,
                          );
                          if (file) onOpenFile(file);
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
