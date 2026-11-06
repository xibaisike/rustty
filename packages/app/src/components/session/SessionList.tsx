import { useState } from "react";
import { Button, EmptyState, HoverActionRow } from "@ttyx/ui-kit";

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

export function SessionList({
  sessions,
  activeSession,
  onSelect,
  onDelete,
}: Props) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const handleDelete = (name: string) => {
    if (confirmDelete === name) {
      onDelete(name);
      setConfirmDelete(null);
    } else {
      setConfirmDelete(name);
    }
  };

  if (sessions.length === 0) {
    return <EmptyState title="No sessions yet" />;
  }

  return (
    <div role="list" aria-label="Sessions" className="flex flex-col gap-0.5">
      {sessions.map((s) => (
        <HoverActionRow
          key={s.name}
          role="listitem"
          className="session-item"
          selected={s.name === activeSession}
          onClick={() => onSelect(s.name)}
          meta={`${s.state} · ${s.connections} conn`}
          actions={
            <Button
              size="sm"
              variant={confirmDelete === s.name ? "destructive" : "ghost"}
              onClick={(e) => {
                e.stopPropagation();
                handleDelete(s.name);
              }}
            >
              {confirmDelete === s.name ? "Confirm" : "Del"}
            </Button>
          }
        >
          {/* The row keeps whole-row mouse selection (parity with the previous
              panel); the label button carries the keyboard path. The click
              bubbles to the row's handler either way. */}
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left"
          >
            {s.name}
          </button>
        </HoverActionRow>
      ))}
    </div>
  );
}
