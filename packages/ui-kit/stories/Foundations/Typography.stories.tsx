import type { Meta, StoryObj } from "@storybook/react";

import { docs, source } from "../lib/story-docs";

const ROLES = [
  ["typography-h1", "Heading 1 · 20px", "Workspace overview"],
  ["typography-h2", "Heading 2 · 17px", "Active sessions"],
  ["typography-h3", "Heading 3 · 15px", "Session details"],
  ["typography-ui-header", "UI header", "Sessions"],
  ["typography-ui-label", "UI label", "Rename session"],
  ["typography-meta", "Meta", "3 minutes ago"],
  ["typography-micro", "Micro", "⌘ + R"],
  ["typography-code", "Code", "ttyx::session-42"],
  [
    "typography-markdown",
    "Markdown",
    "A sentence of body text, wrapped when it has to be.",
  ],
] as const;

const SETTINGS = [
  ["typography-settings-page-title", "L1 page title", "Settings"],
  ["typography-settings-section-title", "L2 section", "Appearance"],
  ["typography-settings-group-title", "L3 group", "Theme"],
  ["typography-settings-field-label", "L4 field label", "Accent"],
] as const;

/**
 * Chrome text is addressed by role, never by a raw pixel size. Each role
 * pairs its token-driven size with a line-height rounded to whole device
 * pixels, so rails of text sit on the grid in either theme.
 */
function Typography() {
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4 p-4">
      <p className="typography-meta text-muted-foreground">
        Epilogue for interface text and JetBrains Mono for code ship as bundled
        local normal variable fonts, with system fallbacks for missing glyphs.
      </p>
      {ROLES.map(([className, role, sample]) => (
        <div
          key={className}
          className="flex flex-col gap-1 border-b border-border/40 pb-3"
        >
          <code className="typography-micro text-muted-foreground">
            .{className} <span className="text-foreground">({role})</span>
          </code>
          <p className={className}>{sample}</p>
        </div>
      ))}

      <div className="flex flex-col gap-2">
        <h3 className="typography-ui-header font-medium">
          Re-tuning propagates
        </h3>
        <p className="typography-meta text-muted-foreground">
          The two labels below share{" "}
          <code className="typography-code">.typography-ui-label</code>.
          Changing that role&apos;s size token moves both — there is nothing per
          component to edit.
        </p>
        <div className="flex gap-3">
          <span className="rounded-md border px-2 py-1 typography-ui-label">
            Filter
          </span>
          <span className="rounded-md border px-2 py-1 typography-ui-label">
            Sort by activity
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="typography-ui-header font-medium">Settings ladder</h3>
        <div className="flex flex-col gap-1">
          {SETTINGS.map(([className, role, sample]) => (
            <div key={className} className="flex items-baseline gap-3">
              <span className={className}>{sample}</span>
              <code className="typography-micro text-muted-foreground">
                {role}
              </code>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const meta: Meta = {
  title: "Foundations/Typography",
  component: Typography,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      `Chrome text uses a role class, never a raw \`text-sm\` / \`leading-5\`. The role chooses size and line-height together, so two labels at the same role always align.

Epilogue for interface text and JetBrains Mono for code are shipped as bundled local normal variable fonts. System font fallbacks supply missing glyphs.

| Role | Use for |
| --- | --- |
| \`typography-h1\` | Primary headings, 20px. |
| \`typography-h2\` | Section headings, 17px. |
| \`typography-h3\` | Subsection headings, 15px. |
| \`typography-ui-header\` | Panel and page headers. |
| \`typography-ui-label\` | Rows, buttons, field labels. |
| \`typography-meta\` | Secondary detail: timestamps, counts, hints. |
| \`typography-micro\` | Shortcuts, badges, overline captions. |
| \`typography-code\` | Paths, identifiers, inline code. |
| \`typography-markdown\` | Long-form body copy. |

The \`typography-settings-*\` ladder is for the settings surface only: L1 page title, L2 section, L3 group, L4 field label. Do not use the settings ladder outside settings, and do not invent intermediate sizes — add a token instead.`,
      `<h1 className="typography-settings-page-title text-foreground">Settings</h1>
<h2 className="typography-settings-section-title">Appearance</h2>
<p className="typography-meta text-muted-foreground">3 minutes ago</p>
<code className="typography-code">src/main.rs</code>;`,
    ),
    layout: "fullscreen",
  },
};

export default meta;
type Story = StoryObj;

export const Roles: Story = {
  render: () => <Typography />,
  ...source(`<h1 className="typography-h1">Workspace overview</h1>
<h2 className="typography-h2">Active sessions</h2>
<h3 className="typography-h3">Session details</h3>
<h2 className="typography-ui-header">Sessions</h2>
<p className="typography-ui-label">Rename session</p>
<p className="typography-meta text-muted-foreground">3 minutes ago</p>
<code className="typography-code">ttyx::session-42</code>`),
};

/** Markdown copy is the only long-form role; UI text stays on the roles above. */
export const LongForm: Story = {
  render: () => (
    <article className="flex max-w-prose flex-col gap-3 p-4">
      <h2 className="typography-ui-header">Why a role, not a size</h2>
      <p className="typography-markdown text-muted-foreground">
        A role carries its line-height with it. Resizing a role moves every rail
        of text that uses it, and a component never has to know a pixel value.
        When a line wraps, the whole block keeps the same rhythm.
      </p>
      <p className="typography-markdown text-muted-foreground">
        Inline <code className="typography-code">code</code> sits on the same
        baseline and takes the foreground ink, not a separate colour.
      </p>
      <p className="typography-meta text-muted-foreground">
        Updated 3 minutes ago
      </p>
    </article>
  ),
  ...source(`<p className="typography-markdown text-muted-foreground">{paragraph}</p>
<p className="typography-meta text-muted-foreground">Updated 3 minutes ago</p>`),
};

/** A number that changes should not reflow its neighbours: give the column a
 *  fixed inline size, not a tabular-nums hack on every span. */
export const Counters: Story = {
  render: () => (
    <div className="flex w-64 flex-col gap-1 p-4">
      {[3, 12, 128].map((count) => (
        <div key={count} className="flex items-center justify-between">
          <span className="typography-ui-label">Sessions</span>
          <span className="typography-meta w-10 text-end text-muted-foreground">
            {count}
          </span>
        </div>
      ))}
    </div>
  ),
  ...source(
    `<span className="typography-meta w-10 text-end text-muted-foreground">{count}</span>`,
  ),
};
