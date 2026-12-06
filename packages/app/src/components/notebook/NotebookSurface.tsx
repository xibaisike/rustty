/**
 * NotebookSurface — one agent-notebook document as a keep-alive dock pane
 * (add-agent-notebook-mvp, task 10.1 / board task-12).
 *
 * Mounted exactly once per notebook tab by the pane layer (SurfacePanes);
 * tab switches and host moves never remount it, so the xterm-kit model, its
 * streamed output, and live run attachments survive placement changes
 * (surface-zones spec "A moved notebook keeps streaming"). The document path
 * is the instance id — the same files-API-relative path the editor uses, so
 * strip labels and the shared disambiguation rule work unchanged.
 *
 * All runtime composition lives in ./bootstrap (canonical xterm-kit task-5
 * pieces: NotebookPersistence open/auto-save, 8.3 recovery, sidecars,
 * pagehide flush). This component is a thin state machine over the loader
 * result: loading → ready | missing | invalid | error. Per the lead's
 * ruling, a plain .md that is not a notebook document lands in a graceful
 * invalid-doc state with a clear message — NEVER auto-converted; "New
 * notebook" (Files panel) is the only creation path.
 *
 * Ready-state composition (this file): the document scrolls inside an
 * ui-kit OverlayScrollbar target (kit scrollbars grammar: wrapper section +
 * `.overlay-scrollbar-target` scroller + the floating thumb beside it), and
 * NotebookDocument receives the app's runtime context as custom props —
 * `createPtyTransport` binds xterm cells to real ttyx session-channel PTYs
 * (./notebookPty) instead of the kit's local-echo development shell.
 */
import { OverlayScrollbar } from "@ttyx/ui-kit";
import { NotebookContextProvider, NotebookDocument } from "@ttyx/xterm-kit";
import * as React from "react";

import { PaneState } from "../../dock/components/surface/PaneState";
import {
  loadNotebookRuntime,
  type NotebookRuntime,
  type NotebookRuntimeResult,
} from "./bootstrap";
import { createNotebookPtyTransport } from "./notebookPty";
import { createNotebookWorkspaceFilePort } from "./notebookWorkspaceFiles";
import "./notebook.scss";

export interface NotebookSurfaceProps {
  /** Files-API-relative document path (the surface instance id). */
  path: string;
}

type SurfaceState = NotebookRuntimeResult | { status: "loading" };

export function NotebookSurface({ path }: NotebookSurfaceProps) {
  const [state, setState] = React.useState<SurfaceState>({ status: "loading" });
  /** The document scroller the OverlayScrollbar paints its thumb beside. */
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    let runtime: NotebookRuntime | null = null;
    setState({ status: "loading" });
    loadNotebookRuntime(path).then(
      (result) => {
        if (cancelled) {
          // Unmounted mid-load: don't leak the composed runtime.
          if (result.status === "ready") result.runtime.dispose();
          return;
        }
        if (result.status === "ready") runtime = result.runtime;
        setState(result);
      },
      (error: unknown) => {
        if (!cancelled) {
          setState({
            status: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      cancelled = true;
      runtime?.dispose();
    };
  }, [path]);

  // Pagehide force-save of the document (8.2 wiring, app level): the
  // sidecars ride the shared PagehideFlushPolicy; the doc auto-save gets its
  // own listener bound to the ready runtime.
  const persistence =
    state.status === "ready" ? state.runtime.persistence : null;
  const workspaceFiles = React.useMemo(
    () =>
      state.status === "ready"
        ? createNotebookWorkspaceFilePort(
            () => state.runtime.controller.model.getSnapshot().config.cwd,
          )
        : undefined,
    [state],
  );
  React.useEffect(() => {
    if (!persistence) return;
    const onPagehide = (): void => {
      void persistence.flushAutoSave().catch(() => undefined);
    };
    window.addEventListener("pagehide", onPagehide);
    return () => window.removeEventListener("pagehide", onPagehide);
  }, [persistence]);

  if (state.status === "ready") {
    // Kit scrollbars grammar (ui-kit README): the wrapper section is the
    // positioned ancestor + gutter reserver, the inner div is the scroller
    // whose native bar the target class hides, and the OverlayScrollbar
    // paints the floating thumb. The document column scrolls as a whole —
    // wide inner blocks (code, tables) keep their own horizontal overflow.
    return (
      <section
        className="notebook-surface overlay-scrollbar-wrapper"
        data-path={path}
        data-state="ready"
      >
        <div
          className="notebook-surface-scroll overlay-scrollbar-target"
          ref={scrollRef}
        >
          <NotebookContextProvider
            controller={state.runtime.controller}
            workspaceFiles={workspaceFiles}
          >
            <NotebookDocument createPtyTransport={createNotebookPtyTransport} />
          </NotebookContextProvider>
        </div>
        <OverlayScrollbar containerRef={scrollRef} disableHorizontal />
      </section>
    );
  }

  const message = describeState(state, path);
  return (
    <section
      className="notebook-surface"
      data-path={path}
      data-state={state.status}
    >
      {state.status === "loading" ? (
        <PaneState spin>{message}</PaneState>
      ) : (
        <div className="notebook-surface-state" role="alert">
          {message}
        </div>
      )}
    </section>
  );
}

function describeState(state: SurfaceState, path: string): string {
  switch (state.status) {
    case "loading":
      return "Loading notebook…";
    case "missing":
      return `No notebook document at "${path}". Create one from the Files panel with "New notebook".`;
    case "invalid":
      return `This file is not a ttyx notebook document (${state.message}). It will not be modified — open it as plain text, or create a new notebook from the Files panel.`;
    case "error":
      return `Notebook failed to load: ${state.message}`;
    default:
      return "";
  }
}
