#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Transpiles each TypeScript source beside itself, without bundling, so the
// node:test suites and `node server/server.mjs` load the same modules the
// artifact build bundles. The artifact build stays the shipping path.
import { transform } from "esbuild";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIRECTORIES = ["common", "server/relay", "server/pipe", "server/gallery"];
const FILES = [{ source: "server/server.ts", output: "server/server.mjs" }];

async function emit(source, output) {
  const code = await readFile(join(ROOT, source), "utf8");
  const result = await transform(code, {
    loader: "ts",
    format: "esm",
    platform: "node",
    target: "node24",
    sourcefile: source,
    // Mirrors tsconfig.json: type-only imports stay marked, value imports are
    // never elided.
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
  });
  await writeFile(join(ROOT, output), result.code);
}

for (const directory of DIRECTORIES) {
  const entries = await readdir(join(ROOT, directory));
  for (const entry of entries) {
    if (!entry.endsWith(".ts")) continue;
    await emit(
      join(directory, entry),
      join(directory, `${entry.slice(0, -3)}.js`),
    );
  }
}
for (const file of FILES) await emit(file.source, file.output);
