import { Button, cn, Icon } from "@ttyx/ui-kit";
import { useEffect, useState } from "react";

import type { Session } from "../../models/SessionModel";

/** created_at is unix seconds; the poll refresh re-renders keep it current. */
function formatAge(createdAtSeconds: number): string {
  const seconds = Math.max(0, Date.now() / 1000 - createdAtSeconds);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function StatusDot({ state }: { state: Session["state"] }) {
  const running = state === "running";
  const color = running ? "var(--status-success)" : "var(--status-warning)";
  return (
    <span
      className="relative inline-flex size-2 shrink-0 items-center justify-center"
      title={running ? "Running" : "Paused"}
    >
      {running ? (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full opacity-40 motion-safe:animate-pulse"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span
        aria-hidden
        className="relative size-1.5 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span className="sr-only">{running ? "Running" : "Paused"}</span>
    </span>
  );
}

interface Props {
  session: Session;
  active: boolean;
  /** The row's key in the tree's keyboard cursor. */
  treeKey: string;
  /** Whether the row is the tree's single tab stop. */
  focused: boolean;
  onSelect: (name: string) => void;
  onDelete: (name: string) => void;
}

/**
 * One session row, nested one level under its workspace in the tree —
 * VS Code-native: compact 26px row, hairline active indicator on the
 * leading edge, inline meta, and hover-revealed delete.
 */
export function SessionRow({
  session,
  active,
  treeKey,
  focused,
  onSelect,
  onDelete,
}: Props) {
  const [armed, setArmed] = useState(false);

  // An armed delete stands down on its own, so a stray first click never
  // leaves a live trigger behind.
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <li
      role="treeitem"
      aria-level={2}
      aria-selected={active}
      data-tree-key={treeKey}
      tabIndex={focused ? 0 : -1}
      className={cn(
        "group/session-row relative flex min-h-[26px] items-center gap-2 rounded-[4px] pr-1 pl-2 text-[12.5px] leading-none hover:bg-interactive-hover",
        "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--interactive-focus-ring)]",
        active && "bg-interactive-selection hover:bg-interactive-selection",
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-0 w-[2px] rounded-full bg-[var(--primary)]"
        />
      ) : null}
      <StatusDot state={session.state} />
      <button
        type="button"
        className={cn(
          "min-w-0 flex-1 truncate py-1 text-left leading-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]",
          active ? "font-medium text-foreground" : "text-foreground/90",
        )}
        aria-current={active ? "true" : undefined}
        title={session.name}
        onClick={() => onSelect(session.name)}
      >
        {session.name}
      </button>
      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
        {session.connections > 0 ? (
          <span className="rounded-[3px] border border-border bg-muted px-1 py-px text-[10.5px] text-muted-foreground">
            {session.connections} conn
          </span>
        ) : null}
        <span title={new Date(session.created_at * 1000).toLocaleString()}>
          {formatAge(session.created_at)}
        </span>
      </span>
      {armed ? (
        <>
          <Button
            size="xs"
            variant="destructive"
            autoFocus
            onClick={() => {
              onDelete(session.name);
              setArmed(false);
            }}
          >
            Delete
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-label={`Keep session ${session.name}`}
            onClick={() => setArmed(false)}
          >
            <Icon name="close" />
          </Button>
        </>
      ) : (
        <Button
          size="icon"
          variant="ghost"
          aria-label={`Delete session ${session.name}`}
          className="size-5 opacity-0 transition-opacity duration-150 ease-out group-hover/session-row:opacity-100 group-focus-within/session-row:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none"
          onClick={() => setArmed(true)}
        >
          <Icon name="delete-bin-6" className="size-3" />
        </Button>
      )}
    </li>
  );
}
