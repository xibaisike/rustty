import { defineConfig } from "vitest/config";

export default defineConfig({
  // @ttyx/ui-kit is a file: symlink with its own node_modules; without dedupe
  // its components would render against a second React instance (useContext
  // of null) under this harness.
  resolve: {
    dedupe: ["react", "react-dom"],
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    css: false,
    server: {
      deps: {
        // ui-kit's Base UI dependencies live under ../ui-kit/node_modules; if
        // vitest externalizes them, node resolves their `react` import to that
        // second copy. Inlining routes them through vite + the dedupe above.
        inline: ["@base-ui/react", "@base-ui/utils"],
      },
    },
  },
});
