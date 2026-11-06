import { withThemeByClassName } from "@storybook/addon-themes";
import type { Decorator, Preview } from "@storybook/react";
import * as React from "react";

// The kit's own style entry: tokens, typography, utilities. Everything a
// consumer gets from `@import "@ttyx/ui-kit/styles.css"`.
import "../src/styles.css";
import "./preview.css";
import { UiKitProvider } from "../src/i18n";

/** Stories read kit strings through the provider; defaults are English. */
const withProvider: Decorator = (storyFn) => (
  <UiKitProvider>{storyFn()}</UiKitProvider>
);

/**
 * The toolbar theme toggle (task 6.2): it flips the `.dark` class on the
 * preview root exactly the way a consuming app does, so every story restyles
 * from the token swap alone and without a reload.
 */
const withThemeToggle = withThemeByClassName({
  themes: { light: "", dark: "dark" },
  defaultTheme: "light",
});

const preview: Preview = {
  decorators: [withThemeToggle, withProvider],
  parameters: {
    options: {
      storySort: {
        order: ["Getting Started", "Foundations", "Primitives", "Surfaces"],
      },
    },
    controls: { expanded: true },
    layout: "centered",
  },
};

export default preview;
