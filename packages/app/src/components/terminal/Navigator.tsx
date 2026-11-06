import type { JSX } from "react";
import type { NavigatorEntry, NavigatorState } from "./xterm/addons/osc777";
import { SessionStartIcon, UserPromptIcon } from "../icons";

interface Props {
  state: NavigatorState;
  onSelect: (id: number) => void;
}

const EVENT_META: Record<
  NavigatorEntry["event"],
  { label: string; className: string; icon: JSX.Element }
> = {
  SessionStart: {
    label: "Session",
    className: "navigator__node--session",
    icon: <SessionStartIcon />,
  },
  UserPromptSubmit: {
    label: "Prompt",
    className: "navigator__node--prompt",
    icon: <UserPromptIcon />,
  },
};

export function Navigator({ state, onSelect }: Props) {
  const { entries, activeId } = state;

  if (entries.length === 0) return null;

  return (
    <aside className="navigator" aria-label="Session navigator">
      <ol className="navigator__list">
        {entries.map((entry) => {
          const stale = entry.line < 0;
          const active = entry.id === activeId;
          const meta = EVENT_META[entry.event];
          return (
            <li key={entry.id} className="navigator__item">
              <button
                type="button"
                className={`navigator__node ${meta.className}${active ? " navigator__node--active" : ""}${stale ? " navigator__node--stale" : ""}`}
                disabled={stale}
                aria-label={`${meta.label} ${entry.index}`}
                title={
                  stale
                    ? "Scrollback no longer contains this position"
                    : `${meta.label} #${entry.index}`
                }
                onClick={() => onSelect(entry.id)}
              >
                {meta.icon}
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
