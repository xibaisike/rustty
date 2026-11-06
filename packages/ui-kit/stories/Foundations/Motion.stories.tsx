import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { Button } from "../../src/components/button";
import { docs, source } from "../lib/story-docs";

/**
 * Motion is deliberately narrow: interactive state changes animate colour
 * properties only, over the standard 150ms. Layout-affecting properties never
 * transition, which is what keeps a hover-revealed control from shoving the
 * row around it. While a theme swap is in flight the consuming app puts
 * `oc-theme-switching` on the root and every transition and animation stops —
 * no cross-fade through the middle of a re-colour.
 */
function Motion() {
  const [held, setHeld] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [report, setReport] = useState<string>(
    "hover or press the control to watch what transitions",
  );

  useEffect(() => {
    if (!held && !pressed) return;
    const timer = setTimeout(
      () => setReport("colour only, 150ms ease-out — nothing moved"),
      200,
    );
    return () => clearTimeout(timer);
  }, [held, pressed]);

  const suppress = () => {
    document.documentElement.classList.add("oc-theme-switching");
    setReport("oc-theme-switching is on the root: transitions are suppressed");
    setTimeout(() => {
      document.documentElement.classList.remove("oc-theme-switching");
      setReport("suppression lifted");
    }, 600);
  };

  return (
    <div className="flex w-full max-w-2xl flex-col gap-5 p-6">
      <section className="flex flex-col gap-2">
        <h3 className="typography-ui-label font-medium">
          Interactive transitions
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onPointerDown={() => setPressed(true)}
            onPointerUp={() => setPressed(false)}
          >
            Hover me
          </Button>
          <Button variant="outline" disabled>
            Disabled
          </Button>
          <code className="typography-micro text-muted-foreground">
            {report}
          </code>
        </div>
        <p className="typography-meta text-muted-foreground">
          The button&apos;s transition list is{" "}
          <code className="typography-code">
            background-color, border-color, color, opacity
          </code>
          .
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="typography-ui-label font-medium">
          Theme-switch suppression
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="neutral" onClick={suppress}>
            Suppress for 600ms
          </Button>
          <span className="typography-meta text-muted-foreground">
            {document.documentElement.classList.contains("oc-theme-switching")
              ? "suppressed"
              : "normal"}
          </span>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="typography-ui-label font-medium">
          Respect for reduced motion
        </h3>
        <p className="typography-meta text-muted-foreground">
          The fade utilities carry a{" "}
          <code className="typography-code">motion-reduce:transition-none</code>{" "}
          escape, so a reader who asked the platform for calm gets the state
          change with no animation at all.
        </p>
      </section>
    </div>
  );
}

const meta: Meta = {
  title: "Foundations/Motion",
  component: Motion,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      `The motion rules are a short list, and they are enforced by what the utilities transition:

* **Colour properties only** — \`background-color\`, \`border-color\`, \`color\`, \`opacity\`. Nothing transitions \`width\`, \`height\`, \`margin\` or \`transform\`, so a hover reveal never shoves the row beside it.
* **150ms, ease-out** — the standard interaction duration. Hover, press and focus all use it.
* **Reduced motion** — the fade utilities add \`motion-reduce:transition-none\`; a reader who asks the platform for calm gets the state change with no animation.
* **Theme switches are instant** — put \`oc-theme-switching\` on \`<html>\` while the class or CSS variables swap, and every transition and animation stops. Remove it on the next frame; there is no cross-fade through a half-applied palette.

Popups (dialog, menu, tooltip) animate opacity and a small scale on open, and Base UI handles their presence. Do not add entrance animations on top.`,
      `// While a theme swap is in flight
document.documentElement.classList.add("oc-theme-switching");
applyTheme(next);
requestAnimationFrame(() => {
  document.documentElement.classList.remove("oc-theme-switching");
});;`,
    ),
    layout: "fullscreen",
  },
};

export default meta;
type Story = StoryObj;

export const ColourOnly: Story = {
  render: () => <Motion />,
  ...source(`<Button className="transition-[background-color,border-color,color,opacity] duration-150 ease-out">
  Hover me
</Button>`),
};

/** The theme-switch escape hatch is one class on the root, for one frame. */
export const Suppression: Story = {
  render: () => {
    const [suppressed, setSuppressed] = useState(false);
    return (
      <div className="flex flex-col gap-3 p-4">
        <Button
          variant="neutral"
          onClick={() => {
            document.documentElement.classList.toggle("oc-theme-switching");
            setSuppressed(
              document.documentElement.classList.contains("oc-theme-switching"),
            );
          }}
        >
          Toggle oc-theme-switching
        </Button>
        <span className="typography-meta text-muted-foreground">
          {suppressed ? "suppressed" : "normal"}
        </span>
      </div>
    );
  },
  ...source(`document.documentElement.classList.add("oc-theme-switching");
applyTheme(next);
requestAnimationFrame(() => {
  document.documentElement.classList.remove("oc-theme-switching");
});`),
};
