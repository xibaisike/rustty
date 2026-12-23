#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const RELAY = fileURLToPath(new URL("../server/relay", import.meta.url));
const ARTIFACT = fileURLToPath(
  new URL("../../../out-artifacts/vscode", import.meta.url),
);

// The sources import each other with `.js` specifiers, and the dev build
// leaves compiled `.js` beside them, so esbuild would otherwise bundle that
// output instead of the TypeScript it was built from.
const sources = {
  name: "relay-sources",
  setup(build) {
    build.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, (args) => {
      const source = join(args.resolveDir, `${args.path.slice(0, -3)}.ts`);
      return existsSync(source) ? { path: source } : null;
    });
  },
};

await build({
  entryPoints: [join(RELAY, "index.ts")],
  outfile: join(ARTIFACT, "relay.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  // Only node builtins stay external, so the shared protocol package travels
  // inside the bundle instead of becoming a dependency the artifact must
  // resolve at runtime.
  logLevel: "warning",
});
