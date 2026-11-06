// Feeds a session's document symbols into the kit editor's breadcrumb trail
// (change add-lsp-editor-integration, task 7.3; file-explorer spec
// "Document symbols feed the editor breadcrumbs").
//
// The kit's breadcrumbs speak `MonacoBreadcrumbSymbol` ids; the session
// binding speaks index paths into the LSP symbol tree. The mapping is:
//   - an id is the path of child indices from the root, joined with "."
//     (`"0.2.1"`), which is stable as long as the server's tree order is;
//   - the active trail is every prefix id of the cursor's index path, because
//     the breadcrumb component walks ids level by level;
//   - navigation parses the id back to indices and asks the binding to reveal
//     that symbol.
//
// Everything is defensive: documents without a binding contribute no props
// (today's behavior), a failed symbol request leaves the trail empty, and a
// result that arrives after unmount or after the binding changed is dropped.

import type { MonacoBreadcrumbSymbol } from "@ttyx/ui-kit/monaco";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  LspDisposable,
  LspDocumentBinding,
  LspDocumentSymbol,
} from "./kitTypes";

/** The three breadcrumb props the FileEditor forwards to `CodeEditor`. */
export interface LspSymbolProps {
  symbols?: readonly MonacoBreadcrumbSymbol[];
  activeSymbolIds?: readonly string[];
  onSymbolNavigate?: (id: string) => void;
}

const NO_SYMBOLS: LspSymbolProps = {
  symbols: undefined,
  activeSymbolIds: undefined,
  onSymbolNavigate: undefined,
};

/** Maps the LSP symbol tree to the kit's breadcrumb tree, iding by indices. */
export function mapDocumentSymbols(
  nodes: readonly LspDocumentSymbol[],
  prefix = "",
): MonacoBreadcrumbSymbol[] {
  return nodes.map((node, index) => {
    const id = prefix === "" ? String(index) : `${prefix}.${index}`;
    const children =
      node.children && node.children.length > 0
        ? mapDocumentSymbols(node.children, id)
        : undefined;
    return children
      ? { id, name: node.name, children }
      : { id, name: node.name };
  });
}

/** Every prefix id of a cursor symbol path, root first (`["0","0.2"]`). */
export function symbolTrailIds(path: readonly number[]): string[] {
  return path.map((_, index) => path.slice(0, index + 1).join("."));
}

/** Parses a breadcrumb symbol id back to its index path, or null if malformed. */
export function parseSymbolId(id: string): number[] | null {
  if (id.length === 0) return null;
  const path: number[] = [];
  for (const part of id.split(".")) {
    if (!/^\d+$/.test(part)) return null;
    path.push(Number(part));
  }
  return path;
}

/**
 * Requests the bound document's symbols and tracks the cursor's enclosing
 * symbol. Re-runs when the binding changes (new document, re-attached
 * session) and on unmount disposes the cursor subscription.
 */
export function useLspDocumentSymbols(
  binding: LspDocumentBinding | null,
): LspSymbolProps {
  const [symbols, setSymbols] = useState<
    readonly MonacoBreadcrumbSymbol[] | undefined
  >(undefined);
  const [activeSymbolIds, setActiveSymbolIds] = useState<
    readonly string[] | undefined
  >(undefined);

  // Navigation reads the latest binding; the effect keeps the ref current
  // without mutating refs during render.
  const bindingRef = useRef(binding);
  useEffect(() => {
    bindingRef.current = binding;
  }, [binding]);

  useEffect(() => {
    setSymbols(undefined);
    setActiveSymbolIds(undefined);
    if (binding === null) return;

    let cancelled = false;
    let subscription: LspDisposable | null = null;
    try {
      subscription = binding.onCursorSymbolChange((path) => {
        if (cancelled) return;
        setActiveSymbolIds(symbolTrailIds(path));
      });
    } catch {
      // A binding that cannot track the cursor still contributes symbols.
    }

    let request: Promise<LspDocumentSymbol[]>;
    try {
      request = Promise.resolve(binding.documentSymbols());
    } catch {
      return () => {
        cancelled = true;
        subscription?.dispose();
      };
    }
    request.then(
      (tree) => {
        if (!cancelled) setSymbols(mapDocumentSymbols(tree));
      },
      () => {
        if (!cancelled) setSymbols(undefined);
      },
    );

    return () => {
      cancelled = true;
      subscription?.dispose();
    };
  }, [binding]);

  const onSymbolNavigate = useCallback((id: string) => {
    const target = bindingRef.current;
    if (target === null) return;
    const path = parseSymbolId(id);
    if (path === null) return;
    try {
      target.revealSymbol(path);
    } catch {
      // Revealing is best-effort navigation, never a render failure.
    }
  }, []);

  if (binding === null) return NO_SYMBOLS;
  return { symbols, activeSymbolIds, onSymbolNavigate };
}
