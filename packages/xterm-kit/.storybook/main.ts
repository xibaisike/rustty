import type { StorybookConfig } from "@storybook/react-vite";
import tailwindcss from "@tailwindcss/vite";

/**
 * Storybook is the kit's workbench, following the packages/ui-kit pattern:
 * it builds from this package's own source and never imports a consuming
 * app. The notebook end-to-end story (task 5.4) drives the mock engine
 * (task 3.2) from here.
 */
const config: StorybookConfig = {
  stories: ["../stories/**/*.stories.tsx"],
  core: { disableTelemetry: true },
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  viteFinal: (viteConfig) => {
    // One React instance across the file:-linked @ttyx/ui-kit symlink
    // (its own node_modules would otherwise give stories a second React).
    viteConfig.resolve = {
      ...viteConfig.resolve,
      dedupe: [...(viteConfig.resolve?.dedupe ?? []), "react", "react-dom"],
    };
    viteConfig.plugins = [...(viteConfig.plugins ?? []), tailwindcss()];
    return viteConfig;
  },
};

export default config;
