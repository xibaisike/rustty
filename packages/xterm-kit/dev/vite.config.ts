import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const devDir = fileURLToPath(new URL(".", import.meta.url));
const pkgDir = path.resolve(devDir, "..");
const uiKitDir = path.resolve(pkgDir, "../ui-kit");
const xtermDir = path.resolve(pkgDir, "../../deps/xterm.js");

/**
 * Dev harness config (change add-agent-notebook-mvp, tasks 7.2/7.3).
 *
 * Dev server: proxies /api, /token, and /ws to the REAL ttyd server (default
 * localhost:7681, overridable via TTYD_PROXY_* env vars) so the browser talks
 * to one origin — no CORS. The harness page, REST, WS, and the files API all
 * route through the Vite dev server.
 *
 * Build: bundles dev/index.html + dev/main.tsx into dev/dist for the REAL
 * ttyd to serve directly via `-I .../index.html -D .../dist` (same-origin
 * path, closest to production).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  root: devDir,
  base: "./",
  resolve: {
    // One React instance across the file:-linked @ttyx/ui-kit symlink and
    // zustand/@dnd-kit for the notebook surface (same linked-package
    // duplicate risk as the app).
    dedupe: [
      "react",
      "react-dom",
      "@xterm/xterm",
      "@xterm/addon-fit",
      "@xterm/addon-webgl",
      "@xterm/addon-clipboard",
      "@xterm/addon-image",
      "@xterm/addon-unicode11",
      "@xterm/addon-web-links",
      "zustand",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
    ],
  },
  server: {
    port: 7999,
    hmr: false, // host behind a proxy; HMR tunnel not needed
    proxy: {
      "/api": {
        target: process.env.TTYD_PROXY_TARGET ?? "http://localhost:7681",
        changeOrigin: true,
      },
      "/token": {
        target: process.env.TTYD_PROXY_TARGET ?? "http://localhost:7681",
        changeOrigin: true,
      },
      "/ws": {
        target: process.env.TTYD_PROXY_TARGET_WS ?? "ws://localhost:7681",
        ws: true,
      },
    },
    fs: {
      // @xterm/* and @ttyx/ui-kit are file:-linked symlinks; Vite serves
      // them from their real paths outside pkgDir.
      allow: [pkgDir, uiKitDir, xtermDir],
    },
    allowedHosts: [".dsw-gateway-cn-hangzhou.data.aliyuncs.com"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});