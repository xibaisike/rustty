import { createReadStream, existsSync, statSync } from "node:fs";
import { cp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cascadeLayers from "@csstools/postcss-cascade-layers";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { transform as transformCss } from "lightningcss";
import postcss from "postcss";
import { defineConfig, type Plugin } from "vite";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const uiKitDir = path.resolve(appDir, "../ui-kit");
const xtermKitDir = path.resolve(appDir, "../xterm-kit");
const monacoArtifactDir = path.resolve(uiKitDir, "dist/monaco");
const xtermDir = path.resolve(appDir, "../../deps/xterm.js");
const xtermBundle = path.join(xtermDir, "lib/xterm.mjs");

// Browser floor for the emitted `dist` (ttyd in Safari, Tauri's WKWebView on
// macOS Big Sur): Safari 14.1, the last 14.x and the first with flex `gap`,
// `inset`, and logical properties. Vite 6's default (baseline-widely-available)
// is Safari 16.
const SAFARI_14_1 = (14 << 16) | (1 << 8);

const MONACO_MIME: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/**
 * Serves the kit's prebuilt monaco static artifact, which the ui-kit editor
 * surfaces lazy-load at runtime through their AMD seam (nothing of monaco
 * enters this bundle): dev/preview answer `…/monaco/*` out of the kit's dist,
 * and production builds copy the whole artifact into `dist/monaco` so both
 * hosts (ttyd `-D` and Tauri's `frontendDist`, both of which serve
 * `app/dist`) pick it up with no server-side changes. Subpath installs work
 * because the middleware matches the `/monaco/` segment at any depth,
 * mirroring the kit's document.baseURI-based default.
 */
function monacoStaticAssets(): Plugin {
  let buildOutDir = path.resolve(appDir, "dist");
  type Req = { url?: string; method?: string };
  type Res = {
    statusCode?: number;
    setHeader: (key: string, value: string) => void;
    end: () => void;
    write?: unknown;
  };

  function serveMonaco(req: Req, res: Res, next: () => void): void {
    const url = req.url ?? "";
    // Leave Vite-internal URLs (/@fs/, /@id/, /@vite/, /@react-refresh, …)
    // alone; their payloads may contain a "/monaco/" segment (e.g. the kit's
    // src/monaco sources served through /@fs/) and must reach Vite's own
    // transform middleware instead of the artifact lookup below.
    if (url.startsWith("/@") || url.startsWith("/__vite")) return next();
    const marker = url.indexOf("/monaco/");
    if (req.method !== "GET" || marker === -1) return next();
    const rel = decodeURIComponent(
      url.slice(marker + "/monaco/".length).split(/[?#]/)[0],
    );
    const file = path.normalize(path.join(monacoArtifactDir, rel));
    if (
      !file.startsWith(monacoArtifactDir) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader(
      "Content-Type",
      MONACO_MIME[path.extname(file).toLowerCase()] ??
        "application/octet-stream",
    );
    devServeLive(res);
    createReadStream(file).pipe(res as unknown as NodeJS.WritableStream);
  }

  return {
    name: "ttyx-monaco-static-assets",
    // Fail fast with the remedy instead of a runtime 404 storm (spec
    // scenario: "Missing artifact fails with a pointer").
    configResolved(config) {
      assertMonacoArtifact();
      buildOutDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => serveMonaco(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => serveMonaco(req, res, next));
    },
    async closeBundle() {
      await cp(monacoArtifactDir, path.resolve(buildOutDir, "monaco"), {
        recursive: true,
        dereference: true,
      });
    },
  };
}

function assertMonacoArtifact(): void {
  if (!existsSync(path.join(monacoArtifactDir, "vs/loader.js"))) {
    throw new Error(
      `[@ttyx/ui-kit monaco] static artifact missing at ${monacoArtifactDir} — ` +
        `run "pnpm run build:monaco" in packages/ui-kit first.`,
    );
  }
}

/**
 * The terminal engine is the vendored deps/xterm.js submodule, consumed as a
 * file:-linked package. Its lib output is absent on a clean checkout; fail
 * with the remedy rather than a confusing bare-module resolution error later.
 */
function xtermVendoredGuard(): Plugin {
  return {
    name: "ttyx-xterm-vendored-guard",
    configResolved() {
      if (!existsSync(xtermBundle)) {
        throw new Error(
          `[vendored xterm.js] engine bundle missing at ${xtermBundle} — ` +
            `run "pnpm run build:xterm" in packages/app first.`,
        );
      }
    },
  };
}

function devServeLive(res: {
  setHeader: (k: string, v: string) => void;
}): void {
  // Editor chunks carry monaco's own content hashes but the kit copies them,
  // so keep responses revalidated per session rather than long-lived cached.
  res.setHeader("Cache-Control", "no-cache");
}

/**
 * Tailwind v4 emits the whole sheet inside `@layer theme/base/components/…`.
 * Safari 14 drops unknown at-rules wholesale, so `dist` would render unstyled
 * there; flatten the layers into specificity boosts and downlevel the colors
 * and prefixes Safari 14 lacks.
 *
 * The layer polyfill must see the complete emitted sheet: it sizes its
 * specificity boosts from the most specific selector it finds, and the app's
 * unlayered SCSS must keep winning over kit utilities (both style entries
 * merge into the same CSS asset — `build.cssCodeSplit: false`). A per-module
 * transform would break that, which is why this runs on the bundle rather than
 * in Vite's CSS pipeline.
 * Build-only: the dev server serves the two style entries as separate modules.
 */
function safari14CompatCss(): Plugin {
  return {
    name: "ttyx-safari14-css",
    apply: "build",
    // After `vite:css-post`: the CSS assets are emitted there, so a plugin
    // ordered before it would find an empty bundle and leave @layer in place.
    enforce: "post",
    async generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "asset" || !item.fileName.endsWith(".css")) continue;
        const source =
          typeof item.source === "string"
            ? item.source
            : Buffer.from(item.source).toString("utf8");
        const flattened = await postcss([cascadeLayers()]).process(source, {
          from: item.fileName,
        });
        const css = transformCss({
          filename: item.fileName,
          code: Buffer.from(flattened.css),
          targets: { safari: SAFARI_14_1 },
          minify: true,
        }).code.toString();
        // A layer that survives reaches Safari 14 as a dropped at-rule and
        // silently takes everything inside it down with it.
        if (css.includes("@layer")) {
          throw new Error(
            `[ttyx-safari14] @layer survived in ${item.fileName} — check the cascade-layers pass.`,
          );
        }
        item.source = css;
      }
    },
  };
}

/*
 * Embedding in the ttyd binary (src/html.h) is not produced by this Vite pipeline.
 * To run against a local ttyd (default port 7861) with hashed assets:
 *   ttyd -I /path/to/app/dist/index.html -D /path/to/app/dist …
 *
 * Relative asset URLs work with `base: './'` for subdirectory installs.
 */

/**
 * Watch mode is read from the raw argv instead of Vite's CLI parser: pnpm
 * forwards `run build -- --watch` verbatim, so the separator ends the option
 * parsing and the flag never reaches Vite — the build would run once and
 * exit, leaving index.html pinned to the first build's asset hashes.
 */
const isWatchMode = process.argv.includes("--watch");

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    monacoStaticAssets(),
    xtermVendoredGuard(),
    safari14CompatCss(),
  ],
  // The kit is a file:-linked source package whose own node_modules carries
  // its dev-install React; pin every react import to the app's copy so the
  // bundle (and hooks) stay single-instance. @xterm/* resolve through file:
  // symlinks into the shared deps/xterm.js tree; dedupe pins the engine to a
  // single copy for core and its addons alike. zustand/@dnd-kit join the list
  // for the xterm-kit notebook surface (same linked-package duplicate risk).
  //
  // @ttyx/ui-kit heads the list for a second reason: xterm-kit is installed
  // with pnpm, which packs its "file:../ui-kit" dep as a frozen snapshot in
  // xterm-kit/node_modules/.pnpm. Left alone, imports of the kit from
  // xterm-kit sources resolve into that stale copy (a real path inside
  // node_modules, so it also gets pre-bundled and hijacks the kit specifier
  // for the whole dev graph). Dedupe routes every importer through the app
  // root's npm symlink to packages/ui-kit — the live source, in dev and
  // build alike.
  resolve: {
    dedupe: [
      "@ttyx/ui-kit",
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
  // Never pre-bundle the kit: it is a source package under active
  // co-development, and an optimized copy goes stale silently (the dep-cache
  // hash tracks the lockfile and config, not linked sources). Excluding it
  // keeps every kit edit flowing through /@fs/ live; its own deps
  // (@base-ui/react, …) stay optimized from the kit's dev install.
  optimizeDeps: {
    exclude: ["@ttyx/ui-kit"],
  },
  base: "./",
  server: {
    port: 9000,
    hmr: false,
    proxy: {
      "/api": {
        target: process.env.TTYD_PROXY_TARGET ?? "http://localhost:7861",
        changeOrigin: true,
      },
      "/token": {
        target: process.env.TTYD_PROXY_TARGET ?? "http://localhost:7861",
        changeOrigin: true,
      },
      "/ws": {
        target: process.env.TTYD_PROXY_TARGET_WS ?? "ws://localhost:7861",
        ws: true,
      },
    },
    fs: {
      // xtermDir: @xterm/* are symlinked file: deps; Vite serves them from the
      // real path under deps/, outside appDir. ui-kit/xterm-kit resolve to
      // their real packages/* dirs through the file: links (dedupe above).
      allow: [appDir, uiKitDir, xtermKitDir, xtermDir],
    }
  },
  build: {
    sourcemap: isWatchMode,
    target: "safari14.1",
    // One CSS asset for the whole app: the Safari 14 layer flatten
    // (safari14CompatCss) sizes its specificity boosts from the sheet it is
    // given, and unlayered rules only outrank the kit's layered utilities
    // when both are flattened together. Split across assets (Vite's default),
    // the kit's utilities get the boosts and the app's SCSS — which overrides
    // them — is left behind.
    cssCodeSplit: false,
    // Same reason as the argv sniff above: the flag can be lost between the
    // shell and Vite's parser, and a build that silently ran once would keep
    // serving the first build's hashed assets.
    watch: isWatchMode ? {} : null,
  },
});
