// @ttyx/xterm-kit public entry (change add-agent-notebook-mvp, task 1.1).
// Shape per design D8: contract/, engines/, runtime/, models/, controllers/,
// views/, persist/. Sections light up as their tasks land:
//   contract/    cell event types + runtime guards + version   (tasks 2.2, 2.3)
//   engines/     EngineAdapter, dsh-headless, mock replay      (tasks 3.1, 3.2)
//   persist/     raw-byte sidecar, later docCodec              (tasks 3.3, 8.1)
//   runtime/     AgentChannel REST + WS client                 (task 7.1)
//   models/      NotebookModel (zustand)                       (task 4.x)
//   controllers/ NotebookController                            (task 4.3)
//   views/       NotebookView / ConfigBar / AgentCell / ...    (task 5.x)
//   terminal/    PtyTransport seam + LocalEchoPty dev mock     (WP3)
export * from "./contract/index";
export * from "./controllers/index";
export * from "./engines/index";
export * from "./models/index";
export type { RunOutputBlock as RunOutputBlockData } from "./models/outputTree";
export * from "./persist/index";
export * from "./runtime/index";
// The terminal seam is public so the app-side binding (the dock-integration
// follow-up named in add-notebook-interaction-cells) can implement
// PtyTransport against the ttyx server's session channel.
export * from "./terminal/index";
export * from "./views/index";
// Name collision (UIUX.md implementation round): models/outputTree exports the
// RunOutputBlock DATA type while views/ exports the RunOutputBlock COMPONENT.
// An explicit re-export resolves the star-export ambiguity; the model type
// stays reachable under its qualified alias.
export { RunOutputBlock } from "./views/index";
export * from "./workspace/fileTree";
