import { Button, useConfirmDialog } from "@ttyx/ui-kit";
import { useState } from "react";

import { isTauri } from "../../../../contants/tauri";
import { startServer, stopServer } from "../../../../server/actions";
import { getServerEndpoint, serverPort } from "../../../../server/endpoint";
import { serverPortStore } from "../../../../settings/serverPort";
import { VscodeServerBlock } from "./VscodeServerBlock";

/**
 * Settings → Server: the desktop shell's in-process ttyd lifecycle. The
 * desktop starts stopped, so this section is also the way back in from the
 * offline shell. Every action that succeeds reloads the window (the endpoint
 * is resolved once per document); failures stay here as an inline error.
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
    <section className="ttyd-settings__section" data-testid="settings-server">
      {dialog}
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">Server</h3>
          <p className="ttyd-settings__hint" data-testid="server-status">
            {!desktop
              ? "This UI is served by a ttyd server; manage it where that process was launched."
              : running
                ? `Running on ${endpoint.mode === "remote" ? endpoint.origin.replace(/^https?:\/\//, "") : "127.0.0.1"}`
                : "Stopped. Start the server to use terminals, files, git and agents."}
          </p>
        </div>
        <span
          className="ttyd-settings__server-dot"
          data-state={dotState}
          aria-hidden="true"
        />
      </header>

      {desktop ? (
        <>
          <div className="ttyd-settings__field">
            <label className="ttyd-settings__field-label" htmlFor="server-port">
              Port
            </label>
            <input
              id="server-port"
              className="ttyd-settings__input"
              type="number"
              min={1}
              max={65_535}
              inputMode="numeric"
              value={portText}
              disabled={running || busy !== null}
              onChange={(event) => setPortText(event.target.value)}
              aria-invalid={portValid ? undefined : true}
            />
          </div>
          {portValid ? null : (
            <p className="ttyd-settings__error" role="alert">
              Enter a port between 1 and 65535.
            </p>
          )}
          <p className="ttyd-settings__hint">
            The desktop server listens on 127.0.0.1 only. A port change applies
            the next time the server starts.
          </p>
          <div className="ttyd-settings__actions">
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
        </>
      ) : (
        <p className="ttyd-settings__hint">
          Start or stop that process with <code>ttyd</code> or{" "}
          <code>ttyx serve</code>; this dialog only edits client preferences.
        </p>
      )}

      {error ? (
        <p className="ttyd-settings__error" role="alert">
          {error}
        </p>
      ) : null}

      <VscodeServerBlock />
    </section>
  );
}
