// Public surface of the kit's LSP capability: a transport-agnostic client the
// app drives over its own socket. Re-exported from `@ttyx/ui-kit/monaco`.

export { LspClient } from "./client";
export type {
  LspDisposable,
  LspDocumentBinding,
  LspDocumentOptions,
  LspDocumentSymbol,
  LspInitializeOptions,
  LspPosition,
  LspRange,
  LspServerMessage,
  LspTransport,
} from "./types";
