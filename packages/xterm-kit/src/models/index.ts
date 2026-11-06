// Notebook model barrel (change add-agent-notebook-mvp, task 4.1).
// outputTree: pure block/header-tree/markdown derivation. NotebookModel: the
// zustand-backed state container (house MVC model; React never touches it).
// outline: the cell → run → header-tree map for the OutlinePanel (UIUX.md §5.6).
// runTabs: pure projection of a cell's runs into tab meta (UIUX.md §2.4).
// NotebookUIState: view-local tab selection / block collapse (never persisted).
export * from "./Mention";
export * from "./NotebookModel";
export * from "./NotebookUIState";
export * from "./outline";
export * from "./outputTree";
export * from "./runTabs";
