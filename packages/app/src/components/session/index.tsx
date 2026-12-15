import type { ITerminalOptions } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { VscFiles } from "react-icons/vsc";
import { installActiveSessionSync } from "../../dock/activeSessionSync";
import { setAppConfig } from "../../dock/appConfig";
import { DockShell } from "../../dock/components/shell/DockShell";
import { registerPaneContentFactories } from "../../dock/components/surface/paneContent";
import { registerSidebarPanel } from "../../dock/surface/SidebarRegistry";
import {
  DIFF_SURFACE_ID,
  EDITOR_SURFACE_ID,
  NOTEBOOK_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../../dock/surface/surfaceInstances";
import {
  fetchSessionNames,
  restoreWorkspace,
} from "../../dock/surface/workspaceRestore";
import { installGlobalChords } from "../../hotkeys/globalChords";
import { FileExplorerPanel } from "../filesystem/FileExplorerPanel";
import { FileSearchPanel } from "../filesystem/FileSearchPanel";
import { registerGitPanel } from "../git/registerGitPanel";
import {
  DiffSurfaceIcon,
  EditorSurfaceIcon,
  FileExplorerIcon,
  FileSearchIcon,
  NotebookSurfaceIcon,
  SessionsIcon,
  TerminalSurfaceIcon,
} from "../icons";
import { registerInfoPanel } from "../info/registerInfoPanel";
import { registerProcessPortSections } from "../info/registerProcessPortSections";
import { registerSnapshotsSection } from "../info/registerSnapshotsSection";
import type { ClientOptions, FlowControl } from "../terminal/xterm";
import { registerExtPanels } from "../vscode/registerExtPanels";
import { SessionListPanel } from "./SessionListPanel";

interface Props {
  wsBase: string;
  tokenUrl: string;
  clientOptions: ClientOptions;
  termOptions: ITerminalOptions;
  flowControl: FlowControl;
}

/** Register the shell's default panels with their placement: navigation
 * (`sessions`) in the session sidebar, inspection surfaces (`info`, `files`,
 * `search`, `git`) defaulting to the right zone — info first, so it is the
 * right zone's default surface. Safe to call again — the registry's
 * duplicate-id guard ignores repeats. */
export function registerDefaultSidebarPanels(config: {
  wsBase: string;
  tokenUrl: string;
  clientOptions: ClientOptions;
  termOptions: ITerminalOptions;
  flowControl: FlowControl;
}): void {
  registerSidebarPanel({
    id: "sessions",
    icon: <SessionsIcon />,
    label: "Sessions",
    content: () => <SessionListPanel config={config} />,
    position: "left",
  });

  registerInfoPanel();
  registerProcessPortSections();
  registerSnapshotsSection();

  registerSidebarPanel({
    id: "files",
    icon: <VscFiles />,
    label: "Files",
    description: "Browse and open workspace files.",
    content: () => <FileExplorerPanel />,
  });
  registerSidebarPanel({
    id: "search",
    icon: <FileSearchIcon />,
    label: "Search",
    description: "Search workspace file contents and file names.",
    content: () => <FileSearchPanel />,
  });
  registerGitPanel();
  registerExtPanels();

  // The multi-instance surfaces (stage 3): registered so zones can title
  // them and the rail can list them, but their content is content-driven —
  // panes for their live instances, and rail entries only while one exists.
  registerSidebarPanel({
    id: EDITOR_SURFACE_ID,
    icon: <EditorSurfaceIcon />,
    label: "Editor",
    description: "Open files, as tabs.",
    content: () => null,
  });
  registerSidebarPanel({
    id: DIFF_SURFACE_ID,
    icon: <DiffSurfaceIcon />,
    label: "Diff",
    description: "File diffs, as tabs.",
    content: () => null,
  });
  registerSidebarPanel({
    id: TERMINAL_SURFACE_ID,
    icon: <TerminalSurfaceIcon />,
    label: "Terminals",
    description: "Terminal sessions moved out of the center.",
    content: () => null,
  });
  registerSidebarPanel({
    id: NOTEBOOK_SURFACE_ID,
    icon: <NotebookSurfaceIcon />,
    label: "Notebooks",
    description: "Agent notebooks, as tabs.",
    content: () => null,
  });
}

export function SessionLayout({
  wsBase,
  tokenUrl,
  clientOptions,
  termOptions,
  flowControl,
}: Props) {
  const config = { wsBase, tokenUrl, clientOptions, termOptions, flowControl };

  // Run side-effects only once (module-level singletons — safe to call again,
  // but a guard prevents spurious console.warn from the duplicate-id check).
  const bootstrapped = useRef(false);
  if (!bootstrapped.current) {
    bootstrapped.current = true;
    setAppConfig(config);
    registerPaneContentFactories(config);
    registerDefaultSidebarPanels(config);
    // The active session follows the terminal tab the user activates, from
    // whatever control activated it (a center tab, a zone tab, the rail, a
    // restore) — the rail panels read the same identity.
    installActiveSessionSync();
    // App-level chords (workspace search view, command palette) — idempotent.
    installGlobalChords();
  }

  // Restore the persisted workspace against the server's live sessions
  // once per boot: dead ids drop, the surviving arrangement reattaches.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    void restoreWorkspace(fetchSessionNames);
  }, []);

  return <DockShell />;
}
