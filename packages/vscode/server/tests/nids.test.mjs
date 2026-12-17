import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NAME_BY_NID, NID } from "@ttyx/vscode-protocol";

const RUNTIME =
  "../../node_modules/@rustty/vscode-server-worker/out/vs/workbench/api/";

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
  test(`the identifier table follows the order ${bundle.name} creates its proxies`, async () => {
    const source = await readFile(
      fileURLToPath(new URL(RUNTIME + bundle.file, import.meta.url)),
      "utf8",
    );
    const created = [
      ...source.matchAll(/createProxyIdentifier\("([^"]+)"\)/g),
    ].map((match) => match[1]);
    assert.ok(created.length > 0, "the bundle creates proxy identifiers");
    assert.deepEqual(Object.keys(NID), created);
    created.forEach((name, index) => {
      assert.equal(NID[name], index + 1, name);
      assert.equal(NAME_BY_NID[index + 1], name);
    });
  });
}
