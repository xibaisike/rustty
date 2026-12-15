import { Button } from "@ttyx/ui-kit";
import { useEffect, useRef, useState } from "react";

import { isServerAvailable } from "../../../../server/endpoint";
import {
  fetchVscodeLogs,
  fetchVscodeStatus,
  startVscodeServer,
  stopVscodeServer,
  type VscodeLogLine,
  type VscodeStatus,
} from "../../../../utils/vscodeApi";

/** Status and logs are polled while the section is open; the routes carry no
 * push channel, and a start or stop takes effect in the supervisor. */
const POLL_MS = 2000;
/** Lines kept in the view; the server retains far more, this is the tail. */
const LOG_LIMIT = 500;

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "The VS Code server request failed.";
}

function statusText(status: VscodeStatus | null): string {
  if (status === null) return "Checking the VS Code server…";
  switch (status.state) {
    case "running":
      return `Running on ${status.baseUrl ?? "127.0.0.1"}${
        status.pid === null ? "" : ` · pid ${status.pid}`
      }`;
    case "starting":
      return "Starting…";
    case "stopped":
      return "Stopped. Start it to use the extension host again.";
    case "failed":
      return `Failed: ${status.lastError ?? "the server reported no reason"}`;
    case "not_configured":
      return "Not configured on this server.";
  }
}

function dotState(status: VscodeStatus | null): string {
  if (status === null) return "stopped";
  if (status.state === "running") return "running";
  if (status.state === "starting") return "starting";
  if (status.state === "failed") return "failed";
  return "stopped";
}

/**
 * Settings → Server → VS Code server: the extension host the ttyx server
 * supervises in-process. Stopping it parks the supervisor, so the server stays
 * down until Start is pressed — no crash recovery brings it back on its own.
 * The log view is the server's own stdout/stderr plus the supervisor's notes,
 * the one place that output is exposed.
 */
export function VscodeServerBlock() {
  const available = isServerAvailable();
  const [status, setStatus] = useState<VscodeStatus | null>(null);
  const [logs, setLogs] = useState<VscodeLogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"starting" | "stopping" | null>(null);
  const after = useRef(0);

  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    let pending = false;
    const controller = new AbortController();

    async function poll(): Promise<void> {
      if (pending) return;
      pending = true;
      try {
        const [next, lines] = await Promise.all([
          fetchVscodeStatus(controller.signal),
          fetchVscodeLogs(after.current, controller.signal),
        ]);
        if (cancelled) return;
        setStatus(next);
        setError(null);
        if (lines.length > 0) {
          after.current = lines[lines.length - 1].id;
          setLogs((current) => [...current, ...lines].slice(-LOG_LIMIT));
        }
      } catch (cause) {
        if (cancelled) return;
        setError(messageOf(cause));
      } finally {
        pending = false;
      }
    }

    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [available]);

  async function act(
    action: "starting" | "stopping",
    call: () => Promise<VscodeStatus>,
  ): Promise<void> {
    if (busy !== null) return;
    setBusy(action);
    setError(null);
    try {
      setStatus(await call());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  }

  if (!available) {
    return (
      <div className="ttyd-settings__vscode" data-testid="vscode-server">
        <h3 className="ttyd-settings__section-label">VS Code server</h3>
        <p className="ttyd-settings__hint">
          The extension host runs inside the ttyx server, so start that server
          above to manage it.
        </p>
      </div>
    );
  }

  const running = status?.state === "running" || status?.state === "starting";

  return (
    <div className="ttyd-settings__vscode" data-testid="vscode-server">
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">VS Code server</h3>
          <p className="ttyd-settings__hint" data-testid="vscode-status">
            {statusText(status)}
          </p>
        </div>
        <span
          className="ttyd-settings__server-dot"
          data-state={dotState(status)}
          aria-hidden="true"
        />
      </header>

      {status === null ? null : status.configured ? (
        <div className="ttyd-settings__actions">
          {running ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy !== null}
              onClick={() => void act("stopping", stopVscodeServer)}
            >
              {busy === "stopping" ? "Stopping…" : "Stop VS Code server"}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => void act("starting", startVscodeServer)}
            >
              {busy === "starting" ? "Starting…" : "Start VS Code server"}
            </Button>
          )}
        </div>
      ) : (
        <p className="ttyd-settings__hint">
          This server was started without a VS Code package (
          <code>--vscode-server</code>), so there is nothing to start.
        </p>
      )}

      {error ? (
        <p className="ttyd-settings__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="ttyd-settings__field">
        <span className="ttyd-settings__field-label">Server logs</span>
        <pre className="ttyd-settings__vscode-log" data-testid="vscode-logs">
          {logs.length === 0
            ? "No output yet."
            : logs.map((line) => `${line.stream}  ${line.text}`).join("\n")}
        </pre>
      </div>
    </div>
  );
}
