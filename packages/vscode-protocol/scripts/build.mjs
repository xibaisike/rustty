#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Transpiles each source beside itself, without bundling, so node consumers
// and the node:test suites load the same modules a bundler would.
import { transform } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

for (const entry of await readdir(join(ROOT, "src"))) {
  if (!entry.endsWith(".ts")) continue;
  const source = join("src", entry);
  const code = await readFile(join(ROOT, source), "utf8");
  const result = await transform(code, {
    loader: "ts",
    format: "esm",
    platform: "neutral",
    target: "es2022",
    sourcefile: source,
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
  });
  await writeFile(join(ROOT, "src", `${entry.slice(0, -3)}.js`), result.code);
}
