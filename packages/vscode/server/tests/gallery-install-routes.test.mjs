import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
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

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const extension = (name, dependencies = []) => ({
  manifest: {
    name,
    publisher: "acme",
    version: "1.0.0",
    browser: "./browser.js",
    engines: { vscode: "^1.100.0" },
    ...(dependencies.length ? { extensionDependencies: dependencies } : {}),
  },
  archive: Buffer.from(`${name}-archive`),
});

const EXTENSIONS = {
  "acme.lib": extension("lib"),
  "acme.app": extension("app", ["acme.lib"]),
  // The registry publishes a hash this archive does not have.
  "acme.bad": { ...extension("bad"), wrongHash: true },
  "acme.needsbad": extension("needsbad", ["acme.bad"]),
};

/** A registry that serves a detail, a manifest and an archive per extension. */
async function registry(t) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://registry.invalid");
    const origin = `http://127.0.0.1:${server.address().port}`;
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
    const detail = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (detail) {
      const [, namespace, name, version] = detail;
      const id = `${namespace}.${name}`;
      const known = EXTENSIONS[id];
      if (!known) return missing();
      return json({
        namespace,
        name,
        version: known.manifest.version,
        files: {
          download: `${origin}/api/${namespace}/${name}/${version}/file/${id}.vsix`,
          manifest: `${origin}/api/${namespace}/${name}/${version}/file/package.json`,
          sha256: `${origin}/api/${namespace}/${name}/${version}/file/${id}.sha256`,
        },
      });
    }
    const file = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)\/file\/(.+)$/.exec(
      url.pathname,
    );
    if (file) {
      const [, namespace, name, , leaf] = file;
      const id = `${namespace}.${name}`;
      const known = EXTENSIONS[id];
      if (!known) return missing();
      if (leaf === "package.json") return json(known.manifest);
      if (leaf === `${id}.sha256`) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        return res.end(known.wrongHash ? "0".repeat(64) : sha256(known.archive));
      }
      if (leaf === `${id}.vsix`) {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": known.archive.byteLength,
        });
        return res.end(known.archive);
      }
    }
    return missing();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

/** The runtime's `extensions` channel, answering from the test's own state. */
function fakeExtensions() {
  const installed = new Map();
  const installs = [];
  const answer = (channelName, name, body) => {
    if (channelName !== "extensions") return undefined;
    if (name === "getInstalled") return [...installed.values()];
    if (name === "install") {
      const [uri] = body;
      installs.push({
        path: uri.path,
        scheme: uri.scheme,
        authority: uri.authority,
        existed: existsSync(uri.path),
      });
      const id = Object.keys(EXTENSIONS).find((known) =>
        basename(uri.path).startsWith(`${known}-`),
      );
      const manifest = EXTENSIONS[id].manifest;
      installed.set(id, { identifier: { id }, manifest, isApplicationScoped: false });
      return { identifier: { id }, manifest };
    }
    if (name === "uninstall") {
      const [target] = body;
      const id = target.identifier.id;
      const dependent = [...installed.values()].find((entry) =>
        (entry.manifest.extensionDependencies ?? []).includes(id),
      );
      if (dependent) {
        const error = new Error(
          `Cannot uninstall '${id}' extension. '${dependent.identifier.id}' extension depends on this.`,
        );
        error.stack = "PRIVATE CHILD LOG\n    at fixture";
        throw error;
      }
      installed.delete(id);
      return undefined;
    }
    return undefined;
  };
  return { installed, installs, answer };
}

async function launcher(t, { registryUrl, refuseManagement = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-gallery-install-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const extensions = fakeExtensions();
  const fixture = createFixtureRuntime({
    managementAnswer: extensions.answer,
    refuseManagement,
  });
  const runtime = {
    handleRequest(_req, res) {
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
      ...(registryUrl ? ["--gallery-url", registryUrl] : []),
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
  return {
    port: server.server.address().port,
    cache: join(root, "data", "gallery-cache"),
    extensions,
  };
}

const post = (port, path, body) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("an install answers the extension and its dependency, in dependency order", async (t) => {
  const { port, cache, extensions } = await launcher(t, {
    registryUrl: await registry(t),
  });

  const response = await post(port, "/gallery/install", { id: "acme.app" });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(
    payload.results.map((result) => [result.id, result.version, result.ok]),
    [
      ["acme.lib", "1.0.0", true],
      ["acme.app", "1.0.0", true],
    ],
  );
  assert.deepEqual([...extensions.installed.keys()].sort(), [
    "acme.app",
    "acme.lib",
  ]);
  assert.equal(extensions.installs.length, 2);
  for (const install of extensions.installs) {
    assert.equal(install.scheme, "vscode-remote");
    assert.ok(install.authority, "the archive is addressed under the runtime");
    assert.ok(install.existed, "the runtime read a local archive");
  }
  assert.deepEqual(
    await readdir(cache),
    [],
    "the downloaded archives are gone once the install resolves",
  );
});

test("a dependency that fails stops the install before the extension", async (t) => {
  const { port, cache, extensions } = await launcher(t, {
    registryUrl: await registry(t),
  });

  const response = await post(port, "/gallery/install", { id: "acme.needsbad" });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(
    payload.results.map((result) => [result.id, result.ok]),
    [["acme.bad", false]],
  );
  assert.match(payload.results[0].error, /hash/);
  assert.equal(extensions.installs.length, 0, "nothing reached the runtime");
  assert.equal(extensions.installed.size, 0);
  assert.deepEqual(await readdir(cache), []);
});

test("a removal another extension depends on is refused, without runtime output", async (t) => {
  const { port, extensions } = await launcher(t, {
    registryUrl: await registry(t),
  });
  await post(port, "/gallery/install", { id: "acme.app" });

  const response = await post(port, "/gallery/uninstall", { id: "acme.lib" });

  assert.equal(response.status, 200);
  const body = await response.text();
  assert.ok(!body.includes("PRIVATE CHILD LOG"), "no runtime output is echoed");
  const payload = JSON.parse(body);
  assert.equal(payload.results[0].id, "acme.lib");
  assert.equal(payload.results[0].ok, false);
  assert.match(payload.results[0].error, /depends on this/);
  assert.ok(extensions.installed.has("acme.lib"), "the extension stays installed");
});

test("a removal answers the extension and the version it was installed at", async (t) => {
  const { port, extensions } = await launcher(t, {
    registryUrl: await registry(t),
  });
  await post(port, "/gallery/install", { id: "acme.app" });

  const response = await post(port, "/gallery/uninstall", { id: "acme.app" });

  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.results, [
    { id: "acme.app", version: "1.0.0", ok: true },
  ]);
  assert.ok(!extensions.installed.has("acme.app"));
  assert.ok(extensions.installed.has("acme.lib"));
});

test("a mutation answers POST only, and a body that is not JSON is refused", async (t) => {
  const { port } = await launcher(t, { registryUrl: await registry(t) });

  const wrongMethod = await fetch(`http://127.0.0.1:${port}/gallery/install`);
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "POST");

  const notJson = await post(port, "/gallery/install", "not json");
  assert.equal(notJson.status, 400);
  assert.equal((await notJson.json()).error, "gallery_bad_request");

  const noIdentifier = await post(port, "/gallery/install", {});
  assert.equal(noIdentifier.status, 400);
  assert.equal((await noIdentifier.json()).error, "gallery_bad_request");
});

test("removing an extension that is not installed is not found", async (t) => {
  const { port } = await launcher(t, { registryUrl: await registry(t) });

  const response = await post(port, "/gallery/uninstall", { id: "acme.app" });

  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "gallery_not_installed");
});

test("a runtime that refuses the management connection is reported", async (t) => {
  const { port } = await launcher(t, {
    registryUrl: await registry(t),
    refuseManagement: true,
  });

  const response = await post(port, "/gallery/install", { id: "acme.app" });

  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "gallery_runtime_unavailable");
});
