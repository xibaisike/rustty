/**
 * NotebookProvider (change add-agent-notebook-mvp, task 5.2).
 *
 * Ownership shape (skill react-mvc-component): PER-MOUNT instances — every
 * NotebookView mount owns one NotebookModel + NotebookController (multi-
 * instance notebook surfaces in task 10 each get independent state), handed
 * down through context. Notebook state lives OUTSIDE React (design D8): the
 * provider only holds the instance reference, so even a keep-alive failure
 * cannot lose run state while the instance is alive.
 *
 * NotebookContextProvider takes a pre-built controller (tests, stories, and
 * the task 7.2 dev harness compose model+controller+channel themselves);
 * NotebookProvider is the convenience composition root building them from
 * the injected transport pieces.
 *
 * UI STATE: one NotebookUIState per mount (tab selection + block collapse,
 * UIUX.md §2.4). It is deliberately NOT part of the document snapshot — see
 * models/NotebookUIState.ts — but it rides this same context so the outline
 * rail and the run tab strip share one truth.
 */
import * as React from "react";

import type { EngineAdapter } from "../engines/types";
import {
  type NotebookConfigState,
  NotebookModel,
} from "../models/NotebookModel";
import { NotebookUIState } from "../models/NotebookUIState";
import type { RawByteSidecar } from "../persist/sidecar";
import type { WorkspaceFilePort } from "../workspace/fileTree";
import { NotebookController, type RunChannelPort } from "./NotebookController";
import type { RunReplayController } from "./runReplay";
import {
  type NotebookControllerApi,
  useNotebookController,
} from "./useNotebookController";

export interface NotebookContextValue {
  controller: NotebookController;
  /** Run-history replay (change add-notebook-run-history); absent = unwired. */
  replay?: RunReplayController;
  /** Workspace file listing for the prompt's `@` menu; absent = cells only. */
  workspaceFiles?: WorkspaceFilePort;
  /** View-local UI state (selected run tab, collapsed output block). */
  ui: NotebookUIState;
}

const NotebookContext = React.createContext<NotebookContextValue | null>(null);

export interface NotebookContextProviderProps {
  controller: NotebookController;
  /** Optional run-replay controller (storage/docPath-bound composition). */
  replay?: RunReplayController;
  /** Optional workspace listing port (chat-cell `@` menu file tree). */
  workspaceFiles?: WorkspaceFilePort;
  children: React.ReactNode;
}

/** Provides an externally composed controller (tests/stories/dev harness). */
export function NotebookContextProvider({
  controller,
  replay,
  workspaceFiles,
  children,
}: NotebookContextProviderProps) {
  const [ui] = React.useState(() => new NotebookUIState());
  const value = React.useMemo(
    () => ({ controller, replay, workspaceFiles, ui }),
    [controller, replay, workspaceFiles, ui],
  );
  return (
    <NotebookContext.Provider value={value}>
      {children}
    </NotebookContext.Provider>
  );
}

export interface NotebookProviderProps {
  channel: RunChannelPort;
  createAdapter?: (engine: string) => EngineAdapter;
  createSidecar?: (runId: string) => RawByteSidecar;
  initialConfig?: Partial<NotebookConfigState>;
  /** Engine names offered by the per-cell selector (server registry names). */
  engines?: string[];
  /** Optional workspace listing port (chat-cell `@` menu file tree). */
  workspaceFiles?: WorkspaceFilePort;
  /**
   * Enabled skill ids for this device (change add-settings-dialog-sections):
   * a getter, so the composition root can read the live settings store.
   */
  getEnabledSkills?: () => readonly string[];
  children: React.ReactNode;
}

/** Composition root: builds one model+controller per mount. */
export function NotebookProvider({
  channel,
  createAdapter,
  createSidecar,
  initialConfig,
  engines,
  workspaceFiles,
  getEnabledSkills,
  children,
}: NotebookProviderProps) {
  const [controller] = React.useState(
    () =>
      new NotebookController({
        model: new NotebookModel({ initialConfig, engines }),
        channel,
        createAdapter,
        createSidecar,
        getEnabledSkills,
      }),
  );
  const [ui] = React.useState(() => new NotebookUIState());
  // The convenience root has no storage/docPath: replay stays unwired here
  // (compose NotebookContextProvider with a RunReplayController for it).
  const value = React.useMemo(
    () => ({ controller, workspaceFiles, ui }),
    [controller, workspaceFiles, ui],
  );
  return (
    <NotebookContext.Provider value={value}>
      {children}
    </NotebookContext.Provider>
  );
}

/** The mounted notebook's controller (throws outside a provider). */
export function useNotebookControllerInstance(): NotebookController {
  const value = React.useContext(NotebookContext);
  if (!value) {
    throw new Error(
      "useNotebookControllerInstance must be used inside <NotebookProvider> / <NotebookContextProvider>",
    );
  }
  return value.controller;
}

/** The mounted notebook's context pair (throws outside a provider). */
export function useNotebookContextValue(): NotebookContextValue {
  const value = React.useContext(NotebookContext);
  if (!value) {
    throw new Error(
      "useNotebookContextValue must be used inside <NotebookProvider> / <NotebookContextProvider>",
    );
  }
  return value;
}

/** Optional workspace file listing for the `@` menu (undefined = cells only). */
export function useWorkspaceFiles(): WorkspaceFilePort | undefined {
  return useNotebookContextValue().workspaceFiles;
}

/** The one hook views use: snapshot + memoized actions. */
export function useNotebook(): NotebookControllerApi {
  const { controller, replay } = useNotebookContextValue();
  return useNotebookController(controller, replay);
}

/**
 * View-local notebook UI state (tab selection, output-block collapse).
 * Separate from useNotebook so a tab click never re-renders run internals
 * or touches the document snapshot.
 */
export function useNotebookUI(): {
  selectedRunByCell: Record<string, string>;
  collapsedByCell: Record<string, boolean>;
  selectRun: (cellId: string, runId: string | undefined) => void;
  forgetRun: (cellId: string, runId: string) => void;
  setCollapsed: (cellId: string, collapsed: boolean) => void;
  isCollapsed: (cellId: string) => boolean;
} {
  const { ui } = useNotebookContextValue();
  const snapshot = React.useSyncExternalStore(
    ui.subscribe,
    ui.getSnapshot,
    ui.getSnapshot,
  );
  return React.useMemo(
    () => ({
      selectedRunByCell: snapshot.selectedRunByCell,
      collapsedByCell: snapshot.collapsedByCell,
      selectRun: (cellId: string, runId: string | undefined) =>
        ui.selectRun(cellId, runId),
      forgetRun: (cellId: string, runId: string) => ui.forgetRun(cellId, runId),
      setCollapsed: (cellId: string, collapsed: boolean) =>
        ui.setCollapsed(cellId, collapsed),
      isCollapsed: (cellId: string) =>
        snapshot.collapsedByCell[cellId] === true,
    }),
    [snapshot, ui],
  );
}
