#!/usr/bin/env node
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Bundles the node extension-host pipe into the module the launcher loads
// lazily beside `server.mjs`, exactly as `build-relay.mjs` does for the relay.
import { build } from "esbuild";

const PIPE = fileURLToPath(new URL("../server/pipe", import.meta.url));
const ARTIFACT = fileURLToPath(
  new URL("../../../out-artifacts/vscode", import.meta.url),
);

// The dev build leaves compiled `.js` beside the sources, and the sources
// import each other with `.js` specifiers, so esbuild would otherwise bundle
// that output instead of the TypeScript it was built from.
for (const name of readdirSync(PIPE)) {
  if (name.endsWith(".js")) rmSync(join(PIPE, name));
}

await build({
  entryPoints: [join(PIPE, "index.ts")],
  outfile: join(ARTIFACT, "pipe.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  // Only node builtins stay external, so the shared protocol package travels
  // inside the bundle instead of becoming a dependency the artifact must
  // resolve at runtime.
  logLevel: "warning",
});
