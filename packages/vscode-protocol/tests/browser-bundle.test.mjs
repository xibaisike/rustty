import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

// The host core imports the protocol by name, so the bundle is built the way
// the host core will be: from the extension-host package, for the browser.
const HOST_CORE = fileURLToPath(
  new URL("../../extension-host/src", import.meta.url),
);

test("the protocol package bundles for the browser with no node builtin imports", async () => {
  const result = await build({
    stdin: {
      contents:
        'import * as protocol from "@ttyx/vscode-protocol";\nexport { protocol };\n',
      resolveDir: HOST_CORE,
      sourcefile: "host-core.js",
      loader: "js",
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    absWorkingDir: HOST_CORE,
    write: false,
    metafile: true,
    logLevel: "silent",
  });

  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(
    inputs.some((input) => input.includes("vscode-protocol/src/index")),
    `the bundle resolves the protocol package, not a copy of it: ${inputs.join(", ")}`,
  );

  const output = result.outputFiles[0].text;
  assert.ok(
    output.includes("Unknown channel data type"),
    "the protocol code travels in the bundle",
  );
  const builtins =
    output.match(/(?:from|import|require\()\s*["']node:[^"']+["']/g) ?? [];
  assert.deepEqual(builtins, [], "no node builtin is imported");
});
