import type { Meta, StoryObj } from "@storybook/react";

import { Icon } from "../../../src/icon/Icon";
import { DockShell } from "../../../src/surfaces/dock/dock-shell";
import {
  DockStatusBar,
  type DockStatusBarItem,
} from "../../../src/surfaces/dock/dock-status-bar";
import { docs } from "../../lib/story-docs";
import { noop, storyNote } from "./utils";

const meta = {
  title: "Surfaces/Dock/StatusBar",
  component: DockStatusBar,
  tags: ["autodocs"],
  parameters: docs(
    "The shell's floor chrome: a fixed-height strip beneath the workspace row with the caller's items grouped at the start and end edges. An item names its subject and its state (the tone's word, or the caller's own), reports activation by key, and may anchor a menu the caller fills. Controlled: the bar holds no selection or open state, and long labels truncate instead of growing the strip.",
    `import { DockStatusBar } from "@ttyx/ui-kit";

<DockStatusBar
  leading={[{ key: "lsp", label: "rust-analyzer", tone: "success", state: "ready", menu: <LspMenu /> }]}
  trailing={[{ key: "encoding", label: "UTF-8" }]}
  onActivate={(key) => openItem(key)}
/>;`,
  ),
  argTypes: {
    leading: {
      control: false,
      description: "Items at the start edge, in order.",
    },
    trailing: {
      control: false,
      description: "Items at the end edge, in order.",
    },
    onActivate: {
      action: "activate",
      description: "An item was activated, by pointer or keyboard: its key.",
    },
  },
} satisfies Meta<typeof DockStatusBar>;

export default meta;
type Story = StoryObj<typeof meta>;

const LSP_ITEM: DockStatusBarItem = {
  key: "lsp",
  label: "rust-analyzer",
  icon: <Icon name="braces" />,
  tone: "success",
  state: "ready",
};

export const BothGroups: Story = {
  args: {
    leading: [
      LSP_ITEM,
      { key: "branch", label: "main", icon: <Icon name="git-branch" /> },
    ],
    trailing: [
      { key: "encoding", label: "UTF-8" },
      { key: "eol", label: "LF" },
    ],
    onActivate: noop,
  },
  ...storyNote(
    `<DockStatusBar leading={leading} trailing={trailing} onActivate={activate} />`,
    "The leading group sits at the start edge and the trailing group at the end edge, each in caller order. An empty group renders nothing while the strip keeps its height.",
  ),
};

export const Tones: Story = {
  args: {
    leading: [
      { key: "ready", label: "rust-analyzer", tone: "success", state: "ready" },
      {
        key: "connecting",
        label: "pyright",
        tone: "warning",
        state: "connecting",
      },
      { key: "dead", label: "gopls", tone: "danger", state: "exited (1)" },
      { key: "stopped", label: "clangd", tone: "neutral", state: "stopped" },
    ],
    onActivate: noop,
  },
  ...storyNote(
    `<DockStatusBar leading={items} onActivate={activate} />`,
    'The tone colors the item and supplies its default state word; a caller `state` replaces that word. Either way the accessible name names the subject and its state — "gopls: exited (1)".',
  ),
};

export const ItemMenu: Story = {
  args: {
    leading: [
      {
        ...LSP_ITEM,
        menu: (
          <div className="flex flex-col gap-1 p-1 text-xs">
            <button
              type="button"
              className="rounded px-2 py-1 text-left hover:bg-muted"
            >
              Restart
            </button>
            <button
              type="button"
              className="rounded px-2 py-1 text-left hover:bg-muted"
            >
              Stop
            </button>
            <div className="max-h-32 overflow-auto rounded bg-muted p-2 font-mono text-[11px]">
              loading crates…
            </div>
          </div>
        ),
      },
    ],
    onActivate: noop,
  },
  ...storyNote(
    `<DockStatusBar leading={[{ ...item, menu: <SessionMenu /> }]} />`,
    "An item with `menu` opens it anchored above the strip. Escape or an outside click closes it and hands focus back to the item; the menu's content is the caller's.",
  ),
};

export const LongLabels: Story = {
  args: {
    leading: [
      {
        key: "lsp",
        label: "rust-analyzer (workspace /mnt/nas/projects/ttyx)",
        tone: "success",
        state: "ready",
      },
    ],
    trailing: [
      {
        key: "path",
        label: "packages/app/src/dock/components/shell/DockShell.tsx",
      },
    ],
    onActivate: noop,
  },
  decorators: [
    (Story) => (
      <div style={{ width: 320 }}>
        <Story />
      </div>
    ),
  ],
  ...storyNote(
    `<DockStatusBar leading={leading} trailing={trailing} />`,
    "A 320px strip: the labels truncate and the strip keeps its fixed height — it never wraps or grows.",
  ),
};

export const InTheShell: Story = {
  args: {
    leading: [LSP_ITEM],
    trailing: [{ key: "encoding", label: "UTF-8" }],
    onActivate: noop,
  },
  render: (args) => (
    <div style={{ height: 320 }}>
      <DockShell
        items={[]}
        onToggle={noop}
        statusBar={<DockStatusBar {...args} />}
      />
    </div>
  ),
  ...storyNote(
    `<DockShell statusBar={<DockStatusBar leading={leading} />} … />`,
    "The `statusBar` slot is the shell's floor: beneath the workspace row in the wide layout, and beneath the horizontal context rail on a narrow viewport. The floating pill bar rests above it.",
  ),
};
