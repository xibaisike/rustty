// Persistence barrel (change add-agent-notebook-mvp).
// 3.3: raw-byte sidecar (verbatim append + persisted length + bounded-debounce
// flush). 8.1: docCodec (NotebookDoc <-> notebook.md + sidecar placement) and
// the FileStorage port (in-memory + workspace-file-API binding). 8.2: the
// pagehide force-flush policy for tracked sidecars.
export * from "./sidecar";
export * from "./docCodec";
export * from "./fileStorage";
export * from "./flushPolicy";
export * from "./runFileLoader";
