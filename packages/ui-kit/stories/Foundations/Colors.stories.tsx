import type { Meta, StoryObj } from "@storybook/react";

import { docs, source } from "../lib/story-docs";

const SURFACE_TOKENS = [
  "--surface-background",
  "--surface-elevated",
  "--surface-muted",
  "--surface-subtle",
  "--surface-overlay",
] as const;

const SURFACE_SCALE = [
  "--surface-1",
  "--surface-2",
  "--surface-3",
  "--surface-4",
  "--surface-5",
  "--surface-6",
  "--surface-7",
  "--surface-8",
  "--surface-9",
] as const;

const INTERACTIVE_TOKENS = [
  "--interactive-hover",
  "--interactive-active",
  "--interactive-selection",
  "--interactive-border",
  "--interactive-border-hover",
  "--interactive-border-focus",
  "--interactive-focus-ring",
] as const;

const STATUS_TOKENS = [
  "--status-success",
  "--status-warning",
  "--status-error",
  "--status-info",
] as const;

const PRIMARY_TOKENS = [
  "--primary-base",
  "--primary-text",
  "--primary-foreground",
  "--primary-muted",
  "--primary-hover",
  "--primary-active",
] as const;

const BASE_SCALE = [
  "--base-1",
  "--base-2",
  "--base-3",
  "--base-4",
  "--base-5",
  "--base-6",
  "--base-7",
  "--base-8",
  "--base-9",
] as const;

const BASE_TOKENS = [
  "--background",
  "--foreground",
  "--card",
  "--muted",
  "--accent",
  "--border",
  "--input",
  "--ring",
  "--destructive",
] as const;

function Swatch({ name }: { name: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div
        className="h-12 rounded-lg border border-border/60 oc-raised"
        style={{ background: `var(${name})` }}
      />
      <code className="typography-micro text-muted-foreground">{name}</code>
    </div>
  );
}

function Group({
  title,
  tokens,
}: {
  title: string;
  tokens: readonly string[];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="typography-ui-label font-medium">{title}</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tokens.map((token) => (
          <Swatch key={token} name={token} />
        ))}
      </div>
    </section>
  );
}

function Scale({
  title,
  tokens,
}: {
  title: string;
  tokens: readonly string[];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="typography-ui-label font-medium">{title}</h3>
      <div className="flex overflow-hidden rounded-lg border border-border/60">
        {tokens.map((token, i) => (
          <div
            key={token}
            className="flex h-16 flex-1 flex-col items-center justify-end pb-1"
            style={{ background: `var(${token})` }}
          >
            <code className="typography-micro text-foreground/70 mix-blend-difference">
              {i + 1}
            </code>
          </div>
        ))}
      </div>
      <div className="flex gap-0">
        {tokens.map((token) => (
          <code
            key={token}
            className="flex-1 text-center typography-micro text-muted-foreground"
          >
            {token}
          </code>
        ))}
      </div>
    </section>
  );
}

/**
 * Every colour is a token in both themes: switch the toolbar theme and the
 * same swatches take their dark values, with no component change.
 * Hover/active/selected states are `color-mix()` derivations of these bases,
 * so overriding a base re-tunes its states too.
 */
function Colors() {
  const computed = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  return (
    <div className="flex w-full max-w-3xl flex-col gap-6 p-4">
      <Group title="Base" tokens={BASE_TOKENS} />
      <Scale title="Base scale (9 steps)" tokens={BASE_SCALE} />
      <Group title="Surface hierarchy" tokens={SURFACE_TOKENS} />
      <Scale title="Surface scale (9 steps)" tokens={SURFACE_SCALE} />
      <Group title="Interactive states" tokens={INTERACTIVE_TOKENS} />
      <Group title="Status" tokens={STATUS_TOKENS} />
      <Group title="Primary accent" tokens={PRIMARY_TOKENS} />

      <section className="flex flex-col gap-2">
        <h3 className="typography-ui-label font-medium">Derived states</h3>
        <p className="typography-meta text-muted-foreground">
          The tinted button below reads{" "}
          <code className="typography-code">
            color-mix(in srgb, var(--primary-base) 10%, var(--background))
          </code>{" "}
          — computed here as{" "}
          <code className="typography-code">
            {computed("--primary-base") || "(pending)"}
          </code>{" "}
          over{" "}
          <code className="typography-code">
            {computed("--background") || "(pending)"}
          </code>
          .
        </p>
        <div className="flex flex-wrap gap-2">
          {(["default", "destructive", "info"] as const).map((variant) => (
            <span
              key={variant}
              className="oc-raised-button rounded-md border px-3 py-1.5 typography-ui-label"
              style={{
                background:
                  variant === "default"
                    ? "color-mix(in srgb, var(--primary-base) 10%, var(--background))"
                    : variant === "destructive"
                      ? "color-mix(in srgb, var(--status-error) 7%, var(--background))"
                      : "color-mix(in srgb, var(--status-info) 4%, var(--background))",
                color:
                  variant === "default"
                    ? "var(--primary-text)"
                    : variant === "destructive"
                      ? "var(--error-text)"
                      : "var(--info-text)",
              }}
            >
              {variant}
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}

const meta: Meta = {
  title: "Foundations/Colors",
  component: Colors,
  tags: ["autodocs"],
  parameters: docs(
    `Every colour is a CSS custom property declared per theme on the root; components only ever reference the tokens, never a raw hex. \`color-mix()\` derives hover/active/selected tints from a base, so redefining \`--primary-base\` for a brand re-tunes every state that reads it.

| Group | Purpose |
| --- | --- |
| Base | \`background\`, \`foreground\`, \`border\`, \`ring\` — the semantic aliases Tailwind reads. |
| Base scale | 9-step primary color scale (\`--base-1\` → \`--base-9\`), anchored at step 5. |
| Surface | The elevation ladder: canvas, elevated, muted, subtle, overlay. |
| Surface scale | 9-step neutral scale (\`--surface-1\` → \`--surface-9\`), background to foreground. |
| Interactive | Hover, active, selection and borders for rows, buttons and fields. |
| Status | Success, warning, error, info — each with \`--*-text\` and \`--*-foreground\` companions. |
| Primary | The brand accent plus its readable text pair. |

Status tokens are never used alone: pair \`--status-error\` as a fill with \`--error-foreground\` on it, or use \`--error-text\` on the page background for text.`,
    `<div className="bg-surface-elevated text-foreground border-border">
  <button className="bg-primary text-primary-foreground">Save</button>
  <span className="bg-status-error text-error-foreground">Failed</span>
</div>;`,
  ),
};

export default meta;
type Story = StoryObj;

export const Tokens: Story = {
  render: () => <Colors />,
  ...source(`/* Tokens are read through utilities, not hard-coded colours. */
<div className="bg-surface-elevated text-foreground border-border" />
<button className="bg-primary text-primary-foreground" />
<span className="text-error-text" />`),
};

/** Status is a fill + its readable pair, or text ink on the page. */
export const StatusPairs: Story = {
  render: () => (
    <div className="flex flex-col gap-3 p-4">
      {(
        [
          ["success", "Connected"],
          ["warning", "Dirty worktree"],
          ["error", "PTY closed"],
          ["info", "Reconnecting"],
        ] as const
      ).map(([tone, label]) => (
        <div key={tone} className="flex items-center gap-3">
          <span
            className={`rounded-md bg-status-${tone} px-2 py-1 typography-ui-label text-${tone}-foreground`}
          >
            {label}
          </span>
          <span className={`typography-meta text-${tone}-text`}>
            {tone} ink on the page
          </span>
        </div>
      ))}
    </div>
  ),
  ...source(`<span className="bg-status-success text-success-foreground">Connected</span>
<span className="text-error-text">PTY closed</span>`),
};

/** The same component, both themes: no component knows which one it is in. */
export const ThemeSwap: Story = {
  render: () => (
    <div className="grid grid-cols-2 gap-3 p-4">
      <div className="rounded-xl border bg-surface-elevated p-4">
        <p className="typography-ui-label">Current theme</p>
        <p className="typography-meta text-muted-foreground">
          Use the toolbar toggle; the swatches above follow it.
        </p>
        <button
          type="button"
          className="mt-3 rounded-md bg-primary px-2 py-1 typography-ui-label text-primary-foreground"
        >
          Primary
        </button>
      </div>
      <div className="rounded-xl border bg-interactive-hover p-4">
        <p className="typography-ui-label">Hover face</p>
        <p className="typography-meta text-muted-foreground">
          Derived from the foreground mix, so both themes stay legible.
        </p>
        <button
          type="button"
          className="mt-3 rounded-md border px-2 py-1 typography-ui-label"
        >
          Outline
        </button>
      </div>
    </div>
  ),
  ...source(`/* One markup, two themes: the tokens resolve differently. */
<div className="bg-surface-elevated text-foreground" />
<button className="bg-primary text-primary-foreground" />`),
};
