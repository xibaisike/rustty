/**
 * CommandPaletteController (add-workspace-content-search, design D7 + spec
 * section 5.5) — the composition root for the command palette: the only
 * module creating the model, wiring the real seams into it, and bridging it
 * to React.
 *
 * Ownership: one lazily created, app-wide singleton. The overlay mounts once
 * at the shell root and is reachable from every surface through the chord,
 * so the state is genuinely shared — exactly the SurfaceZonesController's
 * ownership call.
 *
 * Chord delivery: this module subscribes to `palette.open` at import time
 * (module level). DockShell imports the component transitively in every
 * layout, so the subscription exists whenever the app does; the chord bus
 * itself is installed app-wide elsewhere. Press-time focus is captured per
 * opening — the model restores it on a no-action dismissal.
 */

import { useMemo, useSyncExternalStore } from "react";
import { syncExtensionCommands } from "../commands/extensionCommands";
import {
  getSurfaceZonesState,
  hostTabs,
} from "../dock/controller/SurfaceZonesController";
import { openFile } from "../dock/fileActions";
import { EDITOR_SURFACE_ID } from "../dock/surface/surfaceInstances";
import { PANE_HOSTS } from "../dock/zone/zoneHosts";
import { onGlobalChord } from "../hotkeys/globalChords";
import { CommandPaletteModel } from "../models/CommandPaletteModel";
import { activeProjectId } from "../projects/projectsStore";
import { searchWorkspaceFiles } from "../utils/fileApi";

/** How many recent files the empty palette lists at most. */
const RECENT_FILES_LIMIT = 10;

/**
 * Recently opened files, derived from existing state only (design D7: no
 * recents store): the live editor-instance tabs across every host, most
 * recently active first, deduped. Tab ids for the editor surface are file
 * paths — the list degrades to empty wherever tabs hold other surfaces.
 */
function recentEditorFiles(): string[] {
  const state = getSurfaceZonesState();
  const seen = new Set<string>();
  const paths: string[] = [];
  const editorTabs = PANE_HOSTS.flatMap((host) => hostTabs(state, host))
    .filter((tab) => tab.surfaceId === EDITOR_SURFACE_ID)
    .sort((a, b) => b.lastActive - a.lastActive);
  for (const tab of editorTabs) {
    if (seen.has(tab.id)) continue;
    seen.add(tab.id);
    paths.push(tab.id);
    if (paths.length >= RECENT_FILES_LIMIT) break;
  }
  return paths;
}

let sharedModel: CommandPaletteModel | undefined;

/** The app-wide palette model, created on first use (import stays inert). */
export function getSharedCommandPaletteModel(): CommandPaletteModel {
  sharedModel ??= new CommandPaletteModel({
    // The palette searches the active project's workspace: the project is
    // read per request, so a switch takes effect on the next search.
    searchFiles: (name, path, opts) =>
      searchWorkspaceFiles(activeProjectId(), name, path, opts),
    openFile,
    listRecents: recentEditorFiles,
  });
  return sharedModel;
}

/** Test seam: cancel timers, drop the singleton; it re-creates on demand. */
export function __resetCommandPaletteForTests(): void {
  sharedModel?.dispose();
  sharedModel = undefined;
}

// The chord subscription lives at module level: DockShell's import of the
// palette component pulls this module in eagerly, so the chord works from
// every surface without an effect racing the first keypress.
onGlobalChord("palette.open", () => {
  getSharedCommandPaletteModel().open(document.activeElement);
});

// Same reason: extension commands join the registry as their sessions
// register them, so the palette lists them whether or not it has been opened.
syncExtensionCommands();

/** React bridge: the palette view subscribes; bound actions are stable. */
export function useCommandPaletteController() {
  const model = getSharedCommandPaletteModel();

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      setQuery: model.setQuery.bind(model),
      dismiss: model.dismiss.bind(model),
      close: model.close.bind(model),
      activate: model.activate.bind(model),
      activateHighlighted: model.activateHighlighted.bind(model),
      moveHighlight: model.moveHighlight.bind(model),
      setHighlight: model.setHighlight.bind(model),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
