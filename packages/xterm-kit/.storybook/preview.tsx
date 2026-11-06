
import type { Preview } from "@storybook/react";
import "../src/style/kit.css";
import "./preview.css";

const preview: Preview = {
  parameters: {
    controls: { expanded: true },
    layout: "centered",
  },
};

export default preview;
