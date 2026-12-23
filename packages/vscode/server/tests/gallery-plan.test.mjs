import assert from "node:assert/strict";
import test from "node:test";

import { planInstall, splitIdentifier } from "../gallery/plan.js";
import { GalleryError, Registry } from "../gallery/registry.js";
import { registryReply as reply } from "./registry-support.mjs";

const BASE = "https://registry.example";

const manifest = (name, dependencies = []) => ({
  name,
  publisher: "acme",
  version: "1.0.0",
  browser: "./browser.js",
  engines: { vscode: "^1.100.0" },
  ...(dependencies.length ? { extensionDependencies: dependencies } : {}),
});

/** A registry that answers a detail and a manifest for each known extension. */
function fakeRegistry(manifests) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const { pathname } = new URL(url);
    const detail = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (detail) {
      const [, namespace, name] = detail;
      const known = manifests[`${namespace}.${name}`];
      if (!known) return reply(404, "{}");
      return reply(
        200,
        JSON.stringify({
          namespace,
          name,
          version: known.version,
          files: {
            download: `${BASE}${pathname}/file/${namespace}.${name}.vsix`,
            manifest: `${BASE}${pathname}/file/package.json`,
            sha256: "hash",
          },
        }),
      );
    }
    const file = /^\/api\/([^/]+)\/([^/]+)\/([^/]+)\/file\/package\.json$/.exec(
      pathname,
    );
    if (file) {
      const known = manifests[`${file[1]}.${file[2]}`];
      return known ? reply(200, JSON.stringify(known)) : reply(404, "{}");
    }
    return reply(404, "{}");
  };
  return { registry: new Registry({ base: BASE, fetch }), calls };
}

test("a chain installs its dependencies first, each read once", async () => {
  const { registry, calls } = fakeRegistry({
    "acme.app": manifest("app", ["acme.lib"]),
    "acme.lib": manifest("lib", ["acme.core"]),
    "acme.core": manifest("core"),
  });

  const plan = await planInstall({
    registry,
    root: { id: "acme.app" },
    installed: new Set(),
  });

  assert.deepEqual(
    plan.map((step) => step.id),
    ["acme.core", "acme.lib", "acme.app"],
  );
  assert.equal(new Set(calls).size, calls.length, "nothing was read twice");
});

test("a diamond installs the shared dependency once, before both of its dependents", async () => {
  const { registry } = fakeRegistry({
    "acme.app": manifest("app", ["acme.b", "acme.c"]),
    "acme.b": manifest("b", ["acme.d"]),
    "acme.c": manifest("c", ["acme.d"]),
    "acme.d": manifest("d"),
  });

  const plan = await planInstall({
    registry,
    root: { id: "acme.app" },
    installed: new Set(),
  });
  const ids = plan.map((step) => step.id);

  assert.equal(ids.filter((id) => id === "acme.d").length, 1);
  assert.ok(ids.indexOf("acme.d") < ids.indexOf("acme.b"));
  assert.ok(ids.indexOf("acme.d") < ids.indexOf("acme.c"));
  assert.equal(ids.at(-1), "acme.app");
});

test("a cycle installs each extension once and never loops", async () => {
  const { registry } = fakeRegistry({
    "acme.a": manifest("a", ["acme.b"]),
    "acme.b": manifest("b", ["acme.a"]),
  });

  const plan = await planInstall({
    registry,
    root: { id: "acme.a" },
    installed: new Set(),
  });

  assert.deepEqual(
    plan.map((step) => step.id),
    ["acme.b", "acme.a"],
  );
});

test("a dependency the runtime already has is neither read nor planned", async () => {
  const { registry, calls } = fakeRegistry({
    "acme.app": manifest("app", ["acme.lib"]),
    "acme.lib": manifest("lib"),
  });

  const plan = await planInstall({
    registry,
    root: { id: "acme.app" },
    installed: new Set(["acme.lib"]),
  });

  assert.deepEqual(
    plan.map((step) => step.id),
    ["acme.app"],
  );
  assert.ok(
    !calls.some((url) => url.includes("/acme/lib/")),
    "the installed dependency was not read",
  );
});

test("a dependency the registry does not have fails the plan by name", async () => {
  const { registry } = fakeRegistry({
    "acme.app": manifest("app", ["acme.missing"]),
  });

  await assert.rejects(
    () =>
      planInstall({
        registry,
        root: { id: "acme.app" },
        installed: new Set(),
      }),
    (error) =>
      error instanceof GalleryError &&
      error.status === 404 &&
      error.message.startsWith("acme.missing:"),
  );
});

test("an identifier is a namespace and a name, split at its first dot", () => {
  assert.deepEqual(splitIdentifier("acme.ui"), {
    namespace: "acme",
    name: "ui",
  });
  assert.deepEqual(splitIdentifier("acme.ui.v2"), {
    namespace: "acme",
    name: "ui.v2",
  });
  for (const id of ["acme", ".ui", "acme.", "../etc/passwd", ""])
    assert.throws(() => splitIdentifier(id), GalleryError, id);
});
