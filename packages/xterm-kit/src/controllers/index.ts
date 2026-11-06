// Notebook controller barrel (change add-agent-notebook-mvp, task 4.3).
// NotebookController: run orchestration + the canonical RunChannelPort seam
// (lead's convergence ruling executed in task-4 step 0: runtime/types.ts now
// re-exports RunByteSink/RunHandle/RunChannelPort from here — one
// declaration set, so the shared src/index.ts barrel has no TS2308 and the
// earlier disambiguation stopgap is reverted to full re-export).
// MockRunChannel: scriptable port implementation for tests/storybook.
// NotebookProvider/useNotebookController: the React bridge + per-mount
// ownership (task 5.2).
// notebookDocMapping/NotebookPersistence/runRecovery: task 8.1 doc open/save
// wiring + task 8.3 interrupted-run recovery planner.
export * from "./NotebookController";
export * from "./MockRunChannel";
export * from "./useNotebookController";
export * from "./NotebookProvider";
export * from "./notebookDocMapping";
export * from "./NotebookPersistence";
export * from "./runRecovery";
export * from "./runReplay";
