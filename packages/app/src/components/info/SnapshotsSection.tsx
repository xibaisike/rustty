import { useState } from "react";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { Button, Input, Skeleton } from "@ttyx/ui-kit";
import {
  SnapshotCreateIcon,
  SnapshotDeleteIcon,
  SnapshotDownloadIcon,
  SnapshotOpenIcon,
  SnapshotRenameIcon,
} from "../icons";
import {
  SnapshotApiError,
  createSnapshot,
  deleteSnapshot,
  renameSnapshot,
  snapshotDownloadUrl,
  snapshotOpenUrl,
  startDeepCapture,
  type SnapshotEntry,
  type SnapshotListResponse,
} from "../../utils/snapshotApi";
import { StaleNotice } from "./ProcessesSection";
import { useSnapshotController } from "../../controller/SnapshotController";

/** Same rule as the server: `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` — no
 * separators, no `..`, no leading dot. */
export function isValidSnapshotName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name);
}

function deepTooltip(deep: SnapshotListResponse["deep"]): string {
  if (deep.eligible) {
    return `Scroll ${deep.app} through its full content into one HTML file`;
  }
  if (deep.app) {
    return `Deep capture needs a foreground app that is not the shell (current: ${deep.app})`;
  }
  return "Deep capture needs an app running in the session foreground";
}

/** Backward-compatible view type for the snapshot list. */
export interface SnapshotListView {
  data: SnapshotListResponse | null;
  loading: boolean;
  stale: boolean;
}

export interface SnapshotsSectionViewProps {
  active: boolean;
  sessionName: string | null;
  view: SnapshotListView;
  busy: boolean;
  error: string | null;
  onCreateFull: () => void;
  onCreateDeep: () => void;
  onRename: (name: string, next: string) => void;
  onDelete: (name: string) => void;
}

function SnapshotRow({
  sessionName,
  snapshot,
  renaming,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onDelete,
}: {
  sessionName: string;
  snapshot: SnapshotEntry;
  renaming: boolean;
  onStartRename: () => void;
  onSubmitRename: (next: string) => void;
  onCancelRename: () => void;
  onDelete: (name: string) => void;
}) {
  const [draft, setDraft] = useState(snapshot.name);
  const [confirming, setConfirming] = useState(false);

  if (renaming) {
    const submit = () => {
      const next = draft.trim();
      if (isValidSnapshotName(next)) onSubmitRename(next);
    };
    return (
      <li
        className="snapshot-row snapshot-row--renaming flex items-center px-1 py-0.5"
        data-name={snapshot.name}
      >
        <form
          className="snapshot-rename flex min-w-0 flex-1 items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Input
            inputSize="compact"
            className="snapshot-rename__input min-w-0 flex-1"
            value={draft}
            maxLength={64}
            autoFocus
            aria-label="New snapshot name"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onCancelRename();
            }}
          />
          <Button
            type="submit"
            size="xs"
            className="snapshot-rename__save"
            disabled={!isValidSnapshotName(draft.trim())}
          >
            Save
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="snapshot-rename__cancel"
            onClick={onCancelRename}
          >
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  return (
    <li
      className="snapshot-row group/snap flex items-center gap-2 rounded-md px-1 py-1 hover:bg-interactive-hover"
      data-name={snapshot.name}
    >
      <span
        className="snapshot-row__name min-w-0 flex-1 truncate typography-ui-label"
        title={snapshot.name}
      >
        {snapshot.name}
      </span>
      <span
        className={`snapshot-row__badge snapshot-row__badge--${snapshot.type} shrink-0 rounded-md px-1 typography-micro font-semibold uppercase ${
          snapshot.type === "deep"
            ? "text-[color:var(--status-info)]"
            : "text-[color:var(--status-success)]"
        }`}
      >
        {snapshot.type}
      </span>
      <span className="snapshot-row__size shrink-0 typography-meta text-muted-foreground">
        {snapshot.size} kb
      </span>
      <span className="snapshot-row__actions pointer-events-none flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-out group-hover/snap:pointer-events-auto group-hover/snap:opacity-100">
        <Button asChild variant="ghost" size="xs" className="snapshot-action">
          <a
            href={snapshotDownloadUrl(sessionName, snapshot.name)}
            download
            title={`Download ${snapshot.name}`}
          >
            <SnapshotDownloadIcon />
          </a>
        </Button>
        <Button asChild variant="ghost" size="xs" className="snapshot-action">
          <a
            href={snapshotOpenUrl(sessionName, snapshot.name)}
            target="_blank"
            rel="noreferrer"
            title={`Open ${snapshot.name} in a new tab`}
          >
            <SnapshotOpenIcon />
          </a>
        </Button>
        <Button
          variant="ghost"
          size="xs"
          className="snapshot-action"
          title={`Rename ${snapshot.name}`}
          onClick={() => {
            setDraft(snapshot.name);
            onStartRename();
          }}
        >
          <SnapshotRenameIcon />
        </Button>
        <Button
          variant={confirming ? "destructive" : "ghost"}
          size="xs"
          className={`snapshot-action snapshot-action--delete${
            confirming ? " snapshot-action--confirm" : ""
          }`}
          title={confirming ? `Confirm delete ${snapshot.name}` : `Delete ${snapshot.name}`}
          onClick={() => {
            if (confirming) {
              onDelete(snapshot.name);
              setConfirming(false);
            } else {
              setConfirming(true);
            }
          }}
        >
          {confirming ? "Confirm" : <SnapshotDeleteIcon />}
        </Button>
      </span>
    </li>
  );
}

/** Pure view: renders the given list view and delegates every mutation to
 * the container, so tests can drive all states without a network. */
export function SnapshotsSectionView({
  active,
  sessionName,
  view,
  busy,
  error,
  onCreateFull,
  onCreateDeep,
  onRename,
  onDelete,
}: SnapshotsSectionViewProps) {
  if (!active || sessionName === null) {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="snapshots-no-session">
        No active session
      </p>
    );
  }
  if (view.loading && view.data === null) {
    return (
      <div
        className="info-loading flex flex-col gap-1 p-1"
        data-testid="snapshots-loading"
        role="status"
        aria-label="Snapshots loading"
      >
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-32" />
      </div>
    );
  }
  if (view.data === null) {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="snapshots-unavailable">
        Snapshots unavailable
      </p>
    );
  }

  const deep = view.data.deep;
  const capture = view.data.capture;
  const capturing = capture?.state === "running";
  const stale = view.stale ? <StaleNotice section="snapshots" /> : null;
  const actions = (
    <div className="snapshot-toolbar flex items-center gap-1 pb-1">
      <Button
        size="sm"
        className="snapshot-create gap-1"
        data-testid="snapshot-create-full"
        disabled={busy}
        title="Capture the visible screen as an HTML snapshot"
        onClick={onCreateFull}
      >
        <SnapshotCreateIcon /> Snapshot
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="snapshot-create snapshot-create--deep gap-1"
        data-testid="snapshot-create-deep"
        disabled={busy || !deep.eligible || capturing}
        title={capturing ? "A deep capture is already running" : deepTooltip(deep)}
        onClick={onCreateDeep}
      >
        <SnapshotCreateIcon /> Deep
      </Button>
    </div>
  );

  return (
    <div className="snapshot-panel flex min-w-0 flex-col gap-1">
      {actions}
      {stale}
      {capturing && (
        <p
          className="snapshot-capture-pending m-0 typography-micro text-muted-foreground"
          data-testid="snapshots-capture-pending"
          role="status"
        >
          Deep capture running… {capture.pages} {capture.pages === 1 ? "page" : "pages"} so far
        </p>
      )}
      {capture?.state === "failed" && (
        <p
          className="snapshot-capture-failed m-0 typography-micro text-[color:var(--destructive)]"
          data-testid="snapshots-capture-failed"
        >
          Deep capture failed: {capture.reason ?? "unknown reason"}
        </p>
      )}
      {error !== null && (
        <p className="snapshot-error m-0 typography-micro text-[color:var(--destructive)]" data-testid="snapshots-error">
          {error}
        </p>
      )}
      {view.data.snapshots.length === 0 ? (
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="snapshots-empty">
          No snapshots yet
        </p>
      ) : (
        <ul className="snapshot-list m-0 flex list-none flex-col gap-0.5 p-0" data-testid="snapshots-list">
          {view.data.snapshots.map((snapshot) => (
            <SnapshotRowContainer
              key={snapshot.name}
              sessionName={sessionName}
              snapshot={snapshot}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function SnapshotRowContainer({
  sessionName,
  snapshot,
  onRename,
  onDelete,
}: {
  sessionName: string;
  snapshot: SnapshotEntry;
  onRename: (name: string, next: string) => void;
  onDelete: (name: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <SnapshotRow
      sessionName={sessionName}
      snapshot={snapshot}
      renaming={renaming}
      onStartRename={() => setRenaming(true)}
      onSubmitRename={(next) => {
        setRenaming(false);
        onRename(snapshot.name, next);
      }}
      onCancelRename={() => setRenaming(false)}
      onDelete={onDelete}
    />
  );
}

/**
 * Container — uses the SnapshotController for data, adapts to the View's prop shape.
 */
export function SnapshotsSection() {
  const { activeSessionId } = useActiveSession();
  const { data, status, stale, refresh } = useSnapshotController(activeSessionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view: SnapshotListView = {
    data,
    loading: status === "loading",
    stale,
  };

  const session = activeSessionId;
  const runMutation = (mutation: () => Promise<unknown>) => {
    if (session === null) return;
    setBusy(true);
    setError(null);
    void mutation()
      .then(() => void refresh())
      .catch((err: unknown) => {
        const message =
          err instanceof SnapshotApiError || err instanceof Error
            ? err.message
            : "Snapshot request failed.";
        setError(message);
      })
      .finally(() => setBusy(false));
  };

  return (
    <SnapshotsSectionView
      active={session !== null}
      sessionName={session}
      view={view}
      busy={busy}
      error={error}
      onCreateFull={() => runMutation(() => createSnapshot(session as string))}
      onCreateDeep={() => runMutation(() => startDeepCapture(session as string))}
      onRename={(name, next) =>
        runMutation(() => renameSnapshot(session as string, name, next))
      }
      onDelete={(name) => runMutation(() => deleteSnapshot(session as string, name))}
    />
  );
}
