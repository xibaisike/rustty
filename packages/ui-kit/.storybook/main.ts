import type { StorybookConfig } from "@storybook/react-vite";
import tailwindcss from "@tailwindcss/vite";

/**
 * Storybook is the kit's workbench (change add-ui-kit, Decision 7): it builds
 * from the kit's own source and style entry and never imports a consuming
 * app. Tailwind 4 runs through the Vite plugin so the kit's `@utility`
 * classes and the primitives' utilities are generated for every story.
 */
const config: StorybookConfig = {
  stories: ["../stories/**/*.stories.tsx", "../stories/**/*.mdx"],
  staticDirs: [{ from: "../dist/monaco", to: "/monaco" }],
  core: { disableTelemetry: true },
  addons: ["@storybook/addon-docs", "@storybook/addon-themes"],
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  viteFinal: (viteConfig) => {
    viteConfig.plugins = [...(viteConfig.plugins ?? []), tailwindcss()];
    return viteConfig;
  },
};

export default config;
