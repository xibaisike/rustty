import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  DockRailActions,
  DockSidebarToggle,
} from "../../../src/index";
import { cn } from "../../../src/lib/utils";
import { docs } from "../../lib/story-docs";
import { storyNote, storySource } from "./utils";

type Story = StoryObj;

/**
 * The shell's corner chrome. The persistent `DockSidebarToggle` floats at
 * the start-top corner above the sidebar and work area, measures itself into
 * `--ttyd-cluster-width/--ttyd-cluster-height`, and the host's
 * `[data-cluster-reserve]` row pays that footprint back so nothing on the
 * corner row slides under it. `DockRailActions` is the rail-foot trio —
 * new terminal, settings, theme — with every intent controlled by the caller.
 */
export default {
  title: "Surfaces/Dock/DockSidebarToggle",
  parameters: {
    layout: "centered",
    ...docs(
      "Persistent sidebar toggle + rail-foot actions · derived from " +
        "`packages/app/src/dock/components/shell/ControlCluster.tsx` and " +
        "`sidebar.scss` @ 15aff70 (design D1 of " +
        "extract-dock-layout-into-ui-kit). The kit owns the corner chrome, " +
        "tooltip timing, glyph sizes, and the measured corner footprint; " +
        "theme, session, and settings intents stay with the caller.",
    ),
  },
} satisfies Meta;

/**
 * The persistent toggle in both states. With the sidebar open the toggle
 * reads pressed (the accent color); with it closed, the row beneath claims
 * the toggle's footprint through the reserve policy.
 */
export const ToggleStates: Story = {
  render: () => {
    return (
      <div className="relative flex h-56 w-[420px] flex-col gap-3 rounded-lg border border-dashed p-4">
        <p className="text-xs">
          The toggle floats at the corner on z-70; below, an open and a
          closed state side by side.
        </p>
        <div className="absolute left-3 top-3 flex gap-2 rounded-lg border border-dashed p-2">
          <div className="bg-card relative flex h-[140px] w-[200px] rounded-lg border">
            <DockSidebarToggle sidebarOpen onToggleSidebar={() => {}} />
            <span className="m-auto text-xs opacity-70">open · pressed</span>
          </div>
          <div className="bg-card relative h-[140px] w-[200px] rounded-lg border">
            <DockSidebarToggle sidebarOpen={false} onToggleSidebar={() => {}} />
            <span className="absolute inset-0 m-auto block h-fit w-fit text-xs opacity-70">
              closed
            </span>
          </div>
        </div>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "<DockSidebarToggle sidebarOpen onToggleSidebar={toggle} />",
      "The pressed state (`aria-pressed`) tracks the sidebar; the component publishes its measured box to `--ttyd-cluster-width/--ttyd-cluster-height` (inspect `:root` styles) for the corner-reserve policy.",
    ),
    ...storySource(
      "<DockSidebarToggle sidebarOpen onToggleSidebar={toggle} />\n\n// :root style after mount:\n// --ttyd-cluster-width: ..; --ttyd-cluster-height: ..",
    ),
  },
};

/**
 * The rail-foot actions bound as a caller would: the theme toggle drives real
 * state here; the settings dialog is a caller-rendered slot (a static stand-in
 * in this story).
 */
export const RailFootActions: Story = {
  render: () => {
    const [theme, setTheme] = useState<"light" | "dark">("dark");
    const [dialogOpen, setDialogOpen] = useState(false);
    return (
      <div className="bg-card relative flex h-[220px] w-[180px] flex-col items-center justify-end gap-1 rounded-lg border p-2">
        <DockRailActions
          onNewTerminal={() => {}}
          onOpenSettings={() => setDialogOpen(true)}
          theme={theme}
          onToggleTheme={() =>
            setTheme((t) => (t === "dark" ? "light" : "dark"))
          }
          settingsDialog={
            dialogOpen ? (
              <div
                role="dialog"
                aria-label="Settings"
                className="bg-popover text-popover-foreground absolute left-12 top-10 z-50 rounded-md border p-3 text-xs shadow-lg"
              >
                (caller dialog opens here)
                <button
                  type="button"
                  className="ml-2 underline"
                  onClick={() => setDialogOpen(false)}
                >
                  close
                </button>
              </div>
            ) : null
          }
        />
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "<DockRailActions /> in the rail foot",
      "Add · settings · theme. The settings button stays the dialog's focus target; the dialog element itself is a controlled slot.",
    ),
    ...storySource(
      "<DockRailActions\n  onNewTerminal={newTerminal}\n  onOpenSettings={openSettings}\n  settingsButtonRef={buttonRef}\n  theme={theme}\n  onToggleTheme={toggleTheme}\n  settingsDialog={dialog}\n/>",
    ),
  },
};

/**
 * The corner-reserve policy. With the sidebar closed, the row marked
 * `[data-cluster-reserve]` pads itself by the toggle's measured width
 * (`--ttyd-cluster-reserve`), so the floating toggle never sits on the row's
 * first item.
 */
export const ReservePolicy: Story = {
  render: () => {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    return (
      <div
        className="ttyd-shell relative flex h-[220px] w-[460px] rounded-lg border"
        data-cluster-reserve="strip"
      >
        <div
          className={cn(
            "bg-card h-full rounded-l-lg transition-all",
            sidebarOpen ? "w-[180px]" : "w-0",
          )}
        />
        <div className="relative flex h-full flex-1 flex-col overflow-hidden">
          <DockSidebarToggle
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((o) => !o)}
          />
          <div
            data-terminal-strip=""
            className="bg-card flex h-10 items-center gap-2 rounded-tr-lg border-b px-2 text-xs"
          >
            <span className="rounded bg-[hsl(var(--muted))] px-2 py-0.5">
              terminal-1
            </span>
          </div>
          <div className="p-3 text-xs opacity-70">
            work area — click the corner toggle
          </div>
        </div>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "[data-cluster-reserve=\"strip\"] pays the footprint",
      "Close the sidebar: the strip pays `--ttyd-cluster-reserve` as leading padding, sliding with the kit layout duration; open it and the reservation vanishes — the toggle overlays the sidebar's topbar instead.",
    ),
  },
};
