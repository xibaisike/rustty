/**
 * New-notebook creation (add-agent-notebook-mvp, task 10.1).
 *
 * The ONLY creation path (lead ruling: plain .md files are never
 * auto-converted): writes a default empty document through the FileStorage
 * port — riding the server's create-only upload (`If-None-Match: *`, so a
 * racing creator gets a conflict instead of a clobber) and the mkdir=1
 * directory-ensure — then the caller opens it as a notebook surface.
 *
 * The default document carries the workspace cwd (option ii: `?ws=` URL
 * parameter, editable later in the ConfigBar and persisted in frontmatter)
 * and the registry's default engine name.
 */
import {
  encodeNotebookDoc,
  FileStorageError,
  NOTEBOOK_DOC_VERSION,
  type NotebookDoc,
} from "@ttyx/xterm-kit";

import { normalizeFileApiPath } from "../../utils/fileApi";
import { defaultWorkspaceCwd, ensureSharedToken, sharedFileStorage } from "./bootstrap";

const MAX_NAME_ATTEMPTS = 50;

/** Create `untitled-notebook(-n).md` under targetDir; returns its path. */
export async function createUntitledNotebook(targetDir: string): Promise<string> {
  await ensureSharedToken();
  const storage = sharedFileStorage();
  const cwd = defaultWorkspaceCwd();
  const doc: NotebookDoc = {
    version: NOTEBOOK_DOC_VERSION,
    // An unset workspace omits the field (the open path then defaults the
    // notebook's cwd to its own directory); ?ws= still wins when present.
    config: cwd !== "" ? { engine: "dsh-headless", cwd } : { engine: "dsh-headless" },
    cells: [],
  };
  const text = encodeNotebookDoc(doc);
  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
    const name = attempt === 1 ? "untitled-notebook.md" : `untitled-notebook-${attempt}.md`;
    const path = normalizeFileApiPath(targetDir ? `${targetDir}/${name}` : name);
    try {
      // "*" = create-only: an existing file is a conflict, never overwritten.
      await storage.writeText(path, text, "*");
      return path;
    } catch (error) {
      if (error instanceof FileStorageError && error.code === "conflict") continue;
      throw error;
    }
  }
  throw new Error(`Could not find a free untitled-notebook name (${MAX_NAME_ATTEMPTS} attempts)`);
}
