import type { UriComponents } from "../uri.js";

/** The workbench modes the runtime declares. */
export const WorkbenchMode = { Editor: 1, Agents: 2 } as const;

export interface WorkspaceFolder {
  readonly uri: UriComponents;
  readonly name: string;
  readonly index: number;
}

/**
 * What the runtime reads from `initData.workspace` and from the workspace it is
 * handed by `$initializeWorkspace`: the call needs the folders, and the
 * initialization data carries the mode.
 */
export interface WorkspaceData {
  readonly id: string;
  readonly name: string;
  readonly folders: readonly WorkspaceFolder[];
  readonly configuration: UriComponents | null;
  readonly transient: boolean;
  readonly isUntitled: boolean;
  readonly mode: number;
}

export interface WorkspaceInput {
  readonly id: string;
  readonly name: string;
  readonly folders?: readonly WorkspaceFolder[];
  readonly configuration?: UriComponents | null;
  readonly transient?: boolean;
  readonly isUntitled?: boolean;
  readonly mode?: number;
}

export function authorWorkspaceData(input: WorkspaceInput): WorkspaceData {
  return {
    id: input.id,
    name: input.name,
    folders: input.folders ?? [],
    configuration: input.configuration ?? null,
    transient: input.transient ?? false,
    isUntitled: input.isUntitled ?? false,
    mode: input.mode ?? WorkbenchMode.Editor,
  };
}
