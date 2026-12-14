import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NAME_BY_NID, NID } from "../relay/nids.js";

const bundle = fileURLToPath(
  new URL(
    "../../node_modules/@rustty/vscode-server-worker/out/vs/workbench/api/node/extensionHostProcess.js",
    import.meta.url,
  ),
);

test("the identifier table follows the order the shipped extension host creates its proxies", async () => {
  const source = await readFile(bundle, "utf8");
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
