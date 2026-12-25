import { Button, Input, useConfirmDialog } from "@ttyx/ui-kit";
import { useState } from "react";

import { isTauri } from "../../../../contants/tauri";
import { startServer, stopServer } from "../../../../server/actions";
import { getServerEndpoint, serverPort } from "../../../../server/endpoint";
import { serverPortStore } from "../../../../settings/serverPort";
import {
  EmptyState,
  ErrorBanner,
  StatusPill,
} from "../../../common/primitives";
import { VscodeServerBlock } from "./VscodeServerBlock";
import "./server.scss";

/**
 * Settings → Server: two-card VS Code-native layout — ttyd server status
 * card (endpoint badge, port input, start/stop) + VS Code extension host
 * card with collapsible log drawer. Preserves all existing test contracts.
 */
export function ServerSection() {
  const { confirm, dialog } = useConfirmDialog();
  const desktop = isTauri();
  const endpoint = getServerEndpoint();
  const boundPort = serverPort();
  const running = boundPort !== null;

  const [portText, setPortText] = useState(String(serverPortStore.get()));
  const [busy, setBusy] = useState<"starting" | "stopping" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedPort = Number(portText);
  const portValid =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65_535;
  // A browser-served page is by definition next to a live server.
  const dotState = desktop ? (running ? "running" : "stopped") : "running";
  const hostLabel = !desktop
    ? window.location.host || "local"
    : running
      ? `${endpoint.mode === "remote" ? endpoint.origin.replace(/^https?:\/\//, "") : "127.0.0.1"}:${boundPort}`
      : `127.0.0.1:${portText}`;

  async function handleStart(): Promise<void> {
    if (!portValid || busy !== null) return;
    if (parsedPort !== serverPortStore.get()) serverPortStore.set(parsedPort);
    setBusy("starting");
    setError(null);
    const result = await startServer(parsedPort);
    if (!result.ok) {
      setError(result.error);
      setBusy(null);
    }
  }

  async function handleStop(): Promise<void> {
    const accepted = await confirm({
      title: "Stop the server?",
      message:
        "Every open terminal, editor, diff and agent run disconnects. Start the server again from this section when you need them back.",
      action: "Stop server",
      decline: "Keep running",
      destructive: true,
    });
    if (!accepted) return;
    setBusy("stopping");
    setError(null);
    const result = await stopServer();
    if (!result.ok) {
      setError(result.error);
      setBusy(null);
    }
  }

  return (
    <section
      className="ttyd-settings__section proto-server"
      data-testid="settings-server"
    >
      {dialog}

      <div className="proto-server__card">
        <header className="proto-server__card-head">
          <div className="proto-server__card-title-group">
            <div className="proto-server__card-title-row">
              <h3 className="ttyd-settings__section-label proto-server__title">
                ttyd server
              </h3>
              <StatusPill
                tone={dotState}
                label={
                  !desktop
                    ? "Managed externally"
                    : running
                      ? busy === "stopping"
                        ? "Stopping…"
                        : "Running"
                      : busy === "starting"
                        ? "Starting…"
                        : "Stopped"
                }
              />
            </div>
            <p className="ttyd-settings__hint" data-testid="server-status">
              {!desktop
                ? "This UI is served by a ttyd server; manage it where that process was launched."
                : running
                  ? `Running on ${endpoint.mode === "remote" ? endpoint.origin.replace(/^https?:\/\//, "") : "127.0.0.1"}`
                  : "Stopped. Start the server to use terminals, files, git and agents."}
            </p>
          </div>
          <div className="proto-server__endpoint-chip" title={hostLabel}>
            <span
              className="ttyd-settings__server-dot"
              data-state={dotState}
              aria-hidden="true"
            />
            <code>{hostLabel}</code>
          </div>
        </header>

        {desktop ? (
          <div className="proto-server__controls">
            <div className="proto-server__port-row">
              <label
                className="ttyd-settings__field-label"
                htmlFor="server-port"
              >
                Port
              </label>
              <Input
                id="server-port"
                inputSize="compact"
                className="proto-server__port-input"
                type="number"
                min={1}
                max={65_535}
                inputMode="numeric"
                value={portText}
                disabled={running || busy !== null}
                onChange={(event) => setPortText(event.target.value)}
                aria-invalid={portValid ? undefined : true}
              />
              <span className="proto-server__bind-note">
                Binds to <code>127.0.0.1</code> · applies on next start
              </span>
            </div>
            {portValid ? null : (
              <ErrorBanner message="Enter a port between 1 and 65535." />
            )}
            <div className="ttyd-settings__actions proto-server__actions">
              {running ? (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy !== null}
                  onClick={() => void handleStop()}
                >
                  {busy === "stopping" ? "Stopping…" : "Stop server"}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy !== null || !portValid}
                  onClick={() => void handleStart()}
                >
                  {busy === "starting" ? "Starting…" : "Start server"}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <EmptyState
            title="Managed by host process"
            detail={
              <>
                Start or stop that process with <code>ttyd</code> or{" "}
                <code>ttyx serve</code>; this dialog only edits client
                preferences.
              </>
            }
          />
        )}

        {error ? <ErrorBanner message={error} /> : null}
      </div>

      <VscodeServerBlock />
    </section>
  );
}
