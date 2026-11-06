import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";

import { Button } from "../../src/components/button";
import { Icon } from "../../src/icon/Icon";
import { EmptyState } from "../../src/surfaces/empty-state";
import { HoverActionRow } from "../../src/surfaces/hover-action-row";
import {
  SectionedPanel,
  SectionedPanelSection,
} from "../../src/surfaces/sectioned-panel";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/SectionedPanel",
  component: SectionedPanel,
  tags: ["autodocs"],
  parameters: docs(
    'The VSCode sidebar grammar: a 36px header row — title on the start edge, the caller\'s view-container actions and the panel\'s own "…" button on the end edge — over several collapsible views sharing one height-bounded panel. The "…" menu appears by default while the panel holds more than one section (the sidebar toolbar rule), listing every view as a checkbox so the user can show or hide it; hiding keeps the menu reachable so views can come back. A collapsed section is its header only; expanded sections split the leftover height by weight and each body scrolls inside its share. The sash between two sections rebalances their shares — drag it, use Arrow keys, or double-click / press Enter to reset — and its line is the border colour at rest, the info blue on hover, focus, or drag. Give each section a short name, a badge when a count matters, and at most three view actions (https://code.visualstudio.com/api/ux-guidelines/views, https://code.visualstudio.com/api/ux-guidelines/sidebars).',
    `import { SectionedPanel, SectionedPanelSection } from "@ttyx/ui-kit";

<SectionedPanel
  title="Explorer"
  actions={explorerActions}
  onHiddenSectionsChange={saveHiddenViews}
  onWeightsChange={saveLayout}
>
  <SectionedPanelSection id="editors" title="Open Editors" badge={2} actions={closeAll}>
    {editors}
  </SectionedPanelSection>
  <SectionedPanelSection id="workspace" title="Workspace" weight={3}>
    {tree}
  </SectionedPanelSection>
  <SectionedPanelSection id="outline" title="Outline" defaultOpen={false} actions={outlineActions}>
    {outline}
  </SectionedPanelSection>
</SectionedPanel>;`,
    { subcomponents: { SectionedPanelSection } },
  ),
  argTypes: {
    title: {
      control: "text",
      description: "Panel title, at the start of the 36px header row.",
    },
    actions: {
      control: false,
      description:
        'View-container actions at the header row\'s end, before the "…" menu. Keep to a few.',
    },
    showSectionMenu: {
      control: "boolean",
      description:
        'Render the "…" menu that shows and hides views (only appears with more than one section).',
      table: { defaultValue: { summary: "true" } },
    },
    hiddenSections: {
      control: "object",
      description:
        "Controlled hidden views by section id; pair with onHiddenSectionsChange.",
    },
    defaultHiddenSections: {
      control: "object",
      description: "Views hidden before any menu interaction.",
    },
    onHiddenSectionsChange: {
      control: false,
      description:
        "Full hidden list, in child order, after a menu toggle — persist it to restore the arrangement.",
    },
    weights: {
      control: "object",
      description:
        "Controlled share weights by section id; pair with onWeightsChange.",
    },
    onWeightsChange: {
      control: false,
      description:
        "Full resolved record after a sash rebalance or reset — persist it to restore a user's layout.",
    },
    bodyClassName: {
      control: false,
      description: "Extra classes for the scrolling stack.",
    },
    children: {
      control: false,
      description:
        "SectionedPanelSection elements — direct children only (a mapped array works; a fragment does not).",
    },
  },
} satisfies Meta<typeof SectionedPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The panel frame: the kit's surfaces assume a height-bounded parent. */
function Frame({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className ?? "h-96 w-72"}>
      <div className="oc-surface-elevated flex h-full min-h-0 flex-col overflow-hidden rounded-lg border">
        {children}
      </div>
    </div>
  );
}

function SessionRows({ prefix, count }: { prefix: string; count: number }) {
  return (
    <div className="flex flex-col px-2 py-1">
      {Array.from({ length: count }, (_, i) => (
        <HoverActionRow
          key={i}
          meta={`${i + 1}m`}
          actions={
            <Button
              size="xs"
              variant="ghost"
              aria-label={`Close ${prefix} ${i + 1}`}
            >
              <Icon name="close" className="size-3" />
            </Button>
          }
          actionCount={1}
        >
          {prefix}-{String(i + 1).padStart(2, "0")}
        </HoverActionRow>
      ))}
    </div>
  );
}

/** A custom view-action glyph: an SVG is accepted wherever a product icon is. */
function SparkleIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-3.5"
      fill="currentColor"
    >
      <path d="M8 1.25l1.72 4.13 4.13 1.72-4.13 1.72L8 12.95 6.28 8.82 2.15 7.1l4.13-1.72z" />
    </svg>
  );
}

const explorerActions = (
  <>
    <Button size="xs" variant="ghost" aria-label="New file">
      <Icon name="file-add" className="size-3.5" />
    </Button>
    <Button size="xs" variant="ghost" aria-label="New folder">
      <Icon name="folder-add" className="size-3.5" />
    </Button>
    <Button size="xs" variant="ghost" aria-label="Refresh Explorer">
      <Icon name="restart" className="size-3.5" />
    </Button>
  </>
);

/**
 * The full anatomy: the panel header row (title, view-container actions, and
 * the "…" show/hide menu the sidebar rule adds for multiple views), a badge
 * on a section's count, hover-revealed view actions (product icons and one
 * custom SVG), a section tuned taller by weight, and one starting collapsed.
 */
export const Explorer: Story = {
  render: () => (
    <Frame>
      <SectionedPanel title="Explorer" actions={explorerActions}>
        <SectionedPanelSection
          id="editors"
          title="Open Editors"
          badge={3}
          actions={
            <Button size="xs" variant="ghost" aria-label="Close all editors">
              <Icon name="close" className="size-3.5" />
            </Button>
          }
        >
          <SessionRows prefix="scratch" count={3} />
        </SectionedPanelSection>
        <SectionedPanelSection
          id="workspace"
          title="Workspace"
          weight={3}
          actions={
            <>
              <Button size="xs" variant="ghost" aria-label="New file">
                <Icon name="file-add" className="size-3.5" />
              </Button>
              <Button size="xs" variant="ghost" aria-label="Refresh">
                <Icon name="restart" className="size-3.5" />
              </Button>
            </>
          }
        >
          <SessionRows prefix="src" count={24} />
        </SectionedPanelSection>
        <SectionedPanelSection
          id="outline"
          title="Outline"
          actions={
            <Button
              size="xs"
              variant="ghost"
              aria-label="Highlight outline symbols"
            >
              <SparkleIcon />
            </Button>
          }
        >
          <SessionRows prefix="symbol" count={8} />
        </SectionedPanelSection>
        <SectionedPanelSection
          id="timeline"
          title="Timeline"
          defaultOpen={false}
        >
          <SessionRows prefix="commit" count={5} />
        </SectionedPanelSection>
      </SectionedPanel>
    </Frame>
  ),
  ...source(`<SectionedPanel title="Explorer" actions={explorerActions}>
  <SectionedPanelSection id="editors" title="Open Editors" badge={3} actions={closeAll}>
    {editors}
  </SectionedPanelSection>
  <SectionedPanelSection id="workspace" title="Workspace" weight={3} actions={fileActions}>
    {tree}
  </SectionedPanelSection>
  <SectionedPanelSection id="outline" title="Outline" actions={customSvgAction}>
    {symbols}
  </SectionedPanelSection>
  <SectionedPanelSection id="timeline" title="Timeline" defaultOpen={false}>
    {history}
  </SectionedPanelSection>
</SectionedPanel>`),
};

/**
 * A panel with a single view: the sidebar toolbar rule omits the "…" menu (it
 * exists to show and hide views, and there is nothing to hide), so the header
 * row carries only the title and the caller's actions.
 */
export const SingleSection: Story = {
  render: () => (
    <Frame className="h-80 w-72">
      <SectionedPanel title="Outline" actions={explorerActions}>
        <SectionedPanelSection id="outline" title="Outline" badge={8}>
          <SessionRows prefix="symbol" count={12} />
        </SectionedPanelSection>
      </SectionedPanel>
    </Frame>
  ),
  ...source(`<SectionedPanel title="Outline" actions={explorerActions}>
  <SectionedPanelSection id="outline" title="Outline" badge={8}>{symbols}</SectionedPanelSection>
</SectionedPanel>`),
};

/**
 * The show/hide seam: the "…" menu toggles views; `onHiddenSectionsChange`
 * reports the full hidden list, and feeding it back through `hiddenSections`
 * makes the arrangement controlled. Open "…" and uncheck a view.
 */
export const HiddenViews: Story = {
  render: function HiddenViewsStory() {
    const [hidden, setHidden] = React.useState<readonly string[]>([]);
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Button size="xs" variant="outline" onClick={() => setHidden([])}>
            Show all views
          </Button>
          <code className="typography-micro text-muted-foreground">
            {hidden.length ? JSON.stringify(hidden) : "none hidden"}
          </code>
        </div>
        <Frame className="h-80 w-72">
          <SectionedPanel
            title="Explorer"
            actions={explorerActions}
            hiddenSections={hidden}
            onHiddenSectionsChange={setHidden}
          >
            <SectionedPanelSection id="editors" title="Open Editors" badge={3}>
              <SessionRows prefix="scratch" count={3} />
            </SectionedPanelSection>
            <SectionedPanelSection id="workspace" title="Workspace" weight={2}>
              <SessionRows prefix="src" count={18} />
            </SectionedPanelSection>
            <SectionedPanelSection id="outline" title="Outline">
              <SessionRows prefix="symbol" count={6} />
            </SectionedPanelSection>
          </SectionedPanel>
        </Frame>
      </div>
    );
  },
  ...source(`const [hidden, setHidden] = React.useState<readonly string[]>([]);

<SectionedPanel
  title="Explorer"
  actions={explorerActions}
  hiddenSections={hidden}
  onHiddenSectionsChange={setHidden}
>
  <SectionedPanelSection id="editors" title="Open Editors" badge={3}>{editors}</SectionedPanelSection>
  <SectionedPanelSection id="workspace" title="Workspace" weight={2}>{tree}</SectionedPanelSection>
  <SectionedPanelSection id="outline" title="Outline">{symbols}</SectionedPanelSection>
</SectionedPanel>`),
};

/**
 * A short panel: every expanded section keeps its share and scrolls inside
 * it, so one tall section never pushes another's header away. The stack
 * itself scrolls once the sections' minimum heights stop fitting.
 */
export const TightSpace: Story = {
  render: () => (
    <Frame className="h-52 w-72">
      <SectionedPanel title="Sidebar">
        <SectionedPanelSection id="a" title="Sessions" badge={9}>
          <SessionRows prefix="session" count={9} />
        </SectionedPanelSection>
        <SectionedPanelSection id="b" title="Files">
          <SessionRows prefix="src" count={30} />
        </SectionedPanelSection>
        <SectionedPanelSection id="c" title="Agents">
          <SessionRows prefix="agent" count={12} />
        </SectionedPanelSection>
      </SectionedPanel>
    </Frame>
  ),
  ...source(`<SectionedPanel title="Sidebar">
  <SectionedPanelSection id="a" title="Sessions" badge={9}>{sessions}</SectionedPanelSection>
  <SectionedPanelSection id="b" title="Files">{files}</SectionedPanelSection>
  <SectionedPanelSection id="c" title="Agents">{agents}</SectionedPanelSection>
</SectionedPanel>`),
};

/**
 * An empty section is a welcome view: links over buttons, and only primary
 * actions as buttons — rendered with the kit's EmptyState.
 */
export const EmptySection: Story = {
  render: () => (
    <Frame>
      <SectionedPanel title="Explorer">
        <SectionedPanelSection id="editors" title="Open Editors">
          <EmptyState
            icon="file-list-3"
            title="No open editors"
            description="Files you open show up here for quick switching."
          />
        </SectionedPanelSection>
        <SectionedPanelSection id="workspace" title="Workspace" weight={3}>
          <SessionRows prefix="src" count={18} />
        </SectionedPanelSection>
        <SectionedPanelSection id="outline" title="Outline" defaultOpen={false}>
          <SessionRows prefix="symbol" count={4} />
        </SectionedPanelSection>
      </SectionedPanel>
    </Frame>
  ),
  ...source(`<SectionedPanel title="Explorer">
  <SectionedPanelSection id="editors" title="Open Editors">
    <EmptyState
      icon="file-list-3"
      title="No open editors"
      description="Files you open show up here for quick switching."
    />
  </SectionedPanelSection>
  <SectionedPanelSection id="workspace" title="Workspace" weight={3}>{tree}</SectionedPanelSection>
  <SectionedPanelSection id="outline" title="Outline" defaultOpen={false}>{symbols}</SectionedPanelSection>
</SectionedPanel>`),
};

/**
 * The persistence seam: `onWeightsChange` reports the full record after
 * every sash move, and feeding it back through `weights` makes the panel
 * controlled. Drag the sashes, then restore the default layout.
 */
export const ControlledWeights: Story = {
  render: function ControlledWeightsStory() {
    const [weights, setWeights] = React.useState<Record<string, number>>({});
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 w-87">
          <Button size="xs" variant="outline" onClick={() => setWeights({})}>
            Reset layout
          </Button>
          <code className="typography-micro text-muted-foreground">
            {Object.keys(weights).length ? JSON.stringify(weights) : "default"}
          </code>
        </div>
        <Frame className="h-80 w-72">
          <SectionedPanel
            title="Sessions"
            weights={Object.keys(weights).length ? weights : undefined}
            onWeightsChange={setWeights}
          >
            <SectionedPanelSection id="one" title="Sessions" badge={4}>
              <SessionRows prefix="session" count={4} />
            </SectionedPanelSection>
            <SectionedPanelSection id="two" title="Files" weight={2}>
              <SessionRows prefix="src" count={20} />
            </SectionedPanelSection>
            <SectionedPanelSection id="three" title="Agents">
              <SessionRows prefix="agent" count={6} />
            </SectionedPanelSection>
          </SectionedPanel>
        </Frame>
      </div>
    );
  },
  ...source(`const [weights, setWeights] = React.useState<Record<string, number>>({});

<SectionedPanel
  title="Sessions"
  weights={Object.keys(weights).length ? weights : undefined}
  onWeightsChange={setWeights}
>
  <SectionedPanelSection id="one" title="Sessions" badge={4}>{sessions}</SectionedPanelSection>
  <SectionedPanelSection id="two" title="Files" weight={2}>{files}</SectionedPanelSection>
  <SectionedPanelSection id="three" title="Agents">{agents}</SectionedPanelSection>
</SectionedPanel>`),
};
