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
import {
  EmptyState,
  ErrorBanner,
  StatusPill,
} from "../../../common/primitives";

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

function pillTone(
  status: VscodeStatus | null,
): "running" | "starting" | "stopped" | "error" {
  if (status === null) return "stopped";
  if (status.state === "running") return "running";
  if (status.state === "starting") return "starting";
  if (status.state === "failed") return "error";
  return "stopped";
}

function pillLabel(status: VscodeStatus | null): string {
  if (status === null) return "Checking…";
  switch (status.state) {
    case "running":
      return "Running";
    case "starting":
      return "Starting…";
    case "stopped":
      return "Stopped";
    case "failed":
      return "Failed";
    case "not_configured":
      return "Not configured";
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
 * Settings → Server → VS Code server: status card with lifecycle facts grid,
 * start/stop control, and a log drawer with clear action. Preserves tabs
 * (`Lifecycle` / `Log`), polling, and all existing test contracts.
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
      <div
        className="proto-server__card ttyd-settings__vscode"
        data-testid="vscode-server"
      >
        <header className="proto-server__card-head">
          <div className="proto-server__card-title-group">
            <div className="proto-server__card-title-row">
              <h3 className="ttyd-settings__section-label proto-server__title">
                VS Code server
              </h3>
              <StatusPill tone="muted" label="Offline" />
            </div>
          </div>
        </header>
        <EmptyState
          title="Extension host unavailable"
          detail="The extension host runs inside the ttyx server, so start that server above to manage it."
        />
      </div>
    );
  }

  const running = status?.state === "running" || status?.state === "starting";

  return (
    <div
      className="proto-server__card ttyd-settings__vscode"
      data-testid="vscode-server"
    >
      <header className="proto-server__card-head">
        <div className="proto-server__card-title-group">
          <div className="proto-server__card-title-row">
            <h3 className="ttyd-settings__section-label proto-server__title">
              VS Code server
            </h3>
            <StatusPill tone={pillTone(status)} label={pillLabel(status)} />
          </div>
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

      {error ? <ErrorBanner message={error} /> : null}

      {status === null ? null : !status.configured ? (
        <EmptyState
          title="VS Code server not configured"
          detail={
            <>
              This server was started without a VS Code package (
              <code>--vscode-server</code>), so there is nothing to start.
            </>
          }
        />
      ) : (
        <div className="proto-server__drawer">
          <div className="proto-server__drawer-bar">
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
              {logs.length > 0 ? (
                <span className="proto-server__tab-count" aria-hidden="true">
                  {logs.length} lines
                </span>
              ) : null}
            </Tabs>
            {tab === "log" && logs.length > 0 ? (
              <Button size="xs" variant="ghost" onClick={() => setLogs([])}>
                Clear
              </Button>
            ) : null}
          </div>

          <div
            className="ttyd-settings__vscode-panel"
            role="tabpanel"
            id="vscode-panel-lifecycle"
            aria-labelledby="vscode-tab-lifecycle"
            hidden={tab !== "lifecycle"}
          >
            <div className="ttyd-settings__vscode-lifecycle">
              <dl className="ttyd-settings__vscode-facts proto-server__facts">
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
            className="ttyd-settings__vscode-panel ttyd-settings__vscode-log proto-server__log"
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
        </div>
      )}
    </div>
  );
}
