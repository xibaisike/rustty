/**
 * The file-open seam (design D4): resolve the configured editor for a
 * workspace path, then open the right surface in the requested host (or the
 * configured default). `openSurface` stays surface-agnostic; tree and search
 * both call this instead of choosing Monaco themselves.
 */

import { type RevealPosition, requestReveal } from "../files/revealIntent";
import { resolveEditor } from "../files/routing";
import { getFileRouting } from "../files/store";
import { isVscodeUserSettingsPath } from "../utils/vscodeUserSettings";
import { openSurface } from "./controller/SurfaceZonesController";
import { openVimFile } from "./sessionActions";
import {
  EDITOR_SURFACE_ID,
  NOTEBOOK_SURFACE_ID,
} from "./surface/surfaceInstances";
import type { PaneHost } from "./zone/zoneHosts";

export interface OpenFileOptions {
  /** Override the configured default open area for this call. */
  home?: PaneHost;
  /**
   * Position intent for text editors (add-workspace-content-search, design
   * D5): store a pending reveal for `path` so the Monaco-backed editor
   * scrolls to it on load; alternate editors ignore it.
   */
  reveal?: RevealPosition;
}

/**
 * Open `path` with its configured editor. Monaco and notebook opens are
 * synchronous; vim creates a session, so its failure is logged and reported
 * by the surface that requested it.
 */
export function openFile(path: string, options?: OpenFileOptions): void {
  const { rules, defaultArea } = getFileRouting();
  // An explicit caller choice wins; otherwise the configured default area
  // (a dock zone, the center, or the floating zone).
  const home = options?.home ?? defaultArea;
  // The VS Code user settings file is server-side, so only the in-page editor
  // can load and save it.
  const editor = isVscodeUserSettingsPath(path)
    ? "monaco"
    : resolveEditor(path, rules);
  if (options?.reveal && editor === "monaco") {
    requestReveal(path, options.reveal);
  }
  switch (editor) {
    case "vim":
      void openVimFile(path, home);
      break;
    case "notebook":
      openSurface(NOTEBOOK_SURFACE_ID, path, { home });
      break;
    default:
      openSurface(EDITOR_SURFACE_ID, path, { home });
  }
}
