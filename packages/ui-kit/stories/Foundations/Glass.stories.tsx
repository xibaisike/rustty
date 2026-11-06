import type { Meta, StoryObj } from "@storybook/react";

import { docs, source } from "../lib/story-docs";

const TIERS = [
  [
    "oc-glass-backdrop",
    "Behind a modal: the page dims and blurs as one sheet.",
  ],
  ["oc-glass-popover", "Menus, selects, command surfaces."],
  ["oc-glass-tooltip", "The tightest tier — most opaque, smallest blur."],
  ["oc-glass-panel", "Docked panels that float over content."],
  ["oc-glass-floating", "Additive: keeps a floating surface crisp over glass."],
  ["header-glass-floating", "Header elevation without a downward shadow."],
] as const;

/**
 * Glass is tiered by surface kind: the same blur recipe, different opacity and
 * saturation, so a tooltip reads as thinner than a menu without either being
 * a separate system. `GlassRedrawGuard` mounts the full-viewport blurred layer
 * only while a glass popup is open, which is what stops Chromium from
 * repainting the blur from a stale snapshot.
 */
function Glass() {
  return (
    <div className="flex w-full max-w-3xl flex-col gap-5 p-6">
      <div className="relative h-56 overflow-hidden rounded-xl border">
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(115deg, var(--primary-base), var(--status-info) 40%, var(--status-success) 75%, var(--surface-muted))",
            opacity: 0.85,
          }}
        />
        <div className="absolute inset-x-6 top-6 h-10 rounded-lg bg-foreground/10" />
        <div className="absolute inset-x-10 top-20 h-10 rounded-lg bg-foreground/10" />

        <div className="absolute inset-x-8 bottom-6 flex flex-wrap gap-3">
          {TIERS.map(([className, note]) => (
            <div
              key={className}
              className={`flex flex-col gap-1 rounded-xl border px-3 py-2 ${className}`}
            >
              <code className="typography-micro">.{className}</code>
              <span className="typography-meta max-w-40">{note}</span>
            </div>
          ))}
        </div>
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="typography-ui-label font-medium">The recipe inputs</h3>
        <ul className="flex flex-col gap-1">
          {[
            "--oc-glass-blur",
            "--oc-glass-opacity",
            "--oc-glass-popover-opacity",
            "--oc-glass-tooltip-opacity",
            "--oc-glass-saturation",
            "--oc-glass-color",
          ].map((token) => (
            <li key={token} className="flex items-baseline gap-3">
              <code className="typography-micro text-muted-foreground">
                {token}
              </code>
              <span className="typography-micro">
                {getComputedStyle(document.documentElement)
                  .getPropertyValue(token)
                  .trim() || "(unset)"}
              </span>
            </li>
          ))}
        </ul>
        <p className="typography-meta text-muted-foreground">
          Each tier mixes these values; changing one blur amount or opacity
          retunes every glass surface at once.
        </p>
      </section>
    </div>
  );
}

const meta: Meta = {
  title: "Foundations/Glass",
  component: Glass,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      `Glass is tiered by *surface kind*, not by intensity preference. Pick the tier that matches what the surface is; never stack two glass classes.

| Class | Use for |
| --- | --- |
| \`oc-glass-backdrop\` | The one sheet behind a modal. It dims and blurs the page together. |
| \`oc-glass-popover\` | Menus, select popups, command palettes. |
| \`oc-glass-tooltip\` | Tooltips — the most opaque, smallest blur. |
| \`oc-glass-panel\` | Docked side panels that float over content. |
| \`oc-glass-floating\` | Additive layer that keeps a floating control crisp over glass. |
| \`header-glass-floating\` | A sticky header's elevation without a downward shadow. |

\`GlassRedrawGuard\` exists because Chromium can repaint a large blur from a stale snapshot. It mounts the full-viewport blurred layer only while a glass popup is open; consumers get it through the overlay components and should not mount their own.`,
      `<div className="oc-glass-popover rounded-xl border">…</div>
<header className="header-glass-floating">…</header>;`,
    ),
    layout: "fullscreen",
  },
};

export default meta;
type Story = StoryObj;

export const Tiers: Story = {
  render: () => <Glass />,
  ...source(`<div className="oc-glass-popover rounded-xl border">…</div>
<div className="oc-glass-tooltip rounded-md">…</div>
<header className="header-glass-floating">…</header>`),
};

/** The redraw guard in practice: the sheet exists only while a popup is open. */
export const Backdrop: Story = {
  render: () => (
    <div className="relative h-56 w-full max-w-2xl overflow-hidden rounded-xl border p-6">
      <div className="absolute inset-0 bg-[linear-gradient(120deg,var(--primary-base),var(--status-info))] opacity-60" />
      <div className="oc-glass-backdrop absolute inset-0 grid place-items-center">
        <div className="oc-glass-popover rounded-xl border p-4 typography-ui-label">
          The page is dimmed and blurred as one sheet.
        </div>
      </div>
    </div>
  ),
  ...source(`<div className="oc-glass-backdrop absolute inset-0 grid place-items-center">
  <div className="oc-glass-popover rounded-xl border">…</div>
</div>`),
};
