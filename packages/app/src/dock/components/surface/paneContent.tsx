import { createElement, lazy, Suspense } from "react";
import { ServerOfflinePane } from "../../../components/server/ServerOfflinePane";
import { SessionTerminal } from "../../../components/terminal/index";
import { isServerAvailable } from "../../../server/endpoint";
import type { AppConfig } from "../../appConfig";
import { registerPaneContent } from "./SurfacePanes";

/**
 * The pane layer's content factories (design D1): the components that render
 * one instance of a multi-instance surface — a terminal session, an open
 * file, a diff. Mounted once per live instance by `SurfacePanes`.
 */

const LazyFileEditor = lazy(() =>
  import("../../../components/filesystem/FileEditor").then((module) => ({
    default: module.FileEditor,
  })),
);

const LazyGitDiffViewer = lazy(() =>
  import("../../../components/git/GitDiffViewer").then((module) => ({
    default: module.GitDiffViewer,
  })),
);

const LazyNotebookSurface = lazy(() =>
  import("../../../components/notebook/NotebookSurface").then((module) => ({
    default: module.NotebookSurface,
  })),
);

export function registerPaneContentFactories(config: AppConfig): void {
  registerPaneContent("terminal", (id) =>
    isServerAvailable()
      ? createElement(SessionTerminal, {
          id: `terminal-${id}`,
          sessionId: id,
          wsUrl: `${config.wsBase}?pid=${encodeURIComponent(id)}`,
          tokenUrl: config.tokenUrl,
          clientOptions: config.clientOptions,
          termOptions: config.termOptions,
          flowControl: config.flowControl,
        })
      : // Restored tabs from the persisted layout: no server, so no socket —
        // the pane explains where to start it instead of reconnecting forever.
        createElement(ServerOfflinePane),
  );

  registerPaneContent("editor", (path) =>
    createElement(
      Suspense,
      {
        fallback: createElement(
          "div",
          { className: "file-editor-state" },
          "Loading editor…",
        ),
      },
      createElement(LazyFileEditor, { path }),
    ),
  );

  registerPaneContent("diff", (contentId) =>
    createElement(
      Suspense,
      {
        fallback: createElement(
          "div",
          { className: "m-3 typography-micro italic text-muted-foreground" },
          "Loading diff…",
        ),
      },
      createElement(LazyGitDiffViewer, { contentId }),
    ),
  );

  // Agent notebooks (add-agent-notebook-mvp): one mounted document per tab,
  // keep-alive like every other instance pane — a moved or backgrounded
  // notebook keeps its cell document, streamed output, and live run
  // attachments (surface-zones spec).
  registerPaneContent("notebook", (path) =>
    createElement(
      Suspense,
      {
        fallback: createElement(
          "div",
          { className: "notebook-surface-state" },
          "Loading notebook…",
        ),
      },
      createElement(LazyNotebookSurface, { path }),
    ),
  );
}
