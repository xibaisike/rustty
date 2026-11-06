/**
 * useNotebookController (change add-agent-notebook-mvp, task 5.2).
 *
 * The house MVC bridge (skill react-mvc-component): subscribes the
 * NotebookModel's zustand store with useSyncExternalStore and returns the
 * snapshot spread together with memoized actions bound to the controller /
 * model instances. Views consume this single object and never instantiate
 * or import the Model directly.
 */
import { useMemo, useSyncExternalStore } from "react";

import type { PermissionDecision } from "../contract/index";
import type { NotebookController } from "./NotebookController";
import type { RunReplayController } from "./runReplay";

export function useNotebookController(
  controller: NotebookController,
  replay?: RunReplayController,
) {
  const model = controller.model;
  // Third argument = server snapshot (skill rule: omitting it breaks hydration).
  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      // run orchestration (controller)
      runCell: (cellId: string): Promise<string> => controller.runCell(cellId),
      summarizeCellTitle: (cellId: string): Promise<string> =>
        controller.summarizeCellTitle(cellId),
      cancelRun: (cellId: string): Promise<void> =>
        controller.cancelRun(cellId),
      composePrompt: (cellId: string): string =>
        controller.composePrompt(cellId),
      answerQuestion: (
        cellId: string,
        questionId: string,
        answer: string,
      ): Promise<void> => controller.answerQuestion(cellId, questionId, answer),
      resolvePermission: (
        cellId: string,
        requestId: string,
        decision: PermissionDecision,
      ): Promise<void> =>
        controller.resolvePermission(cellId, requestId, decision),
      // run history (change add-notebook-run-history): file-first deletion
      // through the controller; replay through the replay controller (present
      // iff the composition root wired storage + docPath).
      deleteRun: (cellId: string, runId: string): Promise<void> =>
        controller.deleteRun(cellId, runId),
      replayAvailable: replay !== undefined,
      openRunReplay: (
        cellId: string,
        entryPath: string,
      ): Promise<string | undefined> => {
        if (replay === undefined) {
          return Promise.reject(
            new Error("run replay is not wired (no RunReplayController)"),
          );
        }
        return replay.openReplay(cellId, entryPath);
      },
      skipRunReplay: (replayId: string): void => replay?.skipReplay(replayId),
      closeRunReplay: (replayId: string): void => replay?.closeReplay(replayId),
      // cell management (controller passthroughs keep views controller-only)
      insertCell: controller.insertCell.bind(controller),
      deleteCell: (cellId: string): void => controller.deleteCell(cellId),
      moveCell: (cellId: string, toIndex: number): void =>
        controller.moveCell(cellId, toIndex),
      // pure model state edits (wrapped: model methods are prototype methods,
      // detaching them would lose `this` — skill breakage table)
      setCellPrompt: (cellId: string, prompt: string): void =>
        model.setCellPrompt(cellId, prompt),
      setCellEngine: (cellId: string, engine: string | undefined): void =>
        model.setCellEngine(cellId, engine),
      setCellModel: (cellId: string, modelId: string | undefined): void =>
        model.setCellModel(cellId, modelId),
      setCellCwd: (cellId: string, cwd: string | undefined): void =>
        model.setCellCwd(cellId, cwd),
      setCellTitle: (cellId: string, title: string | undefined): void =>
        model.setCellTitle(cellId, title),
      setCellRefs: (cellId: string, refs: string[]): void =>
        model.setCellRefs(cellId, refs),
      setXtermTitle: (cellId: string, title: string): void =>
        model.setXtermTitle(cellId, title),
      editMarkdownCell: (cellId: string, text: string): void =>
        model.editMarkdownCell(cellId, text),
      setConfig: (patch: Parameters<typeof model.setConfig>[0]): void =>
        model.setConfig(patch),
    }),
    [controller, model, replay],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}

export type NotebookControllerApi = ReturnType<typeof useNotebookController>;
