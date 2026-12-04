import { useMemo, useSyncExternalStore } from "react";
import { activateSidebarPanel } from "../dock/sidebarActions";
import { onGlobalChord } from "../hotkeys/globalChords";
import { WorkspaceSearchModel } from "../models/WorkspaceSearchModel";

/**
 * Controller — the only module importing both the WorkspaceSearchModel and
 * React. It owns the ownership shape, subscribes the panel view, and hands
 * out bound actions.
 *
 * Ownership: one lazily created, app-wide singleton (design D5). The result
 * list must stay alive while the user opens match after match across
 * surfaces, and panel state must survive zone unmounts — both are shared-
 * state requirements, so the model follows the SurfaceZonesController shape:
 * created lazily, never at module load, so importing this module does not
 * issue requests. One workspace search panel exists at a time, so no
 * per-entity keying is needed.
 */
let sharedModel: WorkspaceSearchModel | undefined;

function getSharedWorkspaceSearchModel(): WorkspaceSearchModel {
  sharedModel ??= new WorkspaceSearchModel();
  return sharedModel;
}

/**
 * search.focus global chord (Ctrl+Shift+F / Cmd+Shift+F, design D6). The
 * subscription lives at module level because FileSearchPanel is imported
 * eagerly at app start by components/session/index.tsx, so this module's
 * top-level side effects run exactly once per bundle — the listener is
 * installed app-wide whether or not the panel is currently mounted, which is
 * precisely what lets the chord fire from any surface. Firing activates the
 * search surface and sets the model's focus-request flag; the mounted panel
 * focuses its query field (and clears the flag) when it next renders.
 */
onGlobalChord("search.focus", () => {
  activateSidebarPanel("right", "search");
  getSharedWorkspaceSearchModel().requestQueryFocus();
});

export function useWorkspaceSearchController() {
  const model = getSharedWorkspaceSearchModel();

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      setMode: model.setMode.bind(model),
      clearFocusRequest: model.clearFocusRequest.bind(model),
      setContentQuery: model.setContentQuery.bind(model),
      toggleMatchCase: model.toggleMatchCase.bind(model),
      toggleWholeWord: model.toggleWholeWord.bind(model),
      toggleRegex: model.toggleRegex.bind(model),
      setContentInclude: model.setContentInclude.bind(model),
      setContentExclude: model.setContentExclude.bind(model),
      refreshContentSearch: model.refreshContentSearch.bind(model),
      loadMoreContent: model.loadMoreContent.bind(model),
      toggleGroup: model.toggleGroup.bind(model),
      setReplaceExpanded: model.setReplaceExpanded.bind(model),
      setReplaceText: model.setReplaceText.bind(model),
      toggleMatchSelected: model.toggleMatchSelected.bind(model),
      toggleGroupSelected: model.toggleGroupSelected.bind(model),
      replaceInFile: model.replaceInFile.bind(model),
      replaceAll: model.replaceAll.bind(model),
      setFilenameName: model.setFilenameName.bind(model),
      setFilenameScope: model.setFilenameScope.bind(model),
      setFilenameInclude: model.setFilenameInclude.bind(model),
      setFilenameExclude: model.setFilenameExclude.bind(model),
      refreshFilenameSearch: model.refreshFilenameSearch.bind(model),
      loadMoreFilename: model.loadMoreFilename.bind(model),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}

/**
 * Module API for non-hook call sites (the active-session cwd seam): bound
 * actions on the shared singleton, so another controller can keep the
 * filename scope in step with the shell without a React subscription. Acts
 * on the same lazy instance the panel renders.
 */
export const workspaceSearchApi = {
  /** Point the filename search scope at a workspace-relative folder (the
   * cwd seam resolves the absolute shell cwd before calling). */
  setFilenameScope: (scope: string): void =>
    getSharedWorkspaceSearchModel().setFilenameScope(scope),
};

/** Test seam: dispose the singleton; the next access re-creates it. The
 * module-level chord listener survives resets (it re-creates the model). */
export function __resetWorkspaceSearchForTests(): void {
  sharedModel?.dispose();
  sharedModel = undefined;
}
