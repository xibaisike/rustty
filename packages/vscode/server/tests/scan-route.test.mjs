import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { authorityOf } from "../relay/uri.js";
import { launch } from "../server.mjs";
import { createFixtureRuntime, waitFor } from "./relay-support.mjs";

/** The launcher's own process surface, so a test never rewrites `process.argv`. */
class FakeProcess extends EventEmitter {
  argv = [];
  env = {};
  exitCode = undefined;
  errors = "";
  stdout = { write: () => {} };
  stderr = {
    write: (text) => {
      this.errors += text;
    },
  };
}

/** A launcher whose runtime is the fixture, served on the launcher's own port. */
async function launcher(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-scan-route-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = createFixtureRuntime();
  const requests = [];
  const runtime = {
    handleRequest(req, res) {
      requests.push(req.url);
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("runtime\n");
    },
    handleUpgrade(_req, socket) {
      // The launcher unshifts the parser's leftovers, so the socket delivers them.
      fixture.attach(socket);
      fixture.upgrade(socket);
    },
    handleServerError() {},
    dispose() {},
  };
  const server = await launch(
    [
      "--bind-addr",
      "127.0.0.1:0",
      "--user-data-dir",
      join(root, "data"),
      "--extensions-dir",
      join(root, "extensions"),
      "--disable-telemetry",
      "--disable-update-check",
    ],
    {
      process: new FakeProcess(),
      shutdownTimeoutMs: 100,
      loadRuntime: async () => ({
        loadCodeWithNls: async () => ({
          createServer: () => runtime,
          spawnCli: async () => assert.fail("the server must not invoke the CLI"),
        }),
      }),
    },
  );
  t.after(() => server.stop());
  await server.ready;
  const port = server.server.address().port;
  fixture.authority = authorityOf("127.0.0.1", port);
  return { port, fixture, requests };
}

test("the scan route answers the runtime's own scan and opens no extension host", async (t) => {
  const { port, fixture, requests } = await launcher(t);

  const response = await fetch(`http://127.0.0.1:${port}/scan-extensions`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();

  assert.deepEqual(Object.keys(payload).sort(), [
    "authority",
    "environment",
    "extensions",
  ]);
  assert.equal(payload.authority, `127.0.0.1:${port}`);
  assert.equal(payload.environment.appRoot, "/fixture/app");
  assert.equal(
    payload.environment.globalStorageHome.authority,
    payload.authority,
  );
  assert.equal(payload.extensions.length, 1);
  assert.equal(payload.extensions[0].identifier.value, "fixture.language");
  assert.equal(payload.extensions[0].version, "1.0.0");
  assert.equal(payload.extensions[0].extensionLocation.scheme, "vscode-remote");

  const scans = fixture.managementCalls.filter(
    (call) => call.kind === "call" && call.name === "scanExtensions",
  );
  assert.equal(scans.length, 1, "the runtime's own scanner answered");
  assert.equal(
    fixture.connections.length,
    1,
    "only the management connection was opened",
  );
  assert.equal(fixture.exthosts.length, 0, "no extension host was started");
  // The route closes the connection it scanned over; the fixture's own socket
  // stays half-open, so the peer's end is what says the route let go of it.
  await waitFor(() => fixture.connections[0]?.readableEnded, {
    message: "the scan's management connection to be closed by the route",
  });

  const delegated = await fetch(`http://127.0.0.1:${port}/workbench.js`);
  assert.equal(delegated.status, 404);
  assert.deepEqual(requests, ["/workbench.js"]);
});

test("the scan route answers only GET", async (t) => {
  const { port, fixture } = await launcher(t);
  const response = await fetch(`http://127.0.0.1:${port}/scan-extensions`, {
    method: "POST",
  });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
  assert.equal(fixture.connections.length, 0);
});
