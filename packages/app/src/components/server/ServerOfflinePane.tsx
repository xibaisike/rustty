import { Button } from "@ttyx/ui-kit";
import { useEffect, useRef, useState } from "react";

import { startServer } from "../../server/actions";
import { requestSettingsOpen } from "../../settings/settingsIntents";
import "./ServerOfflinePane.scss";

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

  // The dock can squeeze a pane to a sliver; below a usable size the scene
  // drops its decorative parts instead of overflowing.
  const paneRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [short, setShort] = useState(false);
  useEffect(() => {
    const el = paneRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      setCompact(entry.contentRect.width < 300);
      setShort(entry.contentRect.height < 340);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
      ref={paneRef}
      className={`server-offline server-offline--${variant}`}
      data-compact={compact || undefined}
      data-short={short || undefined}
      data-testid="server-offline"
    >
      {variant === "welcome" ? (
        <div className="so-aura" aria-hidden="true" />
      ) : null}
      <div className="so-stage">
        <OfflineTerminalPreview starting={starting} />
        <div className="so-heading">
          <h2>Server is not running</h2>
          <p>
            Start the local ttyd server to open terminals, browse files, run
            git, and use agents. The server listens on this machine only.
          </p>
        </div>
        <div className="so-actions">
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
          <p className="so-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The product's own face: a terminal window whose attach attempt fails and
 * whose command line mirrors the start action live. Decorative — the heading
 * and buttons carry the same information for assistive tech.
 */
function OfflineTerminalPreview({ starting }: { starting: boolean }) {
  return (
    <div className="so-terminal" aria-hidden="true">
      <div className="so-titlebar">
        <span className="so-dots">
          <span className="so-dot so-dot-red" />
          <span className="so-dot so-dot-yellow" />
          <span className="so-dot so-dot-green" />
        </span>
        <span className="so-title">ttyd — local server</span>
        <span className="so-badge" data-starting={starting || undefined}>
          <span className="so-badge-dot" />
          {starting ? "starting" : "offline"}
        </span>
      </div>
      <div className="so-body">
        <p className="so-line so-line-1">
          <span className="so-prompt">❯</span>
          <span className="so-cmd">ttyd attach</span>
        </p>
        <p className="so-line so-line-2">
          <span className="so-fail">✗</span>
          <span className="so-text">connection refused</span>
          <span className="so-dim">· no local server found</span>
        </p>
        <p className="so-line so-line-3">
          <span className="so-prompt">❯</span>
          <span className="so-cmd">ttyd serve</span>
          {starting ? (
            <span className="so-ellipsis">…</span>
          ) : (
            <span className="so-cursor" />
          )}
        </p>
      </div>
    </div>
  );
}
