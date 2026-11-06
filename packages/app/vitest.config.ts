import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig } from 'vitest/config';

const root = dirname(fileURLToPath(import.meta.url));

// @ttyx/ui-kit is a file:-linked source package whose own node_modules
// carries a second React copy. vite-node (SSR) loads node_modules
// natively, so kit modules would import that copy while tests render
// with the app's — two dispatchers, one null. Pin the react family to the
// app's installed files so kit and app share one runtime, mirroring the
// browser pipeline (vite.config.ts dedupe).
const pin = (name: string, file: string) => ({
  find: new RegExp(`^${name.replace("/", "\\/")}$`),
  replacement: resolve(root, "node_modules", file),
});

export default defineConfig({
  resolve: {
    alias: [
      pin("react", "react/index.js"),
      pin("react/jsx-runtime", "react/jsx-runtime.js"),
      pin("react/jsx-dev-runtime", "react/jsx-dev-runtime.js"),
      pin("react-dom", "react-dom/index.js"),
      pin("react-dom/client", "react-dom/client.js"),
    ],
    // The kit's headless primitives (@base-ui and friends) live in the kit's
    // own node_modules; pin them to the app's installed copies so their react
    // imports land on the same single instance the renderer uses. The
    // xterm-kit notebook surface pulls zustand + @dnd-kit the same way.
    dedupe: ["react", "react-dom", "@base-ui/react", "@base-ui/utils", "@floating-ui/react-dom", "@floating-ui/dom", "@floating-ui/core", "@xterm/xterm", "@xterm/addon-fit", "@xterm/addon-webgl", "@xterm/addon-clipboard", "@xterm/addon-image", "@xterm/addon-unicode11", "@xterm/addon-web-links", "zustand", "@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['vitest.setup.ts'],
  },
});
