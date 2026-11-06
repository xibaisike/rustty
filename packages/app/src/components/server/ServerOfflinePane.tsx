import { Button } from "@ttyx/ui-kit";
import { useState } from "react";

import { startServer } from "../../server/actions";
import { requestSettingsOpen } from "../../settings/settingsIntents";

/**
 * The shell with no server: the welcome center and any persisted terminal pane
 * render this instead of a session UI, so nothing opens a socket that can only
 * fail. Starting is also available in Settings → Server (the section this
 * button opens), which is the one place that owns the port.
 */
export function ServerOfflinePane({
  variant = "pane",
}: {
  variant?: "pane" | "welcome";
}) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleStart(): Promise<void> {
    setStarting(true);
    setError(null);
    const result = await startServer();
    if (!result.ok) {
      setError(result.error);
      setStarting(false);
    }
  }

  return (
    <div
      className={
        variant === "welcome"
          ? "flex h-full w-full flex-col items-center justify-center gap-4 bg-[color:var(--color-status)] p-6 text-center text-foreground"
          : "flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-foreground"
      }
      data-testid="server-offline"
    >
      <h2 className="m-0 font-mono text-[18px] font-semibold tracking-[0.04em]">
        Server is not running
      </h2>
      <p className="m-0 max-w-[380px] typography-meta text-muted-foreground">
        Start the local ttyd server to open terminals, browse files, run git,
        and use agents. The server listens on this machine only.
      </p>
      <div className="flex items-center gap-2">
        <Button
          size={variant === "welcome" ? "default" : "sm"}
          onClick={() => void handleStart()}
          disabled={starting}
        >
          {starting ? "Starting…" : "Start server"}
        </Button>
        <Button
          size={variant === "welcome" ? "default" : "sm"}
          variant="outline"
          onClick={() => requestSettingsOpen("server")}
        >
          Server settings
        </Button>
      </div>
      {error ? (
        <p
          className="m-0 typography-meta text-[var(--error-text)]"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
