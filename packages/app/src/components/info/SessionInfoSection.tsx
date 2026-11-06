import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { activateSidebarPanel } from "../../dock/sidebarActions";
import { useSharedGitRepository } from "../git/useSharedGitRepository";
import type { GitQuerySnapshot } from "../git/GitQueryStore";
import type { SessionMetadata } from "../terminal/xterm/protocol/types";

/** Best-effort clipboard copy; a denied permission keeps the UI quiet. */
export function copyToClipboard(text: string): void {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {});
  }
}

export type SessionGitState =
  | { kind: "noSession" }
  | { kind: "unknown" }
  | { kind: "notARepository" }
  | { kind: "error" }
  | {
      kind: "ready";
      branch: string | null;
      staged: number;
      unstaged: number;
      untracked: number;
      total: number;
      clean: boolean;
    };

function reduceGit(
  snapshot: GitQuerySnapshot,
  hasSession: boolean,
  cwd: string | undefined,
  meta: Readonly<SessionMetadata> | undefined,
): SessionGitState {
  if (!hasSession) return { kind: "noSession" };
  if (!cwd) return { kind: "unknown" };
  switch (snapshot.status) {
    case "unavailable":
    case "loading":
      return { kind: "unknown" };
    case "notARepository":
      return { kind: "notARepository" };
    case "error":
      return { kind: "error" };
    case "ready": {
      const { entries, clean } = snapshot.data.changes;
      const staged = entries.filter((e) => e.states.includes("staged")).length;
      const unstaged = entries.filter((e) =>
        e.states.includes("unstaged"),
      ).length;
      const untracked = entries.filter((e) =>
        e.states.includes("untracked"),
      ).length;
      const branch =
        (meta?.git_branch ?? null) ||
        snapshot.data.branches.branches.find((b) => b.current)?.name ||
        null;
      return {
        kind: "ready",
        branch,
        staged,
        unstaged,
        untracked,
        total: entries.length,
        clean: clean && entries.length === 0,
      };
    }
  }
}

interface RowModel {
  id: "cwd" | "shell" | "branch" | "changes";
  label: string;
  /** Present-tense value; undefined renders the placeholder text. */
  value?: string;
  placeholder?: string;
  tooltip?: string;
  onActivate?: () => void;
}

function InfoRow({ row }: { row: RowModel }) {
  const shown = row.value ?? row.placeholder ?? "—";
  const valueClass =
    "info-row__value min-w-0 flex-1 truncate typography-ui-label text-foreground" +
    (row.value === undefined
      ? " info-row__value--placeholder italic text-muted-foreground"
      : "");
  const body = (
    <>
      <span className="info-row__label shrink-0 basis-16 typography-meta text-muted-foreground">
        {row.label}
      </span>
      <span className={valueClass}>{shown}</span>
    </>
  );
  if (row.onActivate) {
    return (
      <button
        type="button"
        className="info-row info-row--interactive flex w-full cursor-pointer items-baseline gap-2 rounded px-1 py-0.5 text-left hover:bg-interactive-hover focus-visible:-outline-offset-1 focus-visible:outline-1 focus-visible:outline-[color:var(--primary)]"
        title={row.tooltip}
        onClick={row.onActivate}
        data-testid={`info-row-${row.id}`}
        data-value={row.value}
      >
        {body}
      </button>
    );
  }
  return (
    <div
      className="info-row flex items-baseline gap-2 rounded px-1 py-0.5"
      title={row.tooltip}
      data-testid={`info-row-${row.id}`}
      data-value={row.value}
    >
      {body}
    </div>
  );
}

export interface SessionInfoSectionViewProps {
  active: boolean;
  cwd?: string;
  shell?: string | null;
  git: SessionGitState;
}

/** Pure rows view; interaction wiring (clipboard, git-panel activation) is
 * provided by the container so this stays easy to render in tests. */
export function SessionInfoSectionView({
  active,
  cwd,
  shell,
  git,
}: SessionInfoSectionViewProps) {
  if (!active) {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="info-no-session">
        No active session
      </p>
    );
  }

  const rows: RowModel[] = [
    {
      id: "cwd",
      label: "cwd",
      value: cwd,
      placeholder: "unknown",
      tooltip: cwd ? "Click to copy the working directory" : undefined,
      onActivate: cwd ? () => copyToClipboard(cwd) : undefined,
    },
  ];

  // The shell row exists only when session metadata reports a shell.
  if (shell != null) {
    rows.push({ id: "shell", label: "shell", value: shell });
  }

  switch (git.kind) {
    case "noSession":
    case "unknown":
      rows.push({
        id: "branch",
        label: "branch",
        placeholder: "—",
      });
      rows.push({
        id: "changes",
        label: "changes",
        placeholder: "—",
      });
      break;
    case "notARepository":
      rows.push({
        id: "branch",
        label: "branch",
        placeholder: "Not a repository",
      });
      rows.push({
        id: "changes",
        label: "changes",
        placeholder: "Not a repository",
      });
      break;
    case "error":
      rows.push({
        id: "branch",
        label: "branch",
        placeholder: "Git status unavailable",
      });
      rows.push({
        id: "changes",
        label: "changes",
        placeholder: "Git status unavailable",
      });
      break;
    case "ready": {
      rows.push({
        id: "branch",
        label: "branch",
        value: git.branch ?? undefined,
        placeholder: "—",
        tooltip: git.branch ? "Click to copy the branch name" : undefined,
        onActivate: git.branch
          ? () => copyToClipboard(git.branch as string)
          : undefined,
      });
      rows.push({
        id: "changes",
        label: "changes",
        value: git.clean
          ? "Clean"
          : `${git.total} changed · ${git.staged} staged · ${git.unstaged} unstaged · ${git.untracked} untracked`,
        tooltip: "Open the Git changes view",
        onActivate: () => activateSidebarPanel("right", "git"),
      });
      break;
    }
  }

  return (
    <div className="info-rows flex flex-col">
      {rows.map((row) => (
        <InfoRow key={row.id} row={row} />
      ))}
    </div>
  );
}

/** Container: follows the active session through the active-session model and
 * reads branch/change counts from the shared Git query store — the same
 * snapshot the Git panel and the rail badge render, from the same single
 * set of queries. */
export function SessionInfoSection() {
  const { activeSessionId, cwdBySession, metaBySession } = useActiveSession();
  const cwd = activeSessionId ? cwdBySession.get(activeSessionId) : undefined;
  const meta = activeSessionId
    ? metaBySession.get(activeSessionId)
    : undefined;
  const snapshot = useSharedGitRepository();

  return (
    <SessionInfoSectionView
      active={activeSessionId !== null}
      cwd={cwd}
      shell={meta?.shell ?? null}
      git={reduceGit(snapshot, activeSessionId !== null, cwd, meta)}
    />
  );
}
