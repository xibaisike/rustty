#!/usr/bin/env node
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Bundles the TypeScript launcher and relay into the layout the Rust
// supervisor and the packaged artifact expect: `server/server.mjs` plus one
// module per `server/relay/*.js`. The relay stays a separate module graph, so
// the launcher keeps loading it lazily and `import.meta.url` still resolves
// the extension and runtime files beside the emitted modules.
import { build } from "esbuild";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const SERVER = fileURLToPath(new URL("../server/", import.meta.url));
const ARTIFACT = fileURLToPath(new URL("../../../out-artifacts/vscode", import.meta.url));
const RELAY = join(SERVER, "relay");

const shared = {
  bundle: true,
  format: "esm",
  platform: "node",
  packages: "external",
  logLevel: "warning",
};

rmSync(join(ARTIFACT, "server.mjs"), { force: true });
for (const name of readdirSync(RELAY)) {
  if (name.endsWith(".js")) rmSync(join(RELAY, name));
}

await build({
  ...shared,
  entryPoints: [join(SERVER, "server.ts")],
  outfile: join(ARTIFACT, "server.mjs"),
});

// The Rust supervisor refuses to start a package directory without these two
// files beside the launcher.
for (const name of ["package.json", "product.json"]) {
  copyFileSync(join(PACKAGE, name), join(ARTIFACT, name));
}

