import assert from "node:assert/strict";
import test from "node:test";

import { GalleryError, Registry } from "../gallery/registry.js";
import { registryReply as reply } from "./registry-support.mjs";

function fakeRegistry(routes) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const route = routes[url] ?? routes[new URL(url).pathname];
    if (!route) return reply(404, JSON.stringify({ error: "not found" }));
    return typeof route === "function" ? route(url) : route;
  };
  return { fetch, calls };
}

const refused = (error) =>
  error instanceof GalleryError &&
  error.status === 400 &&
  error.code === "gallery_location_refused";

test("a search row is parsed and its icon becomes a registry-relative path", async () => {
  const { fetch, calls } = fakeRegistry({
    "/api/-/search": reply(
      200,
      JSON.stringify({
        offset: 0,
        totalSize: 2,
        extensions: [
          {
            namespace: "acme",
            name: "ui",
            version: "1.2.0",
            displayName: "Acme UI",
            description: "A UI",
            verified: true,
            downloadCount: 12,
            averageRating: 4.5,
            timestamp: "2026-01-01T00:00:00Z",
            files: {
              download:
                "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.vsix",
              icon: "https://registry.example/api/acme/ui/1.2.0/file/icon.png",
              sha256: "abc",
            },
          },
          {
            namespace: "acme",
            name: "foreign",
            version: "1.0.0",
            files: { icon: "https://cdn.other.example/icon.png" },
          },
          { name: "no-namespace" },
        ],
      }),
    ),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });

  const page = await registry.search({ query: "ui", size: 10 });

  assert.equal(page.totalSize, 2);
  assert.equal(page.extensions.length, 2, "a row without a namespace is dropped");
  const [ui, foreign] = page.extensions;
  assert.equal(ui.id, "acme.ui");
  assert.equal(ui.publisher, "acme");
  assert.equal(ui.displayName, "Acme UI");
  assert.equal(ui.verified, true);
  assert.equal(ui.downloadCount, 12);
  assert.equal(ui.iconPath, "/api/acme/ui/1.2.0/file/icon.png");
  assert.equal(foreign.iconPath, null, "an icon off the registry is dropped");
  const asked = new URL(calls[0]);
  assert.equal(asked.pathname, "/api/-/search");
  assert.equal(asked.searchParams.get("query"), "ui");
  assert.equal(asked.searchParams.get("size"), "10");
});

test("a detail carries its manifest path, archive location and hash", async () => {
  const { fetch } = fakeRegistry({
    "/api/acme/ui/1.2.0": reply(
      200,
      JSON.stringify({
        namespace: "acme",
        name: "ui",
        version: "1.2.0",
        displayName: "Acme UI",
        namespaceDisplayName: "Acme",
        verified: true,
        license: "MIT",
        categories: ["Themes"],
        tags: ["ui"],
        targetPlatform: "universal",
        preview: false,
        engines: { vscode: "^1.100.0" },
        files: {
          download:
            "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.vsix",
          manifest:
            "https://registry.example/api/acme/ui/1.2.0/file/package.json",
          sha256:
            "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256",
        },
      }),
    ),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });

  const detail = await registry.detail("acme", "ui", "1.2.0");

  assert.equal(detail.publisherDisplayName, "Acme");
  assert.equal(detail.license, "MIT");
  assert.deepEqual(detail.categories, ["Themes"]);
  assert.deepEqual(detail.tags, ["ui"]);
  assert.equal(detail.targetPlatform, "universal");
  assert.equal(detail.manifestPath, "/api/acme/ui/1.2.0/file/package.json");
  assert.equal(
    detail.download?.href,
    "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.vsix",
  );
  assert.equal(
    detail.sha256?.href,
    "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256",
  );
});

test("the published hash is read from the file the detail names, once", async () => {
  const digest = "91c99eee8b7299e41efa708e20bd01a6fa13206cc4e627b43253e75c0343f442";
  const { fetch, calls } = fakeRegistry({
    "/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256": reply(200, `${digest}\n`, {
      "content-type": "text/plain",
    }),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });
  const detail = {
    id: "acme.ui",
    version: "1.2.0",
    sha256: new URL(
      "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256",
    ),
  };

  assert.equal(await registry.hashOf(detail), digest);
  assert.equal(await registry.hashOf(detail), digest);
  assert.equal(calls.length, 1);
});

test("a hash the registry does not publish, or publishes unreadably, is none", async () => {
  const { fetch } = fakeRegistry({
    "/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256": reply(200, "not a digest", {
      "content-type": "text/plain",
    }),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });

  assert.equal(
    await registry.hashOf({ id: "acme.ui", version: "1.2.0", sha256: null }),
    null,
  );
  assert.equal(
    await registry.hashOf({
      id: "acme.ui",
      version: "1.2.0",
      sha256: new URL(
        "https://registry.example/api/acme/ui/1.2.0/file/acme.ui-1.2.0.sha256",
      ),
    }),
    null,
  );
});

test("a manifest is read once per identifier and version", async () => {
  const { fetch, calls } = fakeRegistry({
    "/api/acme/ui/1.2.0/file/package.json": reply(
      200,
      JSON.stringify({ name: "ui", browser: "./browser.js" }),
    ),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });
  const detail = {
    id: "acme.ui",
    version: "1.2.0",
    manifestPath: "/api/acme/ui/1.2.0/file/package.json",
  };

  const first = await registry.manifestOf(detail);
  const second = await registry.manifestOf(detail);

  assert.deepEqual(first, { name: "ui", browser: "./browser.js" });
  assert.equal(second, first);
  assert.equal(calls.length, 1);
});

test("a manifest that cannot be read is unknown rather than a failure", async () => {
  const { fetch } = fakeRegistry({});
  const registry = new Registry({ base: "https://registry.example", fetch });

  const manifest = await registry.manifestOf({
    id: "acme.ui",
    version: "1.2.0",
    manifestPath: "/api/acme/ui/1.2.0/file/package.json",
  });

  assert.equal(manifest, null);
});

test("a redirect is followed to the registry's own CDN", async () => {
  const { fetch, calls } = fakeRegistry({
    "/api/acme/ui/1.2.0/file/package.json": reply(302, "", {
      location: "https://cdn.registry.example/blobs/package.json",
    }),
    "https://cdn.registry.example/blobs/package.json": reply(
      200,
      JSON.stringify({ name: "ui", main: "./main.js" }),
    ),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });

  const manifest = await registry.manifestOf({
    id: "acme.ui",
    version: "1.2.0",
    manifestPath: "/api/acme/ui/1.2.0/file/package.json",
  });

  assert.deepEqual(manifest, { name: "ui", main: "./main.js" });
  assert.deepEqual(calls, [
    "https://registry.example/api/acme/ui/1.2.0/file/package.json",
    "https://cdn.registry.example/blobs/package.json",
  ]);
});

test("a location off the configured base is dropped, and a caller path off it is refused", async () => {
  const { fetch } = fakeRegistry({
    "/openvsx/api/acme/ui/1.2.0": reply(
      200,
      JSON.stringify({
        namespace: "acme",
        name: "ui",
        version: "1.2.0",
        files: {
          download: "https://evil.example/acme.ui.vsix",
          manifest: "https://evil.example/package.json",
        },
      }),
    ),
  });
  const registry = new Registry({
    base: "https://registry.example/openvsx",
    fetch,
  });

  const detail = await registry.detail("acme", "ui", "1.2.0");

  assert.equal(detail.download, null, "an archive off the registry is dropped");
  assert.equal(detail.manifestPath, null);
  await assert.rejects(
    () => registry.icon("https://evil.example/icon.png"),
    refused,
  );
  await assert.rejects(() => registry.icon("//evil.example/icon.png"), refused);
  await assert.rejects(
    () => registry.icon("/api/acme/ui/1.2.0/file/icon.png"),
    refused,
    "a path outside the configured base path is refused",
  );
});

test("an icon must be an image within the size cap", async () => {
  const { fetch } = fakeRegistry({
    "/api/acme/ui/ok.png": reply(200, "png-bytes", {
      "content-type": "image/png",
    }),
    "/api/acme/ui/page.html": reply(200, "<html></html>", {
      "content-type": "text/html",
    }),
    "/api/acme/ui/big.png": reply(200, "x".repeat(64), {
      "content-type": "image/png",
    }),
  });
  const registry = new Registry({
    base: "https://registry.example",
    fetch,
    maxIconBytes: 32,
  });

  const icon = await registry.icon("/api/acme/ui/ok.png");

  assert.equal(icon.contentType, "image/png");
  assert.equal(Buffer.from(icon.bytes).toString(), "png-bytes");
  await assert.rejects(
    () => registry.icon("/api/acme/ui/page.html"),
    (error) => error.code === "gallery_not_an_image",
  );
  await assert.rejects(
    () => registry.icon("/api/acme/ui/big.png"),
    (error) => error.code === "gallery_too_large",
  );
});

test("an icon a registry labels without a type is read from its bytes", async () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("png-bytes"),
  ]);
  const { fetch } = fakeRegistry({
    "/api/acme/ui/unlabelled.png": reply(200, png, {
      "content-type": "application/octet-stream",
    }),
    "/api/acme/ui/not-an-image.bin": reply(200, "<html></html>", {
      "content-type": "application/octet-stream",
    }),
  });
  const registry = new Registry({ base: "https://registry.example", fetch });

  const icon = await registry.icon("/api/acme/ui/unlabelled.png");

  assert.equal(icon.contentType, "image/png");
  assert.equal(Buffer.from(icon.bytes).equals(png), true);
  await assert.rejects(
    () => registry.icon("/api/acme/ui/not-an-image.bin"),
    (error) => error.code === "gallery_not_an_image",
  );
});

test("an unreachable registry, a missing extension and a bad identifier are reported", async () => {
  const unreachable = new Registry({
    base: "https://registry.example",
    fetch: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  await assert.rejects(
    () => unreachable.search(),
    (error) => error.code === "gallery_unreachable" && error.status === 502,
  );

  const { fetch } = fakeRegistry({});
  const registry = new Registry({ base: "https://registry.example", fetch });
  await assert.rejects(
    () => registry.detail("acme", "ui"),
    (error) => error.code === "gallery_not_found" && error.status === 404,
  );
  await assert.rejects(
    () => registry.detail("../etc", "passwd"),
    (error) => error.code === "gallery_bad_identifier" && error.status === 400,
  );

  const looping = new Registry({
    base: "https://registry.example",
    fetch: async () => reply(302, "", { location: "/loop" }),
    maxRedirects: 2,
  });
  await assert.rejects(
    () => looping.search(),
    (error) => error.code === "gallery_failed",
  );
});
