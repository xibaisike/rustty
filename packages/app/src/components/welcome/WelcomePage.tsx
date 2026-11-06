import { Button, Input } from "@ttyx/ui-kit";
import { useCallback, useState } from "react";
import { createSession, openTerminalSession } from "../../dock/sessionActions";
import { isServerAvailable } from "../../server/endpoint";
import { ServerOfflinePane } from "../server/ServerOfflinePane";
import "./WelcomeArt.scss";

export function WelcomePage() {
  const offline = !isServerAvailable();
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);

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

  return (
    <div className="welcome-page flex h-full w-full flex-col items-center justify-center gap-8 bg-[color:var(--color-status)] p-6 text-foreground">
      <div className="welcome-animation">
        <TerminalSvg />
      </div>
      <div className="welcome-content flex translate-y-2 flex-col items-center gap-2 opacity-0 [animation:welcomeFadeUp_0.6s_ease_forwards_0.1s] motion-reduce:[animation:none] motion-reduce:translate-y-0 motion-reduce:opacity-100">
        <h1 className="welcome-title m-0 font-mono text-[28px] font-semibold tracking-[0.08em] text-foreground">
          ttyd
        </h1>
        <p className="welcome-subtitle m-0 tracking-[0.04em] typography-meta text-muted-foreground">
          Terminal over the web
        </p>
        <div className="welcome-form mt-4 flex items-center gap-2">
          <Input
            className="welcome-input w-[200px]"
            type="text"
            placeholder="Session name (optional)"
            value={name}
            maxLength={63}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !loading && handleCreate()}
            autoFocus
          />
          <Button onClick={handleCreate} disabled={loading}>
            {loading ? "Starting…" : "New Session"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TerminalSvg() {
  return (
    <svg
      className="terminal-svg"
      viewBox="0 0 320 200"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Window frame */}
      <rect
        className="term-frame"
        x="10"
        y="10"
        width="300"
        height="180"
        rx="8"
      />

      {/* Title bar */}
      <rect
        className="term-titlebar"
        x="10"
        y="10"
        width="300"
        height="28"
        rx="8"
      />
      <rect x="10" y="30" width="300" height="8" />

      {/* Traffic lights */}
      <circle className="dot-red" cx="30" cy="24" r="5" />
      <circle className="dot-yellow" cx="46" cy="24" r="5" />
      <circle className="dot-green" cx="62" cy="24" r="5" />

      {/* Scan-line overlay */}
      <rect className="scanlines" x="10" y="38" width="300" height="152" />

      {/* Animated text lines */}
      <g className="term-text" fontFamily="monospace" fontSize="11">
        <text className="line line1" x="22" y="60">
          $ ttyd --writable bash
        </text>
        <text className="line line2" x="22" y="76">
          connected to session
        </text>
        <text className="line line3" x="22" y="92">
          <tspan className="term-prompt-user">user</tspan>
          <tspan className="term-prompt-at">@</tspan>
          <tspan className="term-prompt-host">host</tspan>
          <tspan className="term-prompt-path">:~$ </tspan>
          <tspan className="cursor-text">█</tspan>
        </text>
      </g>

      {/* Floating particles */}
      <circle className="particle p1" cx="260" cy="80" r="2" />
      <circle className="particle p2" cx="280" cy="130" r="1.5" />
      <circle className="particle p3" cx="240" cy="150" r="2" />
      <circle className="particle p4" cx="270" cy="55" r="1" />
      <circle className="particle p5" cx="295" cy="100" r="1.5" />

      {/* Glowing ring */}
      <circle className="glow-ring" cx="160" cy="110" r="70" />
    </svg>
  );
}
