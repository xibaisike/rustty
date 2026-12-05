import { Button, Input } from "@ttyx/ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { createSession, openTerminalSession } from "../../dock/sessionActions";
import { isServerAvailable } from "../../server/endpoint";
import { ServerOfflinePane } from "../server/ServerOfflinePane";
import "./WelcomeArt.scss";
import { VscAddSmall } from "react-icons/vsc";

export function WelcomePage() {
  const offline = !isServerAvailable();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);

  // The dock can squeeze the center pane to a sliver; below a usable width
  // the scene drops its decorative parts instead of overflowing.
  const pageRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setCompact(entry.contentRect.width < 280);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleCreate = useCallback(async () => {
    const n = name.trim() || `session-${Date.now().toString(36)}`;
    setLoading(true);
    try {
      // The sessions layer's creation seam, opened as a center terminal.
      if (await createSession(n)) {
        openTerminalSession(n);
        setName("");
      }
    } finally {
      setLoading(false);
    }
  }, [name]);

  // The desktop shell's offline first screen: the dock chrome stays, and this
  // center names the one action that brings the app back.
  if (offline) return <ServerOfflinePane variant="welcome" />;

  const preview = name.trim();

  return (
    <div
      className="welcome-page"
      ref={pageRef}
      data-compact={compact || undefined}
    >
      <div className="welcome-aura" aria-hidden="true" />
      <div className="welcome-stage">
        <TerminalPreview name={preview} loading={loading} />
        <div className="welcome-heading">
          <h1 className="welcome-title">ttyd</h1>
          <p className="welcome-subtitle">Terminal over the web</p>
        </div>
        <form
          className="welcome-form"
          aria-busy={loading}
          onSubmit={(e) => {
            e.preventDefault();
            if (!loading) handleCreate();
          }}
        >
          <Input
            className="welcome-input"
            type="text"
            aria-label="Session name"
            placeholder="Session name (optional)"
            value={name}
            maxLength={63}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <Button type="submit" disabled={loading}>
            <VscAddSmall />
            {loading ? "Starting…" : "New session"}
          </Button>
        </form>
        <p className="welcome-hint">
          <kbd>Enter</kbd>
          <span>starts the session — an empty name gets an auto name</span>
        </p>
      </div>
    </div>
  );
}

/**
 * The product's own face: a terminal window whose command line mirrors the
 * session-name field live, so typing shows the exact command about to run.
 * Decorative — the form carries the same information for assistive tech.
 */
function TerminalPreview({
  name,
  loading,
}: {
  name: string;
  loading: boolean;
}) {
  return (
    <div className="welcome-terminal" aria-hidden="true">
      <div className="wt-titlebar">
        <span className="wt-dots">
          <span className="wt-dot wt-dot-red" />
          <span className="wt-dot wt-dot-yellow" />
          <span className="wt-dot wt-dot-green" />
        </span>
        <span className="wt-title">ttyd — new session</span>
        <span className="wt-live">
          <span className="wt-live-dot" />
          connected
        </span>
      </div>
      <div className="wt-body">
        <p className="wt-line wt-line-1">
          <span className="wt-prompt">❯</span>
          <span className="wt-cmd">ttyd --writable</span>
        </p>
        <p className="wt-line wt-line-2">
          <span className="wt-ok">✓</span>
          <span className="wt-text">server attached</span>
          <span className="wt-dim">· ready for input</span>
        </p>
        <p className="wt-line wt-line-3">
          <span className="wt-prompt">❯</span>
          <span className="wt-cmd">ttyd new</span>
          <span className={name ? "wt-name" : "wt-name wt-name-empty"}>
            {name || "session-…"}
          </span>
          <span className="wt-cursor" />
        </p>
        {loading && (
          <p className="wt-line wt-line-4">
            <span className="wt-dim">starting</span>
            <span className="wt-name">{name || "session"}</span>
            <span className="wt-ellipsis">…</span>
          </p>
        )}
      </div>
    </div>
  );
}
