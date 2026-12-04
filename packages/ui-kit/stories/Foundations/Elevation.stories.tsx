import type { Meta, StoryObj } from "@storybook/react";

import { docs, source } from "../lib/story-docs";

function Elevation() {
  return (
    <div className="flex w-full max-w-3xl flex-col gap-6 p-6">
      <section className="flex flex-col gap-3">
        <h3 className="typography-ui-label font-medium">
          Raised controls and flat fields
        </h3>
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
        Flip the toolbar theme: inset borders use the theme&apos;s neutral
        interactive edge. Fields stay flat with a 1px hairline and a 2px lime
        focus edge; invalid fields keep their error colour. Controls use one
        short shadow, while floating and modal shadows are reserved for
        transient surfaces. Radii are 4, 6 and 8px, with no bevel or sheen.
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
      `Elevation is a small vocabulary, not a shadow scale. Controls use one short raised shadow; fields are flat with inset borders. Floating and modal shadows are reserved for transient surfaces, not persistent panels. There is no bevel, sheen or simulated lighting.

| Utility | Where it belongs |
| --- | --- |
| \`oc-raised\` | Small controls: a 1px inset border plus the short control shadow. |
| \`oc-raised-button\` | Tinted buttons: the same short control shadow, without a sheen. |
| \`oc-field\` | Flat fields: neutral 1px inset border, 2px lime focus edge; invalid fields retain the error edge on focus. Overrides the shadow from \`oc-raised\`. |
| \`oc-surface-elevated\` | Surface tone and text context, not a shadow. |
| \`oc-modal-shadow\` | Transient dialogs and menus only. |
| \`oc-window-corners\` | 8px popup corners. |
| \`rounded-sm\` / \`rounded-md\` / \`rounded-lg\` | Sharp 4px / 6px / 8px radii; \`rounded-xl\` also resolves to 8px. |

Inset borders use \`--oc-raised-edge\` with the theme's neutral interactive border. State changes the edge, not the elevation. Never stack raised and floating/modal shadows on the same surface.`,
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
