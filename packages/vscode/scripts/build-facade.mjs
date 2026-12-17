#!/usr/bin/env node
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Bundles the facade's TypeScript sources into the CommonJS entry the extension
// host loads, with the shared modules inlined and `vscode` left external.
import { build } from "esbuild";

const FACADE = fileURLToPath(
  new URL("../extensions/ttyx-language-facade/", import.meta.url),
);
const WRITER = fileURLToPath(
  new URL("../scripts/facade-package.js", import.meta.url),
);
const ARTIFACT = fileURLToPath(
  new URL("../../../out-artifacts/vscode/", import.meta.url),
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

// The packaged launcher writes the facade archive at runtime, so the artifact
// carries the writer and the two files that writer packages.
const staged = join(ARTIFACT, "extensions", "ttyx-language-facade");
mkdirSync(join(staged, "out"), { recursive: true });
copyFileSync(join(FACADE, "package.json"), join(staged, "package.json"));
copyFileSync(
  join(FACADE, "out", "extension.js"),
  join(staged, "out", "extension.js"),
);
mkdirSync(join(ARTIFACT, "scripts"), { recursive: true });
await build({
  entryPoints: [WRITER],
  outfile: join(ARTIFACT, "scripts", "facade-package.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  // The writer resolves the facade sources beside itself, so `import.meta.url`
  // has to stay the artifact copy; `yazl` travels inside the bundle because
  // the artifact carries no dependency tree for it.
  banner: {
    js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
  },
  logLevel: "warning",
});
