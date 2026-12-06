import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { Button } from "../../src/components/button";
import { docs, source } from "../lib/story-docs";

function Motion() {
  const [held, setHeld] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [report, setReport] = useState<string>(
    "hover or press the control to watch what transitions",
  );

  useEffect(() => {
    if (!held && !pressed) return;
    const timer = setTimeout(
      () =>
        setReport(
          pressed
            ? "press: sink 1px and scale .985 over 90ms"
            : "fine-pointer hover: lift 1px over 150ms",
        ),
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
            background-color, border-color, color, opacity, translate, scale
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
          With{" "}
          <code className="typography-code">
            prefers-reduced-motion: reduce
          </code>
          , buttons turn off translate, scale and transitions. State changes and
          the visible 2px keyboard focus outline remain.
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
      `The motion rules are a short list, enforced by \`[data-slot="button"]\` in \`src/styles/tokens.css\`:

* **Colour and independent motion** — \`background-color\`, \`border-color\`, \`color\`, \`opacity\`, \`translate\` and \`scale\` transition without changing layout.
* **Hover and press** — enabled buttons lift 1px on hover with a fine pointer, then sink 1px and scale to .985 on press. Hover uses 150ms; press uses 90ms. Both use \`cubic-bezier(.2,.8,.2,1)\`.
* **Disabled controls and tabs stay still** — disabled buttons and buttons with \`role="tab"\` do not translate or scale.
* **Reduced motion** — \`prefers-reduced-motion: reduce\` turns off button translate, scale and transitions.
* **Keyboard focus stays visible** — \`:focus-visible\` supplies a 2px outline, including with reduced motion.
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

export const HoverAndPress: Story = {
  render: () => <Motion />,
  ...source(`<Button>Hover or press me</Button>`),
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
