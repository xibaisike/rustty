/**
 * The file-system port over a real directory, for the tests that exercise the
 * extension host's service against a temporary workspace (change
 * add-browser-extension-host, task 6.3). It fulfils the same contract ttyx's
 * file access does.
 */

import { constants } from "node:fs";
import {
  access,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { resolve, sep } from "node:path";
import {
  type FileSystemDeleteOptions,
  type FileSystemEntry,
  type FileSystemEntryType,
  FileSystemError,
  type FileSystemPort,
  type FileSystemStat,
} from "@ttyx/extension-host";

function codeOf(error: unknown): FileSystemError["code"] {
  switch ((error as { code?: string } | null)?.code) {
    case "ENOENT":
      return "EntryNotFound";
    case "EEXIST":
      return "EntryExists";
    case "ENOTDIR":
      return "EntryNotADirectory";
    case "EISDIR":
      return "EntryIsADirectory";
    case "EACCES":
    case "EPERM":
      return "NoPermissions";
    default:
      return "Unavailable";
  }
}

async function attempt<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new FileSystemError(
      codeOf(error),
      error instanceof Error ? error.message : String(error),
    );
  }
}

const typeOf = (entry: {
  isDirectory(): boolean;
  isFile(): boolean;
}): FileSystemEntryType =>
  entry.isDirectory() ? "directory" : entry.isFile() ? "file" : "other";

export function nodeFilePort(root: string): FileSystemPort {
  const full = (path: string): string => {
    const target = resolve(root, path);
    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      throw new FileSystemError(
        "NoPermissions",
        `${path} names no path inside the workspace`,
      );
    }
    return target;
  };

  return {
    async stat(path) {
      const target = full(path);
      const stats = await attempt(() => stat(target));
      let readonly = false;
      try {
        await access(target, constants.W_OK);
      } catch {
        readonly = true;
      }
      const result: FileSystemStat = {
        type: typeOf(stats),
        size: stats.size,
        ctime: stats.ctimeMs,
        mtime: stats.mtimeMs,
        readonly,
      };
      return result;
    },

    async readDirectory(path) {
      const entries = await attempt(() =>
        readdir(full(path), { withFileTypes: true }),
      );
      const listed: FileSystemEntry[] = entries.map((entry) => ({
        name: entry.name,
        type: typeOf(entry),
      }));
      return listed;
    },

    async readFile(path) {
      return new Uint8Array(await attempt(() => readFile(full(path))));
    },

    async writeFile(path, content) {
      await attempt(() => writeFile(full(path), content));
    },

    async createDirectory(path) {
      await attempt(() => mkdir(full(path)));
    },

    async delete(path, options: FileSystemDeleteOptions) {
      await attempt(() =>
        rm(full(path), { recursive: options.recursive, force: false }),
      );
    },
  };
}
