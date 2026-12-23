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
 * One session row, nested one level under its workspace in the tree.
 *
 * The kit's `HoverActionRow` suppresses its actions slot, so the row fades
 * its own delete action in itself — on hover, while a child has focus, and
 * always on touch screens — and keeps it in the tab order.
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
        "group/session-row flex items-center gap-2 rounded-md px-2 py-1 hover:bg-interactive-hover",
        "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--interactive-focus-ring)]",
        active && "bg-interactive-selection hover:bg-interactive-selection",
      )}
    >
      <StatusDot state={session.state} />
      <button
        type="button"
        className={`min-w-0 flex-1 truncate text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] ${active ? "font-medium" : ""}`}
        aria-current={active ? "true" : undefined}
        title={session.name}
        onClick={() => onSelect(session.name)}
      >
        {session.name}
      </button>
      <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums typography-meta text-muted-foreground">
        {session.connections > 0 ? (
          <span className="rounded-full bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] px-1.5 py-px typography-micro">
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
          size="xs"
          variant="ghost"
          aria-label={`Delete session ${session.name}`}
          className="opacity-0 transition-opacity duration-150 ease-out group-hover/session-row:opacity-100 group-focus-within/session-row:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none"
          onClick={() => setArmed(true)}
        >
          <Icon name="delete-bin-6" />
        </Button>
      )}
    </li>
  );
}
