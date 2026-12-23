export type { ExtensionHostBootstrap, ExtensionHostBootstrapOptions, ExtensionHostState, HostConfiguration, HostFailure } from "./bootstrap.js";
export { createExtensionHostBootstrap } from "./bootstrap.js";
export { confineEditorPort } from "./editor-port.js";
export type { FolderInput } from "./folders.js";
export { authorFolders, fetchFileRoot, folderUri } from "./folders.js";
export type { ExtensionHostPartition, UnhostedExtension } from "./partition.js";
export { HOST_KINDS, hostedKinds, partitionExtensions } from "./partition.js";
export type { ExtensionScan } from "./scan.js";
export { fetchExtensionScan, operatorInstalled } from "./scan.js";
export type {
  ExtensionHostPorts,
  HostApplication,
  HostSessionHandle,
  HostSessionOptions,
  HostTransports,
  ScanMismatch,
} from "./session.js";
export { compareScans, startHostSession } from "./session.js";
