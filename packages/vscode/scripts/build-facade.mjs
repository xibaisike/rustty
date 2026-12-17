#!/usr/bin/env node
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Bundles the facade's TypeScript sources into the CommonJS entry the extension
// host loads, with the shared modules inlined and `vscode` left external.
import { build } from "esbuild";

const FACADE = fileURLToPath(
  new URL("../extensions/ttyx-language-facade/", import.meta.url),
);

await build({
  entryPoints: [join(FACADE, "src/extension.mts")],
  outfile: join(FACADE, "out/extension.js"),
  bundle: true,
  format: "cjs",
  platform: "node",
  packages: "external",
  logLevel: "warning",
});
