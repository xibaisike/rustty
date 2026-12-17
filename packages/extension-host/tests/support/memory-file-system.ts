import type {
  FileSystemDeleteOptions,
  FileSystemEntry,
  FileSystemEntryType,
  FileSystemPort,
  FileSystemStat,
} from "../../src/services/file-system/port.js";
import { FileSystemError } from "../../src/services/file-system/port.js";

interface Entry {
  type: FileSystemEntryType;
  content: Uint8Array;
  ctime: number;
  mtime: number;
}

const parentOf = (path: string): string =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

/**
 * A workspace of files held in memory: the contract ttyx's file access
 * fulfils, without the file system behind it.
 */
export class MemoryFileSystem implements FileSystemPort {
  readonly #entries = new Map<string, Entry>([
    ["", { type: "directory", content: new Uint8Array(), ctime: 0, mtime: 0 }],
  ]);

  /** The paths the workspace holds, for a test to look at. */
  paths(): string[] {
    return [...this.#entries.keys()].filter((path) => path !== "");
  }

  #entry(path: string): Entry {
    const entry = this.#entries.get(path);
    if (!entry) {
      throw new FileSystemError("EntryNotFound", `${path} does not exist`);
    }
    return entry;
  }

  #directory(path: string): Entry {
    const entry = this.#entry(path);
    if (entry.type !== "directory") {
      throw new FileSystemError(
        "EntryNotADirectory",
        `${path} is not a directory`,
      );
    }
    return entry;
  }

  async stat(path: string): Promise<FileSystemStat> {
    const entry = this.#entry(path);
    return {
      type: entry.type,
      size: entry.type === "file" ? entry.content.length : 0,
      ctime: entry.ctime,
      mtime: entry.mtime,
    };
  }

  async readDirectory(path: string): Promise<readonly FileSystemEntry[]> {
    this.#directory(path);
    const prefix = path === "" ? "" : `${path}/`;
    const entries: FileSystemEntry[] = [];
    for (const [held, entry] of this.#entries) {
      if (held === path || !held.startsWith(prefix)) continue;
      const name = held.slice(prefix.length);
      if (name.includes("/")) continue;
      entries.push({ name, type: entry.type });
    }
    return entries;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const entry = this.#entry(path);
    if (entry.type !== "file") {
      throw new FileSystemError("EntryIsADirectory", `${path} is a directory`);
    }
    return entry.content;
  }

  async writeFile(path: string, content: Uint8Array): Promise<void> {
    this.#directory(parentOf(path));
    const now = Date.now();
    const existing = this.#entries.get(path);
    if (existing && existing.type === "directory") {
      throw new FileSystemError("EntryIsADirectory", `${path} is a directory`);
    }
    this.#entries.set(path, {
      type: "file",
      content,
      ctime: existing?.ctime ?? now,
      mtime: now,
    });
  }

  async createDirectory(path: string): Promise<void> {
    this.#directory(parentOf(path));
    if (this.#entries.has(path)) {
      throw new FileSystemError("EntryExists", `${path} already exists`);
    }
    const now = Date.now();
    this.#entries.set(path, {
      type: "directory",
      content: new Uint8Array(),
      ctime: now,
      mtime: now,
    });
  }

  async delete(path: string, options: FileSystemDeleteOptions): Promise<void> {
    const entry = this.#entry(path);
    if (entry.type === "directory" && !options.recursive) {
      const prefix = `${path}/`;
      if ([...this.#entries.keys()].some((held) => held.startsWith(prefix))) {
        throw new FileSystemError(
          "Unavailable",
          `${path} is not empty and the call does not ask for a recursive delete`,
        );
      }
    }
    const prefix = `${path}/`;
    for (const held of [...this.#entries.keys()]) {
      if (held === path || held.startsWith(prefix)) this.#entries.delete(held);
    }
  }
}
