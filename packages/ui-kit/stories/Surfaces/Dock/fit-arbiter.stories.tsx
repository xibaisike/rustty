import type { Meta, StoryObj } from "@storybook/react";
import { useCallback, useRef, useState } from "react";

import { DockZoneFitArbiter } from "../../../src/surfaces/dock/dock-zone-fit-arbiter";
import type { DockZoneFitSnapshot } from "../../../src/surfaces/dock/types";
import { docs } from "../../lib/story-docs";
import { noop, storyNote } from "./utils";

const meta = {
  title: "Surfaces/Dock/FitArbiter",
  component: DockZoneFitArbiter,
  tags: ["autodocs"],
  parameters: docs(
    "Keeps the work area usable when a side zone opens in a narrow window: the caller's navigation column folds first, then the zone on the other side closes. Both come back when the room returns. Renders nothing — every fact arrives as a prop or through `measure`, read fresh at decision time, and every effect leaves through a callback — so a decision re-renders nothing either.",
    `import { DockZoneFitArbiter } from "@ttyx/ui-kit";

<DockZoneFitArbiter
  leftOpen={leftShown}
  rightOpen={rightShown}
  sessionsOpen={sessionsOpen}
  sessionsWidth={sessionsWidth}
  measure={measureWorkspaceRow}
  observeRow={observeWorkspaceRow}
  onFoldSessions={foldSessions}
  onUnfoldSessions={unfoldSessions}
  onCloseZone={closeZone}
  onToggleZone={toggleZone}
/>;`,
  ),
  argTypes: {
    leftOpen: {
      control: false,
      description:
        "The left side zone is open. (The story's workbench owns the toggle.)",
    },
    rightOpen: {
      control: false,
      description:
        "The right side zone is open. (The story's workbench owns the toggle.)",
    },
    sessionsOpen: {
      control: false,
      description:
        "The navigation column is open. (The story's workbench owns the toggle.)",
    },
    sessionsWidth: {
      control: false,
      description:
        "The navigation column's open width: what a fold gives back.",
    },
    measure: {
      control: false,
      description:
        "Fresh widths and the row width, each time a decision needs them; null when the row cannot be measured (no decision).",
    },
    observeRow: {
      control: false,
      description:
        "Watch the workspace row for width changes while mounted; returns the unsubscribe.",
    },
    onFoldSessions: {
      action: "folded-sessions",
      description:
        "Collapse the navigation column (its width survives for the restore).",
    },
    onUnfoldSessions: {
      action: "unfolded-sessions",
      description: "Reopen the navigation column at its remembered width.",
    },
    onCloseZone: {
      action: "closed-zone",
      description: "Close a side zone (the displaced one, making room).",
    },
    onToggleZone: {
      action: "toggled-zone",
      description: "Toggle a side zone back in (the restore).",
    },
  },
  args: {
    leftOpen: false,
    rightOpen: false,
    sessionsOpen: true,
    sessionsWidth: 260,
    measure: () => null,
    observeRow: () => noop,
    onFoldSessions: noop,
    onUnfoldSessions: noop,
    onCloseZone: noop,
    onToggleZone: noop,
  },
} satisfies Meta<typeof DockZoneFitArbiter>;

export default meta;
type Story = StoryObj<typeof meta>;

function FitArbiterWorkbench() {
  const SESSIONS_WIDTH = 260;
  const ZONE_WIDTH = 320;

  const [windowWidth, setWindowWidth] = useState(1160);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [effects, setEffects] = useState<string[]>([]);
  const rowRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ leftOpen, rightOpen, sessionsOpen });
  stateRef.current = { leftOpen, rightOpen, sessionsOpen };

  const record = (effect: string) =>
    setEffects((prev) => [effect, ...prev].slice(0, 5));

  const measure = useCallback((): DockZoneFitSnapshot | null => {
    const row = rowRef.current;
    if (!row || row.clientWidth === 0) return null;
    const { leftOpen: lo, rightOpen: ro } = stateRef.current;
    return {
      rowWidth: row.clientWidth,
      leftWidth: lo ? ZONE_WIDTH : 0,
      rightWidth: ro ? ZONE_WIDTH : 0,
      leftRememberedWidth: ZONE_WIDTH,
      rightRememberedWidth: ZONE_WIDTH,
      leftOpen: lo,
      rightOpen: ro,
    };
  }, []);

  const observeRow = useCallback((onResize: () => void) => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return noop;
    const observer = new ResizeObserver(onResize);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="typography-micro flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground">
        <label className="flex items-center gap-2">
          Window
          <input
            type="range"
            min={620}
            max={1400}
            value={windowWidth}
            onChange={(event) => setWindowWidth(Number(event.target.value))}
            aria-label="Window width"
          />
          {windowWidth}px
        </label>
        <label className="text-foreground flex items-center gap-1">
          <input
            type="checkbox"
            checked={sessionsOpen}
            onChange={(event) => setSessionsOpen(event.target.checked)}
          />
          Sessions
        </label>
        <label className="text-foreground flex items-center gap-1">
          <input
            type="checkbox"
            checked={leftOpen}
            onChange={(event) => setLeftOpen(event.target.checked)}
          />
          Left zone
        </label>
        <label className="text-foreground flex items-center gap-1">
          <input
            type="checkbox"
            checked={rightOpen}
            onChange={(event) => setRightOpen(event.target.checked)}
          />
          Right zone
        </label>
      </div>

      <div
        className="flex overflow-hidden rounded-[10px] border border-[hsl(var(--border))] bg-[hsl(var(--background))]"
        style={{ width: windowWidth, height: 300 }}
      >
        {sessionsOpen ? (
          <div
            className="typography-micro flex flex-none items-center justify-center bg-[hsl(var(--muted)/0.6)] text-muted-foreground"
            style={{ width: SESSIONS_WIDTH }}
          >
            Sessions {SESSIONS_WIDTH}
          </div>
        ) : null}
        <div ref={rowRef} data-workspace-row="" className="flex min-w-0 flex-1">
          {leftOpen ? (
            <div
              className="typography-micro flex flex-none items-center justify-center bg-[hsl(var(--primary)/0.25)]"
              style={{ width: ZONE_WIDTH }}
            >
              Left zone
            </div>
          ) : null}
          <div className="typography-micro flex min-w-0 flex-1 items-center justify-center text-muted-foreground">
            Work area
          </div>
          {rightOpen ? (
            <div
              className="typography-micro flex flex-none items-center justify-center bg-[hsl(var(--primary)/0.25)]"
              style={{ width: ZONE_WIDTH }}
            >
              Right zone
            </div>
          ) : null}
        </div>
      </div>

      <DockZoneFitArbiter
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        sessionsOpen={sessionsOpen}
        sessionsWidth={SESSIONS_WIDTH}
        measure={measure}
        observeRow={observeRow}
        onFoldSessions={() => {
          setSessionsOpen(false);
          record("Folded the sessions column");
        }}
        onUnfoldSessions={() => {
          setSessionsOpen(true);
          record("Restored the sessions column");
        }}
        onCloseZone={(side) => {
          if (side === "left") setLeftOpen(false);
          else setRightOpen(false);
          record(`Displaced the ${side} zone`);
        }}
        onToggleZone={(side) => {
          if (side === "left") setLeftOpen(true);
          else setRightOpen(true);
          record(`Restored the ${side} zone`);
        }}
      />

      <div className="typography-micro min-h-[1.2em] text-muted-foreground">
        {effects.length > 0
          ? `Arbiter: ${effects.join(" → ")}`
          : "Open zones, then narrow the window: the sessions column folds first, then the other zone gives way. Widen back to watch them return."}
      </div>
    </div>
  );
}

export const KeepsRoom: Story = {
  render: () => <FitArbiterWorkbench />,
  ...storyNote(
    `<DockZoneFitArbiter
  leftOpen={leftShown}
  rightOpen={rightShown}
  sessionsOpen={sessionsOpen}
  sessionsWidth={sessionsWidth}
  measure={measureWorkspaceRow}
  observeRow={observeWorkspaceRow}
  onFoldSessions={foldSessions}
  onUnfoldSessions={unfoldSessions}
  onCloseZone={closeZone}
  onToggleZone={toggleZone}
/>`,
    "The work area never drops below 400px: the navigation column folds first (navigation, one click back), then the zone on the other side closes. Both come back when the room returns. Try the slider.",
  ),
};
