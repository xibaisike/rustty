import { Button, EmptyState, HoverActionRow, Icon } from "@ttyx/ui-kit";
import { useEffect, useState } from "react";

export interface Session {
  name: string;
  state: "running" | "paused";
  connections: number;
  created_at: number;
}

interface Props {
  sessions: Session[];
  activeSession: string | null;
  onSelect: (name: string) => void;
  onDelete: (name: string) => void;
}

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

export function SessionList({
  sessions,
  activeSession,
  onSelect,
  onDelete,
}: Props) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // An armed delete stands down on its own, so a stray first click never
  // leaves a live trigger behind.
  useEffect(() => {
    if (confirmDelete === null) return;
    const timer = setTimeout(() => setConfirmDelete(null), 4000);
    return () => clearTimeout(timer);
  }, [confirmDelete]);

  const handleDelete = (name: string) => {
    if (confirmDelete === name) {
      onDelete(name);
      setConfirmDelete(null);
    } else {
      setConfirmDelete(name);
    }
  };

  if (sessions.length === 0) {
    return (
      <EmptyState
        className="flex-1"
        icon="terminal-box"
        title="No sessions yet"
        description="Type a name above and press New to start a shell."
      />
    );
  }

  return (
    <ul
      aria-label="Sessions"
      className="m-0 flex min-h-0 flex-1 list-none flex-col gap-0.5 overflow-y-auto p-1"
    >
      {sessions.map((s) => {
        const selected = s.name === activeSession;
        const armed = confirmDelete === s.name;
        return (
          <HoverActionRow
            key={s.name}
            as="li"
            selected={selected}
            onClick={() => onSelect(s.name)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && armed) {
                e.stopPropagation();
                setConfirmDelete(null);
              }
            }}
            leading={<StatusDot state={s.state} />}
            alwaysShowActions={armed}
            actionsReserve={armed ? 92 : 32}
            meta={
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                {s.connections > 0 ? (
                  <span className="rounded-full bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] px-1.5 py-px typography-micro">
                    {s.connections} conn
                  </span>
                ) : null}
                <span title={new Date(s.created_at * 1000).toLocaleString()}>
                  {formatAge(s.created_at)}
                </span>
              </span>
            }
            actions={
              armed ? (
                <>
                  <Button
                    size="xs"
                    variant="destructive"
                    autoFocus
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(s.name);
                    }}
                  >
                    Delete
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Keep session ${s.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(null);
                    }}
                  >
                    <Icon name="close" />
                  </Button>
                </>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Delete session ${s.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(s.name);
                  }}
                >
                  <Icon name="delete-bin-6" />
                </Button>
              )
            }
          >
            {/* Whole-row mouse selection with a keyboard path on the label;
                either click bubbles to the row's handler. */}
            <button
              type="button"
              className={`min-w-0 flex-1 truncate text-left ${selected ? "font-medium" : ""}`}
              aria-current={selected ? "true" : undefined}
              title={s.name}
            >
              {s.name}
            </button>
          </HoverActionRow>
        );
      })}
    </ul>
  );
}
