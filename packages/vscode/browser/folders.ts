import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents, WorkspaceFolder } from "@ttyx/extension-host";

import { readJson } from "./scan.js";

/** One folder a host is initialized with, named by the path it really has. */
export interface FolderInput {
  /** The folder's real path, as the server canonicalized it. */
  readonly path: string;
  /** The name the workbench shows; the path's last segment when none is given. */
  readonly name?: string;
}

/** The URI a folder's real path is known by, under the host's own authority. */
export function folderUri(authority: string, path: string): UriComponents {
  return {
    $mid: 1,
    scheme: "vscode-remote",
    authority,
    path,
    query: "",
    fragment: "",
  };
}

/** The last segment of a path, which is what a folder is called. */
function nameOf(path: string): string {
  const segments = path.split("/").filter((segment) => segment !== "");
  return segments.length > 0 ? segments[segments.length - 1] : path;
}

/**
 * Authors the folder list a host is initialized with. One folder is authored
 * today — ttyx's configured file root — and the list is what further roots are
 * supplied through later.
 */
export function authorFolders(
  authority: string,
  folders: readonly FolderInput[],
): readonly WorkspaceFolder[] {
  return folders.map((folder, index) => ({
    uri: folderUri(authority, folder.path),
    name: folder.name ?? nameOf(folder.path),
    index,
  }));
}

/** Reads ttyx's configured file root, as the server canonicalized it. */
export async function fetchFileRoot(url: string): Promise<string> {
  const payload = asObject(await readJson(await fetch(url)));
  const path = payload?.path;
  if (typeof path !== "string" || path === "")
    throw new Error("the file root response names no path");
  return path;
}
