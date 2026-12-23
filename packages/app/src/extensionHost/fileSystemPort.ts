/**
 * The extension host's file-system port over ttyx's own file access (change
 * add-browser-extension-host, task 6.3). Every path the port is handed is
 * workspace-relative — the service confines URIs to the workspace folder first
 * — and ttyx's file API confines them again on the server, so an extension
 * reads and writes the same files the user does and nothing else.
 *
 * The file API is text-and-transfer shaped: a directory listing, an upload and
 * a download, plus the mkdir and delete mutations. A stat is therefore read
 * from the parent directory's listing, and the change time the protocol asks
 * for is the modification time the listing carries, because ttyx's file API
 * reports no separate creation time.
 */

import {
  type FileSystemDeleteOptions,
  type FileSystemEntry,
  FileSystemError,
  type FileSystemErrorCode,
  type FileSystemPort,
  type FileSystemStat,
} from "@ttyx/extension-host";
import {
  createFileDownloadUrl,
  createWorkspaceDirectory,
  deleteWorkspacePath,
  FileApiError,
  FileConflictError,
  type FileTreeEntry,
  fetchFileTree,
  uploadWorkspaceFile,
} from "../utils/fileApi";

/** The code the protocol names for a failure of ttyx's file API. */
function codeOf(error: unknown): FileSystemErrorCode {
  if (error instanceof FileConflictError) return "EntryExists";
  if (error instanceof FileApiError) {
    switch (error.code) {
      case "not_found":
        return "EntryNotFound";
      case "conflict":
      case "file_changed":
        return "EntryExists";
      case "path_not_directory":
        return "EntryNotADirectory";
      case "path_not_file":
        return "EntryIsADirectory";
      case "permission_denied":
      case "unauthorized":
        return "NoPermissions";
      default:
        return "Unavailable";
    }
  }
  return "Unavailable";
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

/** Every entry a directory holds, across the listing's pages. */
async function entriesOf(
  project: string,
  path: string,
): Promise<readonly FileTreeEntry[]> {
  const entries: FileTreeEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await attempt(() => fetchFileTree(project, path, { cursor }));
    entries.push(...page.entries);
    cursor = page.nextCursor;
  } while (cursor);
  return entries;
}

async function download(
  project: string,
  path: string,
): Promise<Uint8Array> {
  const response = await fetch(createFileDownloadUrl(project, path));
  if (!response.ok) {
    let body: { error?: string; message?: string } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A proxy that answers without JSON keeps the status mapping.
    }
    throw new FileApiError(response.status, {
      error:
        body.error ??
        (response.status === 404 ? "not_found" : "request_failed"),
      message: body.message ?? `File request failed: ${response.status}`,
      path,
    });
  }
  return new Uint8Array(await response.arrayBuffer());
}

const parentOf = (path: string): string =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

const nameOf = (path: string): string =>
  path.slice(parentOf(path) === "" ? 0 : parentOf(path).length + 1);

/**
 * The port over one project's file API.
 *
 * The project is fixed for the port's lifetime: the extension host's
 * workspace folder is that project's root, and a folder that did not match
 * the root the file API resolves against would mis-resolve every document
 * URI. A project switch ends the host's sessions and bootstraps again with
 * a new port.
 */
export function createFileSystemPort(project: string): FileSystemPort {
  return {
    async stat(path) {
      if (path === "") {
        // The file API reports nothing about the workspace folder itself.
        return { type: "directory", size: 0, ctime: 0, mtime: 0 };
      }
      const entries = await entriesOf(project, parentOf(path));
      const entry = entries.find(
        (candidate) => candidate.name === nameOf(path),
      );
      if (!entry) {
        throw new FileSystemError("EntryNotFound", `${path} does not exist`);
      }
      const mtime = Date.parse(entry.mtime) || 0;
      const stat: FileSystemStat = {
        type: entry.type,
        size: entry.size ?? 0,
        ctime: mtime,
        mtime,
      };
      return stat;
    },

    async readDirectory(path) {
      const entries = await entriesOf(project, path);
      const listed: FileSystemEntry[] = entries.map((entry) => ({
        name: entry.name,
        type: entry.type,
      }));
      return listed;
    },

    readFile(path) {
      return attempt(() => download(project, path));
    },

    async writeFile(path, content) {
      await attempt(() => uploadWorkspaceFile(project, path, content));
    },

    async createDirectory(path) {
      await attempt(() => createWorkspaceDirectory(project, path));
    },

    async delete(path, options: FileSystemDeleteOptions) {
      await attempt(() =>
        deleteWorkspacePath(project, path, { recursive: options.recursive }),
      );
    },
  };
}
