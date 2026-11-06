import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import { ErrorBoundary } from "../../src/components/error-boundary";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/ErrorBoundary",
  component: ErrorBoundary,
  tags: ["autodocs"],
  parameters: docs(
    "Catches a render error below it and shows the kit's recovery card instead of a blank panel. The fallback copies the message, stack and component stack, and its title/description/details label come from `UiKitProvider.errorBoundary`. Pass `fallback` to replace the card entirely.",
    `import { ErrorBoundary } from "@ttyx/ui-kit";

<ErrorBoundary>
  <SessionPanel />
</ErrorBoundary>;`,
  ),
  argTypes: {
    children: {
      control: false,
      description:
        "The subtree to protect. An error in the boundary itself is not caught.",
    },
    fallback: {
      control: false,
      description: "Replaces the default recovery card.",
    },
    className: {
      control: false,
      description: "Merged onto the recovery card, not the protected tree.",
    },
  },
  args: { children: null },
} satisfies Meta<typeof ErrorBoundary>;

export default meta;
type Story = StoryObj<typeof meta>;

function Explodes() {
  const [count, setCount] = useState(0);
  if (count > 0) throw new Error("session vanished (attempt " + count + ")");
  return (
    <Button onClick={() => setCount((n) => n + 1)}>
      Throw on the next render
    </Button>
  );
}

/** Copy takes the message, the stack and the component stack. */
export const Panel: Story = {
  render: () => (
    <div className="w-full max-w-lg">
      <ErrorBoundary>
        <Explodes />
      </ErrorBoundary>
    </div>
  ),
  ...source(`<ErrorBoundary>
  <Explodes />
</ErrorBoundary>`),
};

export const CustomFallback: Story = {
  render: () => (
    <ErrorBoundary
      fallback={
        <p className="typography-meta text-muted-foreground">
          The panel could not render.
        </p>
      }
    >
      <Explodes />
    </ErrorBoundary>
  ),
  ...source(`<ErrorBoundary fallback={<p className="typography-meta">The panel could not render.</p>}>
  <Explodes />
</ErrorBoundary>`),
};

export const Healthy: Story = {
  render: () => (
    <ErrorBoundary>
      <p className="typography-ui-label">
        Nothing has thrown, so nothing else renders.
      </p>
    </ErrorBoundary>
  ),
  ...source(`<ErrorBoundary>
  <p className="typography-ui-label">Everything is fine.</p>
</ErrorBoundary>`),
};
