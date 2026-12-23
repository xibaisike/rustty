import {
  Button,
  type FileNode,
  FileTree,
  type FileTreeEditing,
  type FileTreeRowAction,
  type FileViewState,
  useConfirmDialog,
} from "@ttyx/ui-kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFileExplorerController } from "../../controller/FileExplorerController";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import { openSurface } from "../../dock/controller/SurfaceZonesController";
import { openFile } from "../../dock/fileActions";
import { createSession, openTerminalSession } from "../../dock/sessionActions";
import { NOTEBOOK_SURFACE_ID } from "../../dock/surface/surfaceInstances";
import { requestFolderSearch } from "../../files/searchScope";
import { DEFAULT_PROJECT_ID, useProjects } from "../../projects/ProjectsController";
import { useResolvedIconTheme } from "../../theme";
import { apiUrl } from "../../utils/apiUrl";
import {
  createFileDownloadUrl,
  createWorkspaceDirectory,
  deleteWorkspacePath,
  normalizeFileApiPath,
  renameWorkspacePath,
  resolveFileNavigation,
  uploadWorkspaceFile,
} from "../../utils/fileApi";
import { fileGlyphNode, folderGlyphNode } from "../common/ThemeIconImage";
import { NotebookSurfaceIcon, RefreshIcon, UploadIcon } from "../icons";
import { createUntitledNotebook } from "../notebook/newNotebook";
import { buildTree, collectPending, sentinelTarget } from "./explorerModel";
import { WatchHub } from "./WatchHub";

function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function basenameOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

/** Client-side name rules for the inline editing row (spec: inline create/rename). */
function invalidNameMessage(name: string): string | null {
  if (!name.trim()) return "Name cannot be empty.";
  if (name.includes("/") || name.includes("\\"))
    return 'Name cannot contain "/" or "\\".';
  return null;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The panel's one inline editing session (design D2/D7): transient view
 * state, correctly local — the model owns the tree, not the open input.
 */
type EditingState =
  | { mode: "create-file"; parentPath: string; error?: string }
  | { mode: "create-folder"; parentPath: string; error?: string }
  | { mode: "rename"; targetPath: string; error?: string };

/**
 * View — pure render plus event wiring. All data comes from the controller;
 * no fetching, no model-state duplication.
 */
export function FileExplorerPanel() {
  const {
    directories,
    expanded,
    selected,
    load,
    appendPage,
    setExpanded,
    setSelected,
    reset,
    invalidateForEvent,
    model,
  } = useFileExplorerController();

  const [watchError, setWatchError] = useState(false);
  const [editing, setEditing] = useState<EditingState | null>(null);
  const { confirm, dialog } = useConfirmDialog();
  const [navigation, setNavigation] = useState<{
    root: string;
    outside: boolean;
    loading: boolean;
    error?: Error;
  }>({ root: "", outside: false, loading: false });
  const { activeSessionId, cwdBySession } = useActiveSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeCwd = activeSessionId
    ? cwdBySession.get(activeSessionId)
    : undefined;

  // The explorer's root is the active project: every request names it, and
  // a switch re-roots the tree (the effect below drops the old tree and the
  // old watch).
  const { activeId, projects } = useProjects();
  const project = activeId ?? DEFAULT_PROJECT_ID;
  const activeProject = projects.find((entry) => entry.id === project);
  const projectLabel =
    activeProject?.alias || activeProject?.path || project;

  useEffect(() => {
    const controller = new AbortController();
    if (!activeCwd) {
      setNavigation({ root: "", outside: false, loading: false });
      return () => controller.abort();
    }
    setNavigation({ root: "", outside: false, loading: true });
    void resolveFileNavigation(project, activeCwd, {
      signal: controller.signal,
    })
      .then((result) => {
        if (result.state === "outsideWorkspace")
          setNavigation({ root: "", outside: true, loading: false });
        else
          setNavigation({ root: result.path, outside: false, loading: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setNavigation({
          root: "",
          outside: false,
          loading: false,
          error:
            error instanceof Error ? error : new Error("navigation failed"),
        });
      });
    return () => controller.abort();
  }, [activeCwd, project]);

  // Reset the store to the resolved root, preload it, and watch the
  // workspace for changes to keep the tree fresh.
  useEffect(() => {
    reset();
    if (navigation.loading) return;
    setWatchError(false);
    void load(navigation.root);
    const hub = new WatchHub(
      project,
      navigation.root,
      (event) => invalidateForEvent(event),
      () => setWatchError(true),
      () => {
        setWatchError(false);
        void load(navigation.root, { force: true });
      },
    );
    hub.start();
    return () => hub.close();
  }, [
    navigation.loading,
    navigation.root,
    project,
    reset,
    load,
    invalidateForEvent,
  ]);

  const refresh = useCallback(() => {
    for (const path of expanded) void load(path, { force: true });
    if (expanded.size === 0) void load(navigation.root);
  }, [expanded, load, navigation.root]);

  const upload = async (file: File) => {
    const target =
      selected && directories.has(selected)
        ? selected
        : selected
          ? parentOf(selected)
          : navigation.root;
    const path = normalizeFileApiPath(
      target ? `${target}/${file.name}` : file.name,
    );
    const response = await fetch(
      apiUrl(
        `/api/files/upload?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}&mkdir=1`,
      ),
      { method: "POST", body: file },
    );
    if (!response.ok) throw new Error(`Upload failed: ${response.status}`);
    void load(target, { force: true });
  };

  // Notebooks (add-agent-notebook-mvp): markdown documents open as their own
  // multi-instance surface; creation writes a default doc through the file
  // API (create-only + mkdir) and opens it. NEVER auto-converts plain .md.
  const openNotebook = useCallback((path: string) => {
    openSurface(NOTEBOOK_SURFACE_ID, path);
  }, []);

  // The panel's one inline banner for failed toolbar/folder actions.
  const [actionError, setActionError] = useState<string | null>(null);

  const createNotebookIn = useCallback(
    async (target: string) => {
      setActionError(null);
      try {
        const path = await createUntitledNotebook(target);
        openSurface(NOTEBOOK_SURFACE_ID, path);
        void load(target, { force: true });
      } catch (error) {
        setActionError(errorText(error, "New notebook failed"));
      }
    },
    [load],
  );

  const newNotebook = useCallback(async () => {
    const target =
      selected && directories.has(selected)
        ? selected
        : selected
          ? parentOf(selected)
          : navigation.root;
    await createNotebookIn(target);
  }, [selected, directories, navigation.root, createNotebookIn]);

  // Inline create/rename (design D2/D7): New File/New Folder expand and load
  // the target folder first, so the kit inserts the input under a live parent.
  const startCreate = useCallback(
    (mode: "create-file" | "create-folder", dir: string) => {
      setExpanded(dir, true);
      void load(dir);
      setEditing({ mode, parentPath: dir });
    },
    [setExpanded, load],
  );

  const startRename = useCallback((path: string) => {
    // Deferred by one macrotask: the context menu is still closing when its
    // item fires, and rename replaces the menu's trigger row with the edit
    // row. Mounting synchronously makes the closing popup's focus restore —
    // its trigger now gone — land on a neighboring button, which blurs the
    // fresh input and the kit's blur-cancel closes the row again (real
    // browsers only; jsdom has no focus management, so unit tests cannot see
    // this). Deferring lets the menu restore focus to the still-mounted
    // trigger first; the input's autofocus then holds, because a closing
    // popup only restores focus when focus would otherwise be lost. Create
    // modes keep the trigger row mounted and need no deferral.
    setTimeout(() => setEditing({ mode: "rename", targetPath: path }), 0);
  }, []);

  /** Case-sensitive sibling-name precheck, only when the parent is loaded. */
  const siblingTaken = useCallback(
    (parentPath: string, name: string, excludePath?: string): boolean => {
      const entries = directories.get(parentPath)?.entries;
      if (!entries) return false;
      return entries.some(
        (entry) => entry.name === name && entry.path !== excludePath,
      );
    },
    [directories],
  );

  const submitEditing = useCallback(
    async (rawName: string) => {
      if (!editing) return;
      const name = rawName.trim();
      const invalid = invalidNameMessage(name);
      if (invalid) {
        setEditing({ ...editing, error: invalid });
        return;
      }

      if (editing.mode === "rename") {
        const target = editing.targetPath;
        const parent = parentOf(target);
        if (siblingTaken(parent, name, target)) {
          setEditing({
            ...editing,
            error: `"${name}" already exists in this folder.`,
          });
          return;
        }
        const newPath = joinPath(parent, name);
        try {
          await renameWorkspacePath(project, target, newPath);
        } catch (error) {
          setEditing({ ...editing, error: errorText(error, "Rename failed") });
          return;
        }
        const wasExpanded = expanded.has(target);
        model.pruneUnder(target);
        setExpanded(newPath, wasExpanded);
        setSelected(newPath);
        void load(parent, { force: true });
        setEditing(null);
        return;
      }

      const parent = editing.parentPath;
      if (siblingTaken(parent, name)) {
        setEditing({
          ...editing,
          error: `"${name}" already exists in this folder.`,
        });
        return;
      }
      const newPath = joinPath(parent, name);
      try {
        if (editing.mode === "create-file") {
          await uploadWorkspaceFile(project, newPath, "", {
            createOnly: true,
          });
        } else {
          await createWorkspaceDirectory(project, newPath);
        }
      } catch (error) {
        setEditing({ ...editing, error: errorText(error, "Create failed") });
        return;
      }
      setEditing(null);
      setSelected(newPath);
      void load(parent, { force: true });
    },
    [editing, siblingTaken, expanded, model, setExpanded, setSelected, load],
  );

  // Delete Permanently (destructive): the dialog names the folder and states
  // the whole subtree goes; failures land in the panel's inline banner.
  const deleteFolder = useCallback(
    async (dir: string) => {
      const name = basenameOf(dir);
      const ok = await confirm({
        title: `Delete "${name}"?`,
        message: `"${name}" and everything inside it will be permanently deleted. This cannot be undone.`,
        action: "Delete Permanently",
        destructive: true,
      });
      if (!ok) return;
      setActionError(null);
      try {
        await deleteWorkspacePath(project, dir, { recursive: true });
        model.pruneUnder(dir);
        void load(parentOf(dir), { force: true });
      } catch (error) {
        setActionError(errorText(error, "Delete failed"));
      }
    },
    [confirm, model, load],
  );

  // Open With...: a new terminal session whose shell starts in the folder.
  const openTerminalInFolder = useCallback(async (dir: string) => {
    setActionError(null);
    const name = `new-${Date.now()}`;
    const created = await createSession(name, { cwd: dir });
    if (!created) {
      setActionError(`Could not open a terminal in "${basenameOf(dir)}".`);
      return;
    }
    openTerminalSession(name);
  }, []);

  // Copy Path: the absolute filesystem path when the workspace root is
  // derivable (the active session's absolute cwd minus the navigation root's
  // relative suffix); the workspace-relative path otherwise (spec fallback).
  const copyTargetFor = useCallback(
    (path: string): string => {
      const cwd = (activeCwd ?? "").replace(/\/+$/, "");
      if (!cwd || navigation.loading || navigation.outside || navigation.error)
        return path;
      if (!navigation.root) return `${cwd}/${path}`;
      const suffix = `/${navigation.root}`;
      if (!cwd.endsWith(suffix)) return path;
      return `${cwd.slice(0, -suffix.length)}/${path}`;
    },
    [activeCwd, navigation],
  );

  // Clipboard write with a hidden-textarea execCommand fallback for
  // non-secure contexts; both paths are guarded (jsdom has neither).
  const copyText = useCallback(async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {
      // Denied or unavailable: fall through to the textarea path.
    }
    let copied = false;
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      copied = document.execCommand?.("copy") ?? false;
      document.body.removeChild(area);
    } catch {
      copied = false;
    }
    if (!copied) setActionError("Could not copy the path to the clipboard.");
  }, []);

  const handleActivate = useCallback(
    (node: FileNode) => {
      const sentinel = sentinelTarget(node.path);
      if (sentinel) {
        if (sentinel.kind === "load-more") void appendPage(sentinel.directory);
        else void load(sentinel.directory, { force: true });
        return;
      }
      if (node.type === "directory") {
        setExpanded(node.path, !expanded.has(node.path));
        return;
      }
      openFile(node.path);
    },
    [expanded, appendPage, load, setExpanded, openFile],
  );

  const buildRowActions = useCallback(
    (node: FileNode): FileTreeRowAction[] => {
      const sentinel = sentinelTarget(node.path);
      if (sentinel?.kind === "error") {
        return [
          {
            id: "retry",
            label: "Retry",
            onSelect: () => void load(sentinel.directory, { force: true }),
          },
        ];
      }
      if (sentinel?.kind === "load-more") {
        return [
          {
            id: "load-more",
            label: "Load more",
            onSelect: () => void appendPage(sentinel.directory),
          },
        ];
      }
      if (node.type === "file") {
        const actions: FileTreeRowAction[] = [
          { id: "open", label: "Open", onSelect: () => openFile(node.path) },
        ];
        if (/\.(md|markdown)$/i.test(node.path)) {
          actions.push({
            id: "open-notebook",
            label: "Open as notebook",
            onSelect: () => openNotebook(node.path),
          });
        }
        actions.push({
          id: "download",
          label: "Download",
          onSelect: () => {
            const anchor = document.createElement("a");
            anchor.href = createFileDownloadUrl(project, node.path);
            anchor.download = "";
            anchor.click();
          },
        });
        return actions;
      }
      if (node.type === "directory") {
        // The folder menu (design D7): eight actions in the spec's order;
        // the kit shows the first two as hover buttons and folds the rest
        // into the overflow menu.
        const dir = node.path;
        return [
          {
            id: "new-file",
            label: "New File",
            icon: "file-add",
            onSelect: () => startCreate("create-file", dir),
          },
          {
            id: "new-folder",
            label: "New Folder",
            icon: "folder-add",
            onSelect: () => startCreate("create-folder", dir),
          },
          {
            id: "new-notebook",
            label: "New Notebook",
            icon: "chat-3",
            onSelect: () => void createNotebookIn(dir),
          },
          {
            id: "open-with",
            label: "Open With...",
            icon: "terminal-box",
            onSelect: () => void openTerminalInFolder(dir),
          },
          {
            id: "copy-path",
            label: "Copy Path",
            icon: "file-copy",
            onSelect: () => void copyText(copyTargetFor(dir)),
          },
          {
            id: "find-in-folder",
            label: "Find in Folder...",
            icon: "search",
            onSelect: () => requestFolderSearch(dir),
          },
          {
            id: "rename",
            label: "Rename",
            icon: "pencil",
            onSelect: () => startRename(dir),
          },
          {
            id: "delete-permanently",
            label: "Delete Permanently",
            icon: "delete-bin-6",
            destructive: true,
            onSelect: () => void deleteFolder(dir),
          },
        ];
      }
      return [];
    },
    [
      load,
      appendPage,
      openFile,
      openNotebook,
      startCreate,
      createNotebookIn,
      openTerminalInFolder,
      copyText,
      copyTargetFor,
      startRename,
      deleteFolder,
    ],
  );

  // Themed row icons (register-builtin-theme-catalog, D8/D10): the active
  // catalog icon theme's glyph assets, resolved once per catalog/selection
  // change into a stable `renderRowIcon`. Directories reflect their
  // expansion; files key off the entry name. While the catalog is
  // unavailable the helpers return `undefined` and the kit paints its
  // generic sprite glyphs — the only place the sprite still paints files.
  const resolvedIconTheme = useResolvedIconTheme();
  const renderRowIcon = useMemo(
    () => (node: FileNode, expanded: boolean) =>
      node.type === "directory"
        ? folderGlyphNode(resolvedIconTheme, node.name, expanded)
        : fileGlyphNode(resolvedIconTheme, node.name),
    [resolvedIconTheme],
  );

  // Build the snapshot object for the explorerModel helpers
  const snapshot = { directories, expanded, selected };
  const nodes = buildTree(snapshot, navigation.root);
  const pendingPaths = collectPending(snapshot);
  const state: FileViewState = navigation.loading
    ? { status: "loading" }
    : navigation.error
      ? { status: "error", message: navigation.error.message }
      : { status: "ready" };

  // The panel's editing session mapped onto the kit's editing seam (D2):
  // create → the parent's first child row, rename → replaces the target row.
  const editingProp: FileTreeEditing | undefined = editing
    ? {
        ...(editing.mode === "rename"
          ? { replacePath: editing.targetPath }
          : { parentPath: editing.parentPath }),
        initialName:
          editing.mode === "create-file"
            ? "untitled.txt"
            : editing.mode === "create-folder"
              ? "untitled-folder"
              : basenameOf(editing.targetPath),
        error: editing.error,
        onSubmit: (name) => void submitEditing(name),
        onCancel: () => setEditing(null),
      }
    : undefined;

  return (
    <div className="filesystem-panel flex h-full min-h-0 w-full flex-col overflow-hidden text-foreground">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Refresh files"
          title="Refresh files"
          onClick={refresh}
        >
          <RefreshIcon size={16} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Upload file"
          title="Upload file"
          onClick={() => inputRef.current?.click()}
        >
          <UploadIcon size={16} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="New notebook"
          title="New agent notebook"
          onClick={() => void newNotebook()}
        >
          <NotebookSurfaceIcon size={16} />
        </Button>
        <input
          ref={inputRef}
          hidden
          type="file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file).catch(() => undefined);
            e.target.value = "";
          }}
        />
      </div>
      {navigation.outside && (
        <div className="filesystem-cwd-warning m-2 rounded-md border px-2 py-1 typography-micro text-[color:var(--status-warning)]">
          Current cwd is outside {projectLabel}
        </div>
      )}
      {watchError && (
        <div className="filesystem-watch-off m-2 rounded-md border px-2 py-1 typography-micro text-muted-foreground">
          Live updates off
        </div>
      )}
      {actionError && (
        <div
          className="filesystem-notebook-error m-2 rounded-md border px-2 py-1 typography-micro text-[color:var(--status-warning)]"
          role="alert"
        >
          {actionError}
        </div>
      )}
      <FileTree
        className="min-h-0 flex-1"
        aria-label="Workspace files"
        nodes={nodes}
        expandedPaths={[...expanded]}
        selectedPath={selected}
        pendingPaths={pendingPaths}
        state={state}
        rowActions={buildRowActions}
        renderRowIcon={renderRowIcon}
        editing={editingProp}
        onSelect={(node) => {
          if (!sentinelTarget(node.path)) setSelected(node.path);
        }}
        onActivate={handleActivate}
        onToggle={(node, expanded) => setExpanded(node.path, expanded)}
        onRequestChildren={(node) => {
          if (!sentinelTarget(node.path)) void load(node.path);
        }}
      />
      {dialog}
    </div>
  );
}
