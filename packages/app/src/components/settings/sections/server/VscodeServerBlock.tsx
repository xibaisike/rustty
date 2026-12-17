import { Button, Tab, Tabs } from "@ttyx/ui-kit";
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
/** How close to the end counts as "at the bottom" for the log's follow. */
const FOLLOW_SLACK_PX = 24;

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "The VS Code server request failed.";
}

function statusText(status: VscodeStatus | null): string {
  if (status === null) return "Checking the VS Code server…";
  switch (status.state) {
    case "running":
      return "Running.";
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

/** What the supervisor reports, minus the state the header already states.
 * A failure's reason stays in the header, so it is not repeated here. */
function facts(status: VscodeStatus): Array<{ label: string; value: string }> {
  const rows = [
    {
      label: "Process id",
      value: status.pid === null ? "—" : String(status.pid),
    },
    { label: "Extension host", value: status.baseUrl ?? "—" },
    { label: "Relay address", value: status.relayAddress ?? "—" },
    { label: "Restarts", value: String(status.restarts) },
  ];
  if (status.lastError !== null && status.state !== "failed") {
    rows.push({ label: "Last error", value: status.lastError });
  }
  return rows;
}

/**
 * Settings → Server → VS Code server: the extension host the ttyx server
 * supervises in-process. Stopping it parks the supervisor, so the server stays
 * down until Start is pressed — no crash recovery brings it back on its own.
 *
 * The header carries the state, the Lifecycle tab the supervisor's facts and
 * the one control, the Log tab the server's own stdout/stderr plus the
 * supervisor's notes — the one place that output is exposed. The log keeps
 * following the tail from the poll even while its tab is closed, so opening it
 * shows the whole tail rather than the lines since it was last open.
 */
export function VscodeServerBlock() {
  const available = isServerAvailable();
  const [status, setStatus] = useState<VscodeStatus | null>(null);
  const [logs, setLogs] = useState<VscodeLogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"starting" | "stopping" | null>(null);
  const [tab, setTab] = useState<"lifecycle" | "log">("lifecycle");
  const after = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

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

  // The log sticks to its tail until the reader scrolls away from the end,
  // and it re-follows when its tab opens onto the lines gathered meanwhile.
  useEffect(() => {
    const element = logRef.current;
    if (tab !== "log" || logs.length === 0 || !follow.current) return;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [logs, tab]);

  function onLogScroll(): void {
    const element = logRef.current;
    if (element === null) return;
    follow.current =
      element.scrollHeight - element.scrollTop - element.clientHeight <
      FOLLOW_SLACK_PX;
  }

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

      {error ? (
        <p className="ttyd-settings__error" role="alert">
          {error}
        </p>
      ) : null}

      {status === null ? null : !status.configured ? (
        <p className="ttyd-settings__hint">
          This server was started without a VS Code package (
          <code>--vscode-server</code>), so there is nothing to start.
        </p>
      ) : (
        <>
          <Tabs
            value={tab}
            onValueChange={(value) =>
              setTab(value === "log" ? "log" : "lifecycle")
            }
            aria-label="VS Code server"
          >
            <Tab
              id="vscode-tab-lifecycle"
              value="lifecycle"
              aria-controls="vscode-panel-lifecycle"
            >
              Lifecycle
            </Tab>
            <Tab
              id="vscode-tab-log"
              value="log"
              aria-controls="vscode-panel-log"
            >
              Log
            </Tab>
          </Tabs>

          <div
            className="ttyd-settings__vscode-panel"
            role="tabpanel"
            id="vscode-panel-lifecycle"
            aria-labelledby="vscode-tab-lifecycle"
            hidden={tab !== "lifecycle"}
          >
            <div className="ttyd-settings__vscode-lifecycle">
              <dl className="ttyd-settings__vscode-facts">
                {facts(status).map((fact) => (
                  <div key={fact.label} className="ttyd-settings__vscode-fact">
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
              {running ? (
                <p className="ttyd-settings__hint">
                  Stopping parks the supervisor, so the extension host stays
                  down until you start it again.
                </p>
              ) : null}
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
            </div>
          </div>

          <div
            className="ttyd-settings__vscode-panel ttyd-settings__vscode-log"
            role="tabpanel"
            id="vscode-panel-log"
            aria-labelledby="vscode-tab-log"
            hidden={tab !== "log"}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs a tab stop to be keyboard-scrollable
            tabIndex={0}
            ref={logRef}
            onScroll={onLogScroll}
            data-testid="vscode-logs"
          >
            {logs.length === 0
              ? "No output yet."
              : logs.map((line) => (
                  <p
                    key={line.id}
                    className="ttyd-settings__vscode-line"
                    data-stream={line.stream}
                  >
                    <span className="ttyd-settings__vscode-stream">
                      {line.stream}
                    </span>
                    <span>{line.text}</span>
                  </p>
                ))}
          </div>
        </>
      )}
    </div>
  );
}
