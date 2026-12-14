// The FileEditor's window onto the LSP session layer (change
// add-lsp-editor-integration, task 7.1; design D5/D6/D7).
//
// Reactive by design: the hook subscribes to the catalog model and the
// enablement store rather than reading them once on mount, because all three
// inputs can settle after the file opens:
//  - the catalog starts loading at app start, so a file opened early must
//    attach when it becomes ready (and re-attach after a re-detect);
//  - disabling a preset must release every live editor of that preset, which
//    closes the session socket once the last handle is gone;
//  - re-enabling must acquire again;
//  - stopping a session must release its editors and keep every later open of
//    that root syntax-only until the user starts it again (add-dock-status-bar,
//    design D3).
//
// Attach condition is exactly the spec's: a catalog entry claims the path AND
// the preset is enabled AND its CLI was detected. The model's `lookup` already
// resolves that — the first claimant that is detected and enabled, in catalog
// order (add-vscode-language-facade, task 6.1) — so anything else leaves the
// editor syntax-only with no socket and no user-visible error.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { lspCatalogModel } from "../models/LspCatalogModel";
import {
  getLspEnablement,
  subscribeLspEnablement,
} from "../settings/lspEnablement";
import type { LspDocumentBinding } from "./kitTypes";
import { lspSessionManager } from "./lspSessionManager";
import type { LspDocumentHandle, LspSessionSnapshot } from "./sessionManager";

/** Screens the session map never sees: no attachment. */
const DETACHED_SNAPSHOT: LspSessionSnapshot = {
  status: "released",
  binding: null,
};

/** Bound late so the manager stays swappable and the identity stays stable. */
const subscribeSessions = (listener: () => void): (() => void) =>
  lspSessionManager.subscribeSessions(listener);

export interface LspDocumentAttachment {
  /** The live document binding; null whenever the file stays syntax-only. */
  binding: LspDocumentBinding | null;
  /** This editor's claim on the session, or null when not attached. */
  handle: LspDocumentHandle | null;
}

/**
 * Acquires and releases one editor's session claim for `path`, and follows the
 * handle's state so an exited server drops the binding (the kit editor then
 * unbinds and its markers clear).
 */
export function useLspDocument(path: string): LspDocumentAttachment {
  const catalog = useSyncExternalStore(
    lspCatalogModel.subscribe,
    lspCatalogModel.getSnapshot,
    lspCatalogModel.getSnapshot,
  );
  // The lookup reads the enablement store itself; this subscription is what
  // re-resolves the path when the user toggles an entry in Settings, so a
  // disabled claimant hands the file to the next one.
  useSyncExternalStore(
    subscribeLspEnablement,
    getLspEnablement,
    getLspEnablement,
  );
  // The snapshot subscription is what makes this hook reactive; each publish
  // re-renders and re-resolves the path against the (index-cached) model.
  // An empty catalog claims nothing, so skip the lookup entirely.
  const lookup =
    catalog.servers.length === 0 ? null : lspCatalogModel.lookup(path);

  const presetId = lookup?.presetId ?? null;
  const lspLanguageId = lookup?.lspLanguageId ?? null;
  const eligible = lookup !== null;

  // The attach path's one consultation of the stopped set. A boolean snapshot,
  // so the manager's log and attachment publishes re-render nothing until the
  // flag actually flips.
  const getStopped = useCallback(
    () =>
      presetId !== null &&
      lspSessionManager.isStoppedForDocument(presetId, path),
    [presetId, path],
  );
  const stopped = useSyncExternalStore(
    subscribeSessions,
    getStopped,
    getStopped,
  );

  // The effect re-runs only on the attach *identity*, not on every catalog
  // refresh: a Settings refetch replaces the server objects but must not tear
  // down live sessions. The latest lookup supplies the initialize options for
  // a fresh acquire.
  const lookupRef = useRef(lookup);
  useEffect(() => {
    lookupRef.current = lookup;
  }, [lookup]);

  const [handle, setHandle] = useState<LspDocumentHandle | null>(null);

  useEffect(() => {
    const current = lookupRef.current;
    if (!eligible || current === null || presetId === null || stopped) {
      setHandle(null);
      return;
    }
    const acquired = lspSessionManager.acquire({
      presetId,
      path,
      lspLanguageId: lspLanguageId ?? "",
      initializationOptions: current.server.initializationOptions,
    });
    setHandle(acquired);
    return () => {
      acquired.release();
      setHandle((existing) => (existing === acquired ? null : existing));
    };
  }, [eligible, lspLanguageId, path, presetId, stopped]);

  const subscribeBinding = useCallback(
    (listener: () => void) => handle?.subscribe(listener) ?? (() => {}),
    [handle],
  );
  const getBindingSnapshot = useCallback(
    () => handle?.getSnapshot() ?? DETACHED_SNAPSHOT,
    [handle],
  );
  const session = useSyncExternalStore(
    subscribeBinding,
    getBindingSnapshot,
    getBindingSnapshot,
  );

  return {
    binding: handle === null ? null : session.binding,
    handle,
  };
}
