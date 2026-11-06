import type { Meta, StoryObj } from "@storybook/react";

import { docs, source } from "../lib/story-docs";

/**
 * The raised metaphor: an inset hairline plus a soft shadow, calibrated per
 * theme. The hairline colour is `--oc-raised-edge`, so a control that needs a
 * different edge (an invalid field) overrides one variable instead of a
 * shadow string.
 */
function Elevation() {
  return (
    <div className="flex w-full max-w-3xl flex-col gap-6 p-6">
      <section className="flex flex-col gap-3">
        <h3 className="typography-ui-label font-medium">Raised controls</h3>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="oc-raised h-8 rounded-md border bg-secondary px-3 typography-ui-label"
          >
            oc-raised
          </button>
          <button
            type="button"
            className="oc-raised-button h-8 rounded-md border px-3 typography-ui-label bg-[color-mix(in_srgb,var(--primary-base)_10%,var(--background))] text-[var(--primary-text)]"
          >
            oc-raised-button
          </button>
          <input
            className="oc-raised oc-field h-8 w-40 rounded-md px-2.5 typography-ui-label"
            placeholder="an oc-field"
          />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="typography-ui-label font-medium">Surface tiers</h3>
        <div className="flex flex-wrap gap-3">
          {[
            ["canvas", "bg-[var(--surface-background)]"],
            ["elevated", "oc-surface-elevated bg-surface-elevated"],
            ["muted", "bg-[var(--surface-muted)]"],
            ["overlay", "bg-[var(--surface-overlay)]"],
          ].map(([label, classes]) => (
            <div
              key={label}
              className={`flex h-24 w-32 flex-col justify-between rounded-xl border p-2 ${classes}`}
            >
              <span className="typography-ui-label">{label}</span>
              <code className="typography-micro opacity-70">
                {label === "canvas" ? "surface-background" : label}
              </code>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="typography-ui-label font-medium">Modal elevation</h3>
        <div className="oc-surface-elevated oc-window-corners oc-modal-shadow flex h-32 w-64 flex-col justify-center gap-1 rounded-xl border p-4">
          <span className="typography-ui-header font-medium">
            A dialog wears this
          </span>
          <span className="typography-meta text-muted-foreground">
            window corners + modal shadow + elevated face
          </span>
        </div>
      </section>

      <p className="typography-meta text-muted-foreground">
        Flip the toolbar theme: the hairline is lighter-on-darker in dark mode
        (`--oc-raised-edge` mixes less of the foreground), so the same classes
        keep reading as lit rather than painted.
      </p>
    </div>
  );
}

const meta: Meta = {
  title: "Foundations/Elevation",
  component: Elevation,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      `Elevation is a small vocabulary, not a shadow scale. A raised control gets \`oc-raised\` (hairline + soft shadow) or \`oc-raised-button\` when it also carries a tint. A dialog gets \`oc-surface-elevated oc-modal-shadow\` plus \`oc-window-corners\` so the popup's silhouette matches the host window.

| Utility | Where it belongs |
| --- | --- |
| \`oc-raised\` | Inputs, small buttons, list rows. |
| \`oc-raised-button\` | Tinted (primary/destructive/info) buttons. |
| \`oc-field\` | Text fields: the raised edge plus field background. |
| \`oc-surface-elevated\` | Panels and cards that sit above the canvas. |
| \`oc-modal-shadow\` | Dialogs and menus only. |
| \`oc-window-corners\` | Popups whose host has rounded corners. |

Never combine two shadows: pick the tier for the surface, and override \`--oc-raised-edge\` when the edge colour must signal a state.`,
      `<button className="oc-raised rounded-md border bg-secondary px-3">Neutral</button>
<button className="oc-raised-button rounded-md border">Tinted</button>
<input className="oc-raised oc-field rounded-md" />

<div className="oc-surface-elevated oc-window-corners oc-modal-shadow rounded-xl">
  <Dialog />
</div>;`,
    ),
    layout: "fullscreen",
  },
};

export default meta;
type Story = StoryObj;

export const Layers: Story = {
  render: () => <Elevation />,
  ...source(`<button className="oc-raised rounded-md border bg-secondary">Neutral</button>
<input className="oc-raised oc-field rounded-md" />
<div className="oc-surface-elevated oc-window-corners oc-modal-shadow rounded-xl">…</div>`),
};

/** State lives in the edge, not in a second shadow. */
export const InvalidField: Story = {
  render: () => (
    <div className="flex flex-col gap-3 p-4">
      <input
        className="oc-raised oc-field h-8 w-56 rounded-md px-2.5 typography-ui-label"
        placeholder="Valid field"
      />
      <input
        className="oc-field h-8 w-56 rounded-md border px-2.5 typography-ui-label"
        style={{ boxShadow: "inset 0 0 0 1px var(--status-error)" }}
        placeholder="Invalid field"
        aria-invalid
      />
      <p className="typography-meta text-muted-foreground">
        The invalid field keeps its size and radius; only the edge colour
        changes.
      </p>
    </div>
  ),
  ...source(
    `<input aria-invalid className="oc-field border" style={{ boxShadow: "inset 0 0 0 1px var(--status-error)" }} />`,
  ),
};

/** A raised control must stay visible on the muted face too. */
export const OnMuted: Story = {
  render: () => (
    <div className="flex gap-3 rounded-xl bg-surface-muted p-4">
      <button
        type="button"
        className="oc-raised rounded-md border bg-secondary px-3 py-1 typography-ui-label"
      >
        Secondary
      </button>
      <button
        type="button"
        className="oc-raised rounded-md border bg-background px-3 py-1 typography-ui-label"
      >
        Background
      </button>
    </div>
  ),
  ...source(`<div className="bg-surface-muted">
  <button className="oc-raised rounded-md border bg-secondary">Secondary</button>
</div>`),
};
