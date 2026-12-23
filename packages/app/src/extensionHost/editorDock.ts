/**
 * The app's dock behind the extension host's editor port (change
 * add-browser-extension-host, task 6.1): the file-open seam decides which
 * editor a path gets, and showing or hiding an editor is the editor surface's
 * own tab.
 */

import {
  activateInstance,
  closeInstance,
} from "../dock/controller/SurfaceZonesController";
import { openFile } from "../dock/fileActions";
import { EDITOR_SURFACE_ID } from "../dock/surface/surfaceInstances";
import type { EditorDock } from "./editorPort";

export const appEditorDock: EditorDock = {
  open: (path) => openFile(path),
  show: (path) => activateInstance(EDITOR_SURFACE_ID, path),
  hide: (path) => closeInstance(EDITOR_SURFACE_ID, path),
};
