import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../../uri.js";
import { pathForWorkspaceUri } from "../../workspace-path.js";
import { argsOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import {
  type FileSystemEntryType,
  FileSystemError,
  type FileSystemPort,
  type FileSystemStat,
} from "./port.js";

export interface FileSystemServicesOptions {
  /** ttyx's file access, over the workspace's own relative paths. */
  readonly port: FileSystemPort;
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
}

export interface FileSystemServices {
  /** The handlers to implement the file system's main-thread service with. */
  readonly handlers: {
    readonly MainThreadFileSystem: Record<string, ServiceHandler>;
  };
}

/** The protocol's `FileType` values. */
const FILE_TYPES: Readonly<Record<FileSystemEntryType, number>> = {
  file: 1,
  directory: 2,
  // Nothing in ttyx's file access distinguishes what else an entry can be.
  other: 0,
};

const statOf = (stat: FileSystemStat): unknown => ({
  type: FILE_TYPES[stat.type],
  ctime: stat.ctime,
  mtime: stat.mtime,
  size: stat.size,
  ...(stat.readonly ? { permissions: 1 } : {}),
});

function bytesOf(value: unknown): Uint8Array {
  // The brand, not `instanceof`: content that crossed a realm boundary (a
  // worker message, a test environment with its own globals) is still bytes.
  if (Object.prototype.toString.call(value) === "[object Uint8Array]") {
    return value as Uint8Array;
  }
  throw new FileSystemError(
    "Unavailable",
    "the call carries no file content to write",
  );
}

/**
 * `MainThreadFileSystem`: what an extension reads and writes in the workspace,
 * performed by ttyx's own file access. Every call names a URI, and a URI
 * outside the workspace folder the host was initialized with is refused — the
 * port only ever sees a workspace-relative path.
 *
 * Copying, renaming and registering a file-system provider are left
 * unimplemented, so the unsupported policy rejects them by name rather than
 * answering with something ttyx cannot do.
 */
export function createFileSystemServices({
  port,
  root,
}: FileSystemServicesOptions): FileSystemServices {
  const pathOf = (value: unknown): string => {
    const uri = uriOf(value);
    const path = pathForWorkspaceUri(root, uri);
    if (path === null) {
      throw new FileSystemError(
        "NoPermissions",
        `${uri.scheme}://${uri.authority ?? ""}${uri.path ?? ""} names no path inside the workspace`,
      );
    }
    return path;
  };

  /** A port failure reaches the extension host as a code it understands. */
  const guarded = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof FileSystemError) throw error;
      throw new FileSystemError(
        "Unavailable",
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  return {
    handlers: {
      MainThreadFileSystem: {
        // The extension host awaits this before it uses a scheme's registered
        // provider, and ttyx registers none — every call is performed by its
        // own file access — so there is nothing to activate. A rejection here
        // fails whatever the extension was doing with the file system,
        // including the log and output channels the host creates through it.
        $ensureActivation: () => undefined,
        $stat: async (_method, args) => {
          const [uri] = argsOf(args);
          const path = pathOf(uri);
          return statOf(await guarded(() => port.stat(path)));
        },
        $readdir: async (_method, args) => {
          const [uri] = argsOf(args);
          const path = pathOf(uri);
          const entries = await guarded(() => port.readDirectory(path));
          return entries.map((entry) => [entry.name, FILE_TYPES[entry.type]]);
        },
        $readFile: async (_method, args) => {
          const [uri] = argsOf(args);
          const path = pathOf(uri);
          return guarded(() => port.readFile(path));
        },
        $writeFile: async (_method, args) => {
          const [uri, content] = argsOf(args);
          const path = pathOf(uri);
          const bytes = bytesOf(content);
          await guarded(() => port.writeFile(path, bytes));
        },
        $mkdir: async (_method, args) => {
          const [uri] = argsOf(args);
          const path = pathOf(uri);
          await guarded(() => port.createDirectory(path));
        },
        $delete: async (_method, args) => {
          const [uri, options] = argsOf(args);
          const path = pathOf(uri);
          const recursive = asObject(options)?.recursive === true;
          await guarded(() => port.delete(path, { recursive }));
        },
      },
    },
  };
}
