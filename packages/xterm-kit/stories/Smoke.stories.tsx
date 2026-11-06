import type { Meta, StoryObj } from "@storybook/react";

/**
 * Harness placeholder (task 1.2): proves the storybook wiring renders from
 * this package's own sources. The real notebook stories land with the views
 * (tasks 5.1–5.4).
 */
const meta: Meta = {
  title: "xterm-kit/Smoke",
  render: () => (
    <div style={{ fontFamily: "sans-serif", padding: 24 }}>
      <h1>@ttyx/xterm-kit</h1>
      <p>Storybook harness smoke story — notebook stories arrive with tasks 5.x.</p>
    </div>
  ),
};

export default meta;

export const Harness: StoryObj = {};
