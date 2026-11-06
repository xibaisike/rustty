import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { Skeleton } from "@ttyx/ui-kit";
import type { ProcessRecord, ProcessSnapshot, SessionProcessGroup } from "../../utils/processApi";
import { useProcessController } from "../../controller/ProcessController";

/** Read-only presentation states shared by the Processes and Ports sections. */
export type ProcessSnapshotView = {
  snapshot: ProcessSnapshot | null;
  loading: boolean;
  stale: boolean;
};

export type SectionPresentationProps = {
  active: boolean;
  view: ProcessSnapshotView;
  /** The active session's group, when the snapshot contains it. */
  group: SessionProcessGroup | null;
};

export interface ProcessNode {
  record: ProcessRecord;
  children: ProcessNode[];
}

/** Link processes into a tree by ppid; a process whose parent is missing
 * (vanished mid-scan) surfaces as a top-level node. */
export function buildProcessTree(processes: ProcessRecord[]): ProcessNode[] {
  const pids = new Set(processes.map((p) => p.pid));
  const roots: ProcessRecord[] = [];
  const childrenOf = new Map<number, ProcessRecord[]>();
  for (const record of processes) {
    if (record.ppid !== null && pids.has(record.ppid)) {
      const siblings = childrenOf.get(record.ppid) ?? [];
      siblings.push(record);
      childrenOf.set(record.ppid, siblings);
    } else {
      roots.push(record);
    }
  }
  const make = (record: ProcessRecord): ProcessNode => ({
    record,
    children: (childrenOf.get(record.pid) ?? []).map(make),
  });
  return roots.map(make);
}

export function StaleNotice({ section }: { section: string }) {
  return (
    <p className="info-stale m-0 rounded-md border px-1.5 py-0.5 typography-micro text-muted-foreground" data-testid={`${section}-stale`}>
      Refresh failed — data may be stale
    </p>
  );
}

function ProcessTree({ nodes }: { nodes: ProcessNode[] }) {
  return (
    <ul className="process-tree m-0 list-none p-0">
      {nodes.map((node) => (
        <li key={node.record.pid} className="process-node flex flex-col">
          <div className="process-row flex items-baseline gap-2 rounded px-1 py-0.5" data-pid={node.record.pid}>
            <span className="process-row__command min-w-0 flex-1 truncate typography-code">{node.record.command}</span>
            <span className="process-row__pid shrink-0 typography-meta text-muted-foreground">{node.record.pid}</span>
          </div>
          {node.record.cwd && (
            <div className="process-row__cwd truncate px-1 typography-micro text-muted-foreground" title={node.record.cwd}>
              {node.record.cwd}
            </div>
          )}
          {node.children.length > 0 && (
            <div className="process-tree__children ml-2 border-s py-0.5 pl-2">
              <ProcessTree nodes={node.children} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Pure view: renders the already-selected group for the active session.
 * Read-only by contract — no mutation or navigation affordances. */
export function ProcessesSectionView({
  active,
  view,
  group,
}: SectionPresentationProps) {
  if (!active) {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="processes-no-session">
        No active session
      </p>
    );
  }
  if (view.loading && view.snapshot === null) {
    return (
      <div
        className="info-loading flex flex-col gap-1 p-1"
        data-testid="processes-loading"
        role="status"
        aria-label="Loading processes"
      >
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-36" />
        <Skeleton className="h-3 w-28" />
      </div>
    );
  }
  if (view.snapshot === null || view.snapshot.state === "unavailable") {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="processes-unavailable">
        Inspection unavailable
      </p>
    );
  }
  const stale = view.stale ? <StaleNotice section="processes" /> : null;
  if (group === null || group.state === "unavailable") {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="processes-unavailable">
          Inspection unavailable
        </p>
      </>
    );
  }
  if (group.state === "notStarted") {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="processes-not-started">
          Not started
        </p>
      </>
    );
  }
  if (group.processes.length === 0) {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="processes-empty">
          No processes
        </p>
      </>
    );
  }
  return (
    <>
      {stale}
      <ProcessTree nodes={buildProcessTree(group.processes)} />
    </>
  );
}

/**
 * Container — uses the ProcessController for data, adapts to the View's prop shape.
 */
export function ProcessesSection() {
  const { activeSessionId } = useActiveSession();
  const { snapshot: processData, status, stale } = useProcessController();

  const view: ProcessSnapshotView = {
    snapshot: processData,
    loading: status === "loading",
    stale,
  };

  const group =
    activeSessionId !== null && processData !== null
      ? (processData.sessions.find((s) => s.name === activeSessionId) ?? null)
      : null;

  return (
    <ProcessesSectionView
      active={activeSessionId !== null}
      view={view}
      group={group}
    />
  );
}
