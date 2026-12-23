import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../../uri.js";
import { pathForWorkspaceUri } from "../../workspace-path.js";
import { argsOf, listOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { WorkspacePort } from "./port.js";

export interface WorkspaceServicesOptions {
  /** ttyx's own view of the workspace, over workspace-relative paths. */
  readonly port: WorkspacePort;
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
}

export interface WorkspaceServices {
  /** The handlers to implement the workspace's main-thread service with. */
  readonly handlers: {
    readonly MainThreadWorkspace: Record<string, ServiceHandler>;
  };
}

/**
 * `MainThreadWorkspace`: what an extension asks the workspace about itself.
 * Only `$checkExists` is implemented — the call a `workspaceContains:` glob
 * activation event makes, which resolves to whether the workspace holds a file
 * the event names. A folder the host was not initialized with is not a place
 * ttyx can look, so it answers nothing rather than refusing the whole call;
 * every other method of the service is left to the unsupported policy.
 */
export function createWorkspaceServices({
  port,
  root,
}: WorkspaceServicesOptions): WorkspaceServices {
  return {
    handlers: {
      MainThreadWorkspace: {
        $checkExists: (_method, args) => {
          const [folders, includes] = argsOf(args);
          const paths: string[] = [];
          for (const folder of listOf(folders)) {
            const record = asObject(folder);
            if (!record || typeof record.scheme !== "string") continue;
            const path = pathForWorkspaceUri(
              root,
              record as unknown as UriComponents,
            );
            if (path !== null) paths.push(path);
          }
          const patterns = listOf(includes).filter(
            (pattern): pattern is string => typeof pattern === "string",
          );
          if (paths.length === 0 || patterns.length === 0) return false;
          return port.checkExists(paths, patterns);
        },
      },
    },
  };
}
