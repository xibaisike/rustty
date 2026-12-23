/**
 * What the file-system service needs from ttyx's file access: the workspace's
 * files, named by the workspace-relative paths ttyx's own file API uses, where
 * `""` is the workspace folder itself. The port never sees a URI, so it can
 * only ever be asked for something inside the workspace.
 */

/** The protocol's file-system error codes, by the names the host answers with. */
export type FileSystemErrorCode =
  | "EntryExists"
  | "EntryNotFound"
  | "EntryNotADirectory"
  | "EntryIsADirectory"
  | "NoPermissions"
  | "Unavailable";

/**
 * A failure the extension host maps back to its own `FileSystemError`. The
 * name travels the wire, so an extension observes the code the protocol names.
 */
export class FileSystemError extends Error {
  readonly code: FileSystemErrorCode;

  constructor(code: FileSystemErrorCode, message: string) {
    super(message);
    this.name = code;
    this.code = code;
  }
}

export type FileSystemEntryType = "file" | "directory" | "other";

export interface FileSystemStat {
  readonly type: FileSystemEntryType;
  readonly size: number;
  /** Milliseconds since the epoch. */
  readonly ctime: number;
  /** Milliseconds since the epoch. */
  readonly mtime: number;
  readonly readonly?: boolean;
}

export interface FileSystemEntry {
  readonly name: string;
  readonly type: FileSystemEntryType;
}

export interface FileSystemDeleteOptions {
  readonly recursive: boolean;
}

export interface FileSystemPort {
  stat(path: string): Promise<FileSystemStat>;
  readDirectory(path: string): Promise<readonly FileSystemEntry[]>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, content: Uint8Array): Promise<void>;
  createDirectory(path: string): Promise<void>;
  delete(path: string, options: FileSystemDeleteOptions): Promise<void>;
}
