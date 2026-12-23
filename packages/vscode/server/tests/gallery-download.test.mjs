import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { downloadArchive, removeArchive } from "../gallery/download.js";
import { Registry } from "../gallery/registry.js";
import { registryReply as reply } from "./registry-support.mjs";

const BASE = "https://registry.example";
const ARCHIVE_URL = `${BASE}/api/acme/ui/1.0.0/file/acme.ui-1.0.0.vsix`;
const HASH_URL = `${BASE}/api/acme/ui/1.0.0/file/acme.ui-1.0.0.sha256`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function detail(overrides = {}) {
  return {
    id: "acme.ui",
    version: "1.0.0",
    download: new URL(ARCHIVE_URL),
    sha256: new URL(HASH_URL),
    ...overrides,
  };
}

/** A cache directory beside an operator `.vsix` directory that must stay empty. */
async function cache(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-gallery-download-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "data", "gallery-cache");
  const vsix = join(root, "vsix");
  await mkdir(vsix, { recursive: true });
  return { directory, vsix };
}

/** A registry that serves the archive and the hash file its detail names. */
const serving = (bytes, hash) =>
  new Registry({
    base: BASE,
    fetch: async (url) =>
      url === HASH_URL
        ? reply(200, `${hash}\n`, { "content-type": "text/plain" })
        : reply(200, bytes, { "content-type": "application/octet-stream" }),
  });

test("an archive is written under the cache directory and matches the published hash", async (t) => {
  const { directory, vsix } = await cache(t);
  const bytes = Buffer.from("archive-bytes");
  const registry = serving(bytes, sha256(bytes));

  const archive = await downloadArchive({ registry, detail: detail(), directory });

  assert.equal(archive.bytes, bytes.byteLength);
  assert.ok(archive.path.startsWith(directory));
  assert.equal(await readFile(archive.path, "utf8"), "archive-bytes");
  assert.deepEqual(
    await readdir(vsix),
    [],
    "the operator's .vsix directory is untouched",
  );

  await removeArchive(archive.path);
  assert.deepEqual(await readdir(directory), []);
});

test("an archive that does not match the published hash is refused and leaves nothing behind", async (t) => {
  const { directory } = await cache(t);
  const registry = serving(Buffer.from("archive-bytes"), "0".repeat(64));

  await assert.rejects(
    () => downloadArchive({ registry, detail: detail(), directory }),
    (error) => error.code === "gallery_hash_mismatch",
  );

  assert.deepEqual(await readdir(directory), []);
});

test("an archive larger than the cap is refused and leaves nothing behind", async (t) => {
  const { directory } = await cache(t);
  const bytes = Buffer.alloc(64, 1);
  const registry = serving(bytes, sha256(bytes));

  await assert.rejects(
    () =>
      downloadArchive({ registry, detail: detail(), directory, maxBytes: 32 }),
    (error) => error.code === "gallery_too_large",
  );

  assert.deepEqual(await readdir(directory), []);
});

test("an archive the registry named off its own base is never fetched", async (t) => {
  const { directory } = await cache(t);
  const registry = new Registry({
    base: BASE,
    fetch: async () => assert.fail("nothing off the base may be fetched"),
  });

  await assert.rejects(
    () =>
      downloadArchive({
        registry,
        detail: detail({ download: null }),
        directory,
      }),
    (error) => error.code === "gallery_location_refused",
  );
});

test("a version the registry publishes no hash for is refused", async (t) => {
  const { directory } = await cache(t);
  const bytes = Buffer.from("archive-bytes");
  const registry = serving(bytes, sha256(bytes));

  await assert.rejects(
    () =>
      downloadArchive({
        registry,
        detail: detail({ sha256: null }),
        directory,
      }),
    (error) => error.code === "gallery_unverified",
  );
});

test("a hash file the registry answers unreadably is no hash at all", async (t) => {
  const { directory } = await cache(t);
  const registry = serving(Buffer.from("archive-bytes"), "not a digest");

  await assert.rejects(
    () => downloadArchive({ registry, detail: detail(), directory }),
    (error) => error.code === "gallery_unverified",
  );
});
