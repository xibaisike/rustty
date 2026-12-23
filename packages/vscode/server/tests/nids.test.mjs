import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NAME_BY_NID, NID } from "@ttyx/vscode-protocol";

async function findRuntime() {
  for (const name of [
    "vscode-server-worker",
    `vscode-server-worker-${process.platform}-${process.arch}`,
  ]) {
    const root = new URL(
      `../../node_modules/@rustty/${name}/out/vs/workbench/api/`,
      import.meta.url,
    );
    try {
      await access(
        fileURLToPath(new URL("worker/extensionHostWorkerMain.js", root)),
      );
      return root;
    } catch {}
  }
  return undefined;
}
const RUNTIME = await findRuntime();

// Both hosts the browser extension host stands in for create their proxies in
// the same order, and that order is the only place the numeric ids come from.
const BUNDLES = [
  { name: "the node bundle", file: "node/extensionHostProcess.js" },
  {
    name: "extensionHostWorkerMain.js",
    file: "worker/extensionHostWorkerMain.js",
  },
];

for (const bundle of BUNDLES) {
  test(`the identifier table follows the order ${bundle.name} creates its proxies`, {
    skip: !RUNTIME,
  }, async () => {
    const source = await readFile(
      fileURLToPath(new URL(bundle.file, RUNTIME)),
      "utf8",
    );
    // Minified bundles rename createProxyIdentifier and may alias property
    // keys, so match the identifier table entries by their string argument.
    const created = [
      ...source.matchAll(
        /[A-Za-z_$][\w$]*\s*:\s*[A-Za-z_$][\w$]*\(\s*"(MainThread[^"]+|ExtHost[^"]+)"\s*\)/g,
      ),
    ].map((match) => match[1]);
    assert.ok(created.length > 0, "the bundle creates proxy identifiers");
    assert.deepEqual(Object.keys(NID), created);
    created.forEach((name, index) => {
      assert.equal(NID[name], index + 1, name);
      assert.equal(NAME_BY_NID[index + 1], name);
    });
  });
}
