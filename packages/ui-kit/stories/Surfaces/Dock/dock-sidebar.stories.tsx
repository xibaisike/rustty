import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  DockSidebar,
  DockSidebarToggle,
  useDockSidebarPeek,
} from "../../../src/index";
import { docs } from "../../lib/story-docs";
import { storyNote, storySource } from "./utils";

type Story = StoryObj;

/**
 * The shell's left column — the session sidebar. Open at a persisted width,
 * drag-resizable from the 3px edge, or collapsed to zero while its content
 * stays mounted (inert + `content-visibility`). While collapsed, resting the
 * mouse on the corner cluster floats it back over the work area through the
 * `useDockSidebarPeek` result.
 */
export default {
  title: "Surfaces/Dock/DockSidebar",
  parameters: {
    layout: "centered",
    ...docs(
      "Session sidebar · derived from " +
        "`packages/app/src/dock/components/shell/SessionSidebar.tsx` and " +
        "`sidebar.scss` @ 15aff70 (design D1 of " +
        "extract-dock-layout-into-ui-kit). The kit owns the chrome — open/" +
        "collapse animation, resize live-write, content-skip, inert rule, and " +
        "the peek rendering; open/width/peek facts arrive as props.",
    ),
  },
} satisfies Meta;

const Sessions = () => (
  <div className="p-3 text-xs" data-testid="sessions">
    {Array.from({ length: 12 }, (_, index) => (
      <div
        key={index}
        className="mb-1 rounded-md border border-border px-2 py-1 text-foreground/80"
      >
        session-{index + 1}
      </div>
    ))}
  </div>
);

/** Open at a persisted width; drag the 3px edge to resize. */
export const Open: Story = {
  render: () => {
    const [width, setWidth] = useState(280);
    return (
      <div className="flex h-80 w-[360px] rounded-lg border border-border">
        <DockSidebar open width={width} onWidthChange={setWidth}>
          <Sessions />
        </DockSidebar>
        <div className="m-auto text-xs opacity-60">work area</div>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "<DockSidebar open width={280} onWidthChange={commit}>…</DockSidebar>",
      "The column animates open/close with the kit layout duration; the content stays mounted through a collapse cycle.",
    ),
    ...storySource(
      "<DockSidebar open width={width} onWidthChange={setWidth}>…</DockSidebar>",
    ),
  },
};

/** Collapsed: the column is zero-width and its content is inert. */
export const Collapsed: Story = {
  render: () => (
    <div className="flex h-80 w-[360px] rounded-lg border border-border">
      <DockSidebar open={false} width={280} onWidthChange={() => {}}>
        <Sessions />
      </DockSidebar>
      <div className="m-auto text-xs opacity-60">work area</div>
    </div>
  ),
  parameters: {
    ...storyNote(
      "<DockSidebar open={false} width={280}>…</DockSidebar>",
      "Closed: the panel keeps its DOM (inert, paint-skipped) so reopening never rebuilds it.",
    ),
  },
};

/** Hover the corner toggle to float the sidebar over the work area. */
export const Peeking: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    const peek = useDockSidebarPeek({
      enabled: !open,
      layoutAnimationMs: 120,
    });
    return (
      <div className="h-80 w-[360px]">
        <div className="ttyd-shell relative flex rounded-lg border border-border">
          <DockSidebarToggle
            sidebarOpen={open}
            onToggleSidebar={() => setOpen((value) => !value)}
            peekTriggerHandlers={peek.triggerHandlers}
          />
          <DockSidebar
            open={open}
            width={280}
            onWidthChange={() => {}}
            peek={peek}
          >
            <Sessions />
          </DockSidebar>
          <div className="m-auto text-xs opacity-60">
            rest on the corner toggle
          </div>
        </div>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "hover the toggle → useDockSidebarPeek floats the sidebar",
      "The peek state machine (show, leave-grace, hold-open, Escape/outside dismissal) lives in the kit; the caller wires the toggle and the sidebar to the returned handlers.",
    ),
    ...storySource(
      "const peek = useDockSidebarPeek({ enabled: !open, layoutAnimationMs: 120 });\n\n<DockSidebarToggle … peekTriggerHandlers={peek.triggerHandlers} />\n<DockSidebar … peek={peek} />",
    ),
  },
};
