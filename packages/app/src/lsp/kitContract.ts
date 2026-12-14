// Compile-time check that the app's structural seam (`kitTypes.ts`) still
// matches the real `@ttyx/ui-kit/monaco` LSP export (change
// add-lsp-editor-integration, tasks 4.4/5.3). Type-only: no runtime import.
//
// The app keeps a local structural mirror so the session manager and its
// mock-socket tests never load the kit's monaco runtime. This file makes a kit
// drift (renamed field, changed option shape) a typecheck failure here instead
// of a silent runtime mismatch.

import type {
  LspClient as KitClient,
  LspDocumentBinding as KitDocumentBinding,
  LspDocumentSymbol as KitDocumentSymbol,
  LspInitializeOptions as KitInitializeOptions,
  LspServerMessage as KitServerMessage,
  LspTransport as KitTransport,
} from "@ttyx/ui-kit/monaco";

import type {
  LspClient,
  LspDocumentBinding,
  LspDocumentSymbol,
  LspInitializeOptions,
  LspServerMessage,
  LspTransport,
} from "./kitTypes";

/** `Real` must satisfy the app seam (`true`), otherwise the property is `never`. */
type Satisfies<Real, Seam> = Real extends Seam ? true : never;

/**
 * If the kit export stops matching the seam these members become `never`, so
 * assigning `true` below fails to typecheck.
 */
interface KitMatchesAppSeam {
  client: Satisfies<KitClient, LspClient>;
  transport: Satisfies<KitTransport, LspTransport>;
  initializeOptions: Satisfies<KitInitializeOptions, LspInitializeOptions>;
  documentBinding: Satisfies<KitDocumentBinding, LspDocumentBinding>;
  documentSymbol: Satisfies<KitDocumentSymbol, LspDocumentSymbol>;
  serverMessage: Satisfies<KitServerMessage, LspServerMessage>;
}

const kitMatchesAppSeam: KitMatchesAppSeam = {
  client: true,
  transport: true,
  initializeOptions: true,
  documentBinding: true,
  documentSymbol: true,
  serverMessage: true,
};

/** Exported so the check is part of the module graph, not dead code. */
export const KIT_LSP_CONTRACT_OK: boolean = kitMatchesAppSeam.client;
