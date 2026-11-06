import { useState, useEffect, useRef } from "react";
import type { StatusBarState } from "./xterm/addons/statusBar";

interface Props {
  state: StatusBarState;
}

function useDuration(startedAt: number | undefined): string {
  const [, setTick] = useState(0);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!startedAt) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      setTick((n) => n + 1);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current);
    };
  }, [startedAt]);

  if (!startedAt) return "";
  const s = Math.floor((Date.now() - startedAt) / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h${String(m % 60).padStart(2, "0")}m`;
  if (m > 0) return `${m}m${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

export function StatusBar({ state }: Props) {
  const duration = useDuration(state.runningJob?.startedAt);

  return (
    <div className="status-bar">
      <span className="status-bar__cwd" title={state.cwd}>
        {state.cwd ?? ""}
      </span>
      {state.gitBranch && (
        <span className="status-bar__branch" title={state.gitCommit ?? state.gitBranch}>
          {state.gitBranch}
          {state.gitCommit ? ` @ ${state.gitCommit.slice(0, 7)}` : ""}
        </span>
      )}
      {state.runningJob && (
        <span className="status-bar__job">
          <span className="status-bar__job-dot" />
          <span className="status-bar__job-name">
            {state.runningJob.name || "running"}
          </span>
          {duration && (
            <span className="status-bar__job-duration">{duration}</span>
          )}
        </span>
      )}
    </div>
  );
}
