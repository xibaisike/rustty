#!/usr/bin/env node
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Bundles the gallery routes into the module the launcher loads lazily beside
// `server.mjs`, exactly as `build-relay.mjs` does for the relay and
// `build-pipe.mjs` for the pipe.
import { build } from "esbuild";

const GALLERY = fileURLToPath(new URL("../server/gallery", import.meta.url));
const ARTIFACT = fileURLToPath(
  new URL("../../../out-artifacts/vscode", import.meta.url),
);

// The dev build leaves compiled `.js` beside the sources, and the sources
// import each other with `.js` specifiers, so esbuild would otherwise bundle
// that output instead of the TypeScript it was built from.
for (const name of readdirSync(GALLERY)) {
  if (name.endsWith(".js")) rmSync(join(GALLERY, name));
}

await build({
  entryPoints: [join(GALLERY, "index.ts")],
  outfile: join(ARTIFACT, "gallery.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  // Only node builtins stay external, so the registry client travels inside
  // the bundle instead of becoming a dependency the artifact must resolve.
  logLevel: "warning",
});
