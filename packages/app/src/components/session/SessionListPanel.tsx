import { Button, Input } from "@ttyx/ui-kit";
import { useCallback, useState } from "react";
import { useSessionController } from "../../controller/SessionController";
import type { AppConfig } from "../../dock/appConfig";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import {
  dropTerminalSession,
  openTerminalSession,
} from "../../dock/sessionActions";
import { isServerAvailable } from "../../server/endpoint";
import { SessionList } from "./SessionList";

interface Props {
  config: AppConfig;
}

/**
 * View — pure render plus event wiring. All data comes from the controller;
 * no fetching, no model-state duplication.
 */
export function SessionListPanel({ config }: Props) {
  const { activeSessionId, deleteSession: removeSession } = useActiveSession();
  const { sessions, status, error, refresh, createSession, deleteSession } =
    useSessionController();
  const [newName, setNewName] = useState("");

  const handleSelect = useCallback((name: string) => {
    openTerminalSession(name);
  }, []);

  const handleCreate = useCallback(
    async (name: string) => {
      await createSession(name);
      // After creating, activate the new session.
      openTerminalSession(name);
    },
    [createSession],
  );

  const handleDelete = useCallback(
    async (name: string) => {
      if (activeSessionId === name) removeSession(name);
      dropTerminalSession(name);
      await deleteSession(name);
    },
    [activeSessionId, removeSession, deleteSession],
  );

  const submitCreate = useCallback(() => {
    const name = newName.trim();
    if (!name) return;
    void handleCreate(name);
    setNewName("");
  }, [newName, handleCreate]);

  // suppress unused warning — config is available for future use
  void config;
  const offline = !isServerAvailable();

  return (
    <section aria-label="Sessions" className="flex h-full min-h-0 flex-col">
      <header className="flex h-9 shrink-0 items-center justify-end border-b px-2">
        <div className="new-session-form flex items-center gap-1">
          <Input
            inputSize="compact"
            className="w-[104px]"
            placeholder="Session name"
            aria-label="Session name"
            maxLength={63}
            value={newName}
            disabled={offline}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitCreate()}
          />
          <Button
            size="sm"
            onClick={submitCreate}
            disabled={offline || !newName.trim()}
          >
            New
          </Button>
        </div>
      </header>
      {offline ? (
        <p className="m-0 border-b px-3 py-2 typography-meta text-muted-foreground">
          Server is not running. Start it in Settings → Server.
        </p>
      ) : null}
      <SessionList
        sessions={sessions}
        activeSession={activeSessionId}
        onSelect={handleSelect}
        onDelete={(name) => void handleDelete(name)}
      />
    </section>
  );
}
