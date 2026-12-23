import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { GalleryError } from "./registry.js";
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 24e4;
async function downloadArchive({
  registry,
  detail,
  directory,
  maxBytes = MAX_ARCHIVE_BYTES
}) {
  const location = registry.archiveLocation(detail);
  const expected = await registry.hashOf(detail);
  if (!expected)
    throw new GalleryError(
      502,
      "gallery_unverified",
      `the registry published no hash for ${detail.id}@${detail.version}`
    );
  await mkdir(directory, { recursive: true, mode: 448 });
  const path = join(directory, `${detail.id}-${detail.version}-${randomUUID()}.vsix`);
  const file = createWriteStream(path, { mode: 384 });
  const hash = createHash("sha256");
  try {
    await registry.stream(
      location,
      maxBytes,
      async (chunk) => {
        hash.update(chunk);
        if (!file.write(chunk)) await once(file, "drain");
      },
      DOWNLOAD_TIMEOUT_MS
    );
    await new Promise((closed, failed) => {
      file.end((error) => error ? failed(error) : closed());
    });
    if (hash.digest("hex") !== expected)
      throw new GalleryError(
        502,
        "gallery_hash_mismatch",
        `the archive for ${detail.id}@${detail.version} does not match the hash the registry published`
      );
    return { path, bytes: file.bytesWritten };
  } catch (error) {
    file.destroy();
    await removeArchive(path);
    throw error;
  }
}
async function removeArchive(path) {
  await rm(path, { force: true });
}
export {
  DOWNLOAD_TIMEOUT_MS,
  MAX_ARCHIVE_BYTES,
  downloadArchive,
  removeArchive
};
