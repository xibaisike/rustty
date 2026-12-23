/**
 * The archive an install runs from: downloaded under the launcher's own
 * user-data directory, capped, and checked against the hash the registry
 * publishes for that version — the digest in the `.sha256` file its detail
 * names, read before the archive is written. The directory is never the operator's `.vsix`
 * directory — startup installs every archive it finds there, so a file left
 * behind would reinstall an extension the user removed.
 */
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { GalleryError, type Registry, type RegistryDetail } from "./registry.js";

export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

/**
 * An archive takes longer than a metadata read: the registry's own timeout
 * for a row's manifest is seconds, while a large archive is minutes. The size
 * cap bounds the download as well, so this is the outer bound rather than the
 * expected duration.
 */
export const DOWNLOAD_TIMEOUT_MS = 240_000;

export interface DownloadedArchive {
  readonly path: string;
  readonly bytes: number;
}

export interface DownloadOptions {
  readonly registry: Registry;
  readonly detail: RegistryDetail;
  /** The cache directory; created when it does not exist. */
  readonly directory: string;
  readonly maxBytes?: number;
}

export async function downloadArchive({
  registry,
  detail,
  directory,
  maxBytes = MAX_ARCHIVE_BYTES,
}: DownloadOptions): Promise<DownloadedArchive> {
  const location = registry.archiveLocation(detail);
  const expected = await registry.hashOf(detail);
  if (!expected)
    throw new GalleryError(
      502,
      "gallery_unverified",
      `the registry published no hash for ${detail.id}@${detail.version}`,
    );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${detail.id}-${detail.version}-${randomUUID()}.vsix`);
  const file = createWriteStream(path, { mode: 0o600 });
  const hash = createHash("sha256");
  try {
    await registry.stream(
      location,
      maxBytes,
      async (chunk) => {
        hash.update(chunk);
        if (!file.write(chunk)) await once(file, "drain");
      },
      DOWNLOAD_TIMEOUT_MS,
    );
    await new Promise<void>((closed, failed) => {
      file.end((error?: Error | null) => (error ? failed(error) : closed()));
    });
    if (hash.digest("hex") !== expected)
      throw new GalleryError(
        502,
        "gallery_hash_mismatch",
        `the archive for ${detail.id}@${detail.version} does not match the hash the registry published`,
      );
    return { path, bytes: file.bytesWritten };
  } catch (error) {
    file.destroy();
    await removeArchive(path);
    throw error;
  }
}

export async function removeArchive(path: string): Promise<void> {
  await rm(path, { force: true });
}
