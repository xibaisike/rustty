export type {
  ConfigurationInitData,
  ConfigurationInitInput,
  ConfigurationModel,
  ConfigurationOverride,
  ConfigurationValues,
} from "./configuration.js";
export {
  authorConfigurationInit,
  configurationModel,
  contributedDefaults,
  emptyConfigurationModel,
} from "./configuration.js";
export type {
  DocumentData,
  DocumentsAndEditorsDelta,
  DocumentsDeltaInput,
  RangeData,
  SelectionData,
  TextEditorData,
} from "./documents.js";
export { authorDocumentsDelta } from "./documents.js";
export type {
  HostEnvironment,
  InitData,
  InitDataEnvironment,
  InitDataInput,
  RemoteData,
  TelemetryInfo,
} from "./init-data.js";
export { authorInitData, UiKind } from "./init-data.js";
export type { InitializeExtensionHostOptions } from "./initialize.js";
export { initializeExtensionHost } from "./initialize.js";
export type { PerformanceMark } from "./performance-marks.js";
export {
  PerformanceMarks,
  performanceMarksHandler,
} from "./performance-marks.js";
export type {
  WorkspaceData,
  WorkspaceFolder,
  WorkspaceInput,
} from "./workspace.js";
export { authorWorkspaceData, WorkbenchMode } from "./workspace.js";
