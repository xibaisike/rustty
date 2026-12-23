import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { launch } from "../server.mjs";
import { createFixtureRuntime } from "./relay-support.mjs";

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

// The engine ranges are read against the runtime the launcher loads, which is
// pinned at 1.151.0.
const MANIFESTS = {
  "acme.browser": {
    name: "browser",
    publisher: "acme",
    version: "1.0.0",
    browser: "./browser.js",
    engines: { vscode: "^1.100.0" },
  },
  "acme.node": {
    name: "node",
    publisher: "acme",
    version: "1.0.0",
    main: "./main.js",
    engines: { vscode: "^1.100.0" },
  },
  "acme.future": {
    name: "future",
    publisher: "acme",
    version: "1.0.0",
    browser: "./browser.js",
    engines: { vscode: "^2.0.0" },
  },
  "acme.deps": {
    name: "deps",
    publisher: "acme",
    version: "1.0.0",
    browser: "./browser.js",
    engines: { vscode: "^1.100.0" },
    extensionDependencies: ["acme.node"],
  },
  "acme.nomanifest": {
    name: "nomanifest",
    publisher: "acme",
    version: "1.0.0",
    browser: "./browser.js",
  },
};

const ROWS = [
  { namespace: "acme", name: "browser", version: "1.0.0" },
  { namespace: "acme", name: "node", version: "1.0.0" },
  { namespace: "acme", name: "future", version: "1.0.0" },
  { namespace: "acme", name: "deps", version: "1.0.0" },
  { namespace: "acme", name: "nomanifest", version: "1.0.0" },
  { namespace: "acme", name: "gone", version: "1.0.0" },
];

/** A registry that answers what the gallery routes ask it for. */
async function registry(t) {
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://registry.invalid");
    requests.push(`${url.pathname}${url.search}`);
    const json = (payload) => {
      const body = JSON.stringify(payload);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      });
      res.end(body);
    };
    const missing = () => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end("{}");
    };
    if (url.pathname === "/api/-/search")
      return json({
        offset: Number(url.searchParams.get("offset") ?? 0),
        totalSize: ROWS.length,
        extensions: ROWS.map((row) => ({
          ...row,
          displayName: `Acme ${row.name}`,
          description: `The ${row.name} extension`,
          verified: row.name !== "node",
          downloadCount: 10,
        })),
      });
    const detail = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (detail) {
      const [, namespace, name, version] = detail;
      const id = `${namespace}.${name}`;
      if (!MANIFESTS[id] && id !== "acme.nomanifest") return missing();
      const origin = `http://127.0.0.1:${server.address().port}`;
      return json({
        namespace,
        name,
        version,
        displayName: `Acme ${name}`,
        namespaceDisplayName: "Acme",
        verified: name !== "node",
        downloadCount: 10,
        license: "MIT",
        categories: ["Other"],
        files: {
          download: `${origin}/api/${namespace}/${name}/${version}/file/${id}-${version}.vsix`,
          // `nomanifest` points at a manifest the registry does not serve.
          manifest: `${origin}/api/${namespace}/${name}/${version}/file/${id === "acme.nomanifest" ? "absent.json" : "package.json"}`,
          icon: `${origin}/api/${namespace}/${name}/${version}/file/icon.png`,
          sha256: "deadbeef",
        },
      });
    }
    const file = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)\/file\/(.+)$/.exec(
      url.pathname,
    );
    if (file) {
      const [, namespace, name, , leaf] = file;
      const id = `${namespace}.${name}`;
      if (leaf === "package.json") {
        const manifest = MANIFESTS[id];
        return manifest ? json(manifest) : missing();
      }
      if (leaf === "icon.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        return res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      }
    }
    return missing();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
  };
}

/** A launcher whose runtime is the fixture, served on the launcher's port. */
async function launcher(t, extra = []) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-gallery-routes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = createFixtureRuntime();
  const delegated = [];
  const runtime = {
    handleRequest(req, res) {
      delegated.push(req.url);
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("runtime\n");
    },
    handleUpgrade(_req, socket) {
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
      ...extra,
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
  return { port: server.server.address().port, fixture, delegated };
}

test("search answers the registry's rows with what ttyx can run", async (t) => {
  const upstream = await registry(t);
  const { port } = await launcher(t, ["--gallery-url", upstream.url]);

  const response = await fetch(
    `http://127.0.0.1:${port}/gallery/search?query=acme&size=10`,
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.registry, upstream.url);
  assert.equal(payload.totalSize, ROWS.length);
  const byId = new Map(payload.extensions.map((row) => [row.id, row]));

  const browser = byId.get("acme.browser");
  assert.equal(browser.displayName, "Acme browser");
  assert.equal(browser.publisher, "acme");
  assert.equal(browser.version, "1.0.0");
  assert.equal(browser.verified, true);
  assert.equal(browser.iconPath, "/api/acme/browser/1.0.0/file/icon.png");
  assert.equal(browser.runnable, true, "a browser entry point runs in the worker");
  assert.equal(browser.compatible, true);
  assert.equal(browser.engineRange, "^1.100.0");

  assert.equal(byId.get("acme.node").runnable, false, "a main-only extension does not");
  assert.equal(byId.get("acme.node").verified, false);
  assert.equal(byId.get("acme.future").compatible, false);
  assert.deepEqual(byId.get("acme.deps").dependencies, ["acme.node"]);
  assert.equal(
    byId.get("acme.nomanifest").runnable,
    null,
    "a manifest that cannot be read leaves the row unknown",
  );
  assert.equal(
    byId.get("acme.gone").runnable,
    null,
    "a detail the registry does not answer leaves the row unknown",
  );
});

test("detail answers one extension with its facts and dependencies", async (t) => {
  const upstream = await registry(t);
  const { port } = await launcher(t, ["--gallery-url", upstream.url]);

  const response = await fetch(
    `http://127.0.0.1:${port}/gallery/extensions/acme/deps`,
  );

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.registry, upstream.url);
  assert.equal(payload.extension.id, "acme.deps");
  assert.equal(payload.extension.publisherDisplayName, "Acme");
  assert.equal(payload.extension.license, "MIT");
  assert.equal(payload.extension.runnable, true);
  assert.deepEqual(payload.extension.dependencies, ["acme.node"]);
});

test("the icon route serves the registry's bytes and refuses a path off it", async (t) => {
  const upstream = await registry(t);
  const { port } = await launcher(t, ["--gallery-url", upstream.url]);

  const icon = await fetch(
    `http://127.0.0.1:${port}/gallery/icon?path=${encodeURIComponent("/api/acme/browser/1.0.0/file/icon.png")}`,
  );
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get("content-type"), "image/png");
  assert.equal(icon.headers.get("cache-control"), "private, max-age=3600");
  assert.deepEqual([...new Uint8Array(await icon.arrayBuffer())], [
    0x89, 0x50, 0x4e, 0x47,
  ]);

  for (const path of ["https://evil.example/icon.png", "//evil.example/icon.png"]) {
    const refused = await fetch(
      `http://127.0.0.1:${port}/gallery/icon?path=${encodeURIComponent(path)}`,
    );
    assert.equal(refused.status, 400, path);
    assert.equal((await refused.json()).error, "gallery_location_refused");
  }
});

test("answering a gallery request opens no extension-host connection", async (t) => {
  const upstream = await registry(t);
  const { port, fixture, delegated } = await launcher(t, [
    "--gallery-url",
    upstream.url,
  ]);

  await fetch(`http://127.0.0.1:${port}/gallery/search?query=acme`);
  await fetch(`http://127.0.0.1:${port}/gallery/extensions/acme/browser`);
  await fetch(
    `http://127.0.0.1:${port}/gallery/icon?path=${encodeURIComponent("/api/acme/browser/1.0.0/file/icon.png")}`,
  );

  assert.equal(fixture.connections.length, 0, "no runtime connection was opened");
  assert.equal(fixture.exthosts.length, 0, "no extension host was started");
  assert.deepEqual(delegated, [], "no request reached the runtime");
  assert.ok(upstream.requests.length > 0, "the registry answered instead");
});

test("without a registry every gallery route reports that none is configured", async (t) => {
  const { port } = await launcher(t);

  const response = await fetch(`http://127.0.0.1:${port}/gallery/search`);

  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "gallery_not_configured");
});

test("a gallery route answers GET only, and an unknown one is not found", async (t) => {
  const upstream = await registry(t);
  const { port } = await launcher(t, ["--gallery-url", upstream.url]);

  const posted = await fetch(`http://127.0.0.1:${port}/gallery/search`, {
    method: "POST",
  });
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.get("allow"), "GET");

  const unknown = await fetch(`http://127.0.0.1:${port}/gallery/nope`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, "gallery_not_found");

  const bad = await fetch(`http://127.0.0.1:${port}/gallery/search?size=abc`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, "gallery_bad_request");
});
