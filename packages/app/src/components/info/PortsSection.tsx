import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { Skeleton } from "@ttyx/ui-kit";
import type { ListenerRecord } from "../../utils/processApi";
import { StaleNotice, type SectionPresentationProps } from "./ProcessesSection";
import { useProcessController } from "../../controller/ProcessController";

/** Bracket IPv6 endpoints so host:port stays readable (`[::1]:8080`). */
export function formatEndpoint(listener: ListenerRecord): string {
  const host = listener.localAddress.includes(":")
    ? `[${listener.localAddress}]`
    : listener.localAddress;
  return `${host}:${listener.localPort}`;
}

/** Pure view: listening ports of the active session's process tree.
 * Read-only by contract — no forwarding or open-in-browser affordances. */
export function PortsSectionView({
  active,
  view,
  group,
}: SectionPresentationProps) {
  if (!active) {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="ports-no-session">
        No active session
      </p>
    );
  }
  if (view.loading && view.snapshot === null) {
    return (
      <div
        className="info-loading flex flex-col gap-1 p-1"
        data-testid="ports-loading"
        role="status"
        aria-label="Listening ports loading"
      >
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-3 w-32" />
      </div>
    );
  }
  if (view.snapshot === null || view.snapshot.state === "unavailable") {
    return (
      <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="ports-unavailable">
        Inspection unavailable
      </p>
    );
  }
  const stale = view.stale ? <StaleNotice section="ports" /> : null;
  if (group === null || group.state === "unavailable") {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="ports-unavailable">
          Inspection unavailable
        </p>
      </>
    );
  }
  if (group.state === "notStarted") {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="ports-not-started">
          Not started
        </p>
      </>
    );
  }
  if (group.listeners.length === 0) {
    return (
      <>
        {stale}
        <p className="info-empty m-1 typography-meta italic text-muted-foreground" data-testid="ports-empty">
          No listening ports
        </p>
      </>
    );
  }
  return (
    <>
      {stale}
      <ul className="port-list m-0 flex list-none flex-col gap-0.5 p-0">
        {group.listeners.map((listener) => (
          <li
            key={`${listener.protocol}-${listener.localAddress}-${listener.localPort}`}
            className="port-row flex items-baseline gap-2 rounded px-1 py-0.5"
            data-port={listener.localPort}
          >
            <span className="port-row__protocol shrink-0 rounded-md bg-[color:var(--secondary)] px-1 typography-micro font-semibold uppercase text-muted-foreground">
              {listener.protocol.toUpperCase()}
            </span>
            <span className="port-row__endpoint min-w-0 flex-1 truncate typography-code">
              {formatEndpoint(listener)}
            </span>
            <span
              className="port-row__owner max-w-[45%] shrink-0 truncate typography-micro text-muted-foreground"
              title={listener.command ?? undefined}
            >
              {listener.command ?? `pid ${listener.pid}`}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Container — uses the ProcessController for data, adapts to the View's prop shape.
 */
export function PortsSection() {
  const { activeSessionId } = useActiveSession();
  const { snapshot: processData, status, stale } = useProcessController();

  const view = {
    snapshot: processData,
    loading: status === "loading",
    stale,
  };

  const group =
    activeSessionId !== null && processData !== null
      ? (processData.sessions.find((s) => s.name === activeSessionId) ?? null)
      : null;

  return (
    <PortsSectionView
      active={activeSessionId !== null}
      view={view}
      group={group}
    />
  );
}
