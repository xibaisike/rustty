import { Button } from "@ttyx/ui-kit";
import { CodeEditor, type CodeEditorHandle } from "@ttyx/ui-kit/monaco";
import { useCallback, useEffect, useRef, useState } from "react";
import { PaneState } from "../../dock/components/surface/PaneState";
import { openFile } from "../../dock/fileActions";
import { editorRegistry } from "../../extensionHost/editorRegistry";
import { useEditorTitleActions } from "../../extensionHost/editorTitleActions";
import {
  consumePendingReveal,
  type RevealPosition,
  subscribeReveal,
} from "../../files/revealIntent";
import { lspSessionManager } from "../../lsp/lspSessionManager";
import { useLspDocument } from "../../lsp/useLspDocument";
import { useLspDocumentSymbols } from "../../lsp/useLspDocumentSymbols";
import {
  DEFAULT_PROJECT_ID,
  useProjects,
} from "../../projects/ProjectsController";
import { useResolvedIconTheme } from "../../theme";
import {
  createFileDownloadUrl,
  FileApiError,
  FileConflictError,
  fetchFileText,
  fetchFileTree,
  saveFileText,
  type TextFile,
} from "../../utils/fileApi";
import {
  fetchVscodeUserSettings,
  isVscodeUserSettingsPath,
  saveVscodeUserSettings,
  subscribeVscodeUserSettingsChanged,
} from "../../utils/vscodeUserSettings";
import { glyphSelector } from "../common/ThemeIconImage";
import { WarningIcon } from "../icons";
import { monacoLanguageForPath } from "./languages";

interface Props {
  path: string;
  onPathNavigate?: (path: string) => void;
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; file: TextFile }
  | { status: "error"; error: FileApiError | Error };

function errorMessage(error: FileApiError | Error): string {
  if (error instanceof FileApiError) {
    return error.message || `${error.code} (${error.status})`;
  }
  return error.message;
}

export function FileEditor({ path, onPathNavigate }: Props) {
  // The editor reads the active project's tree: a path is workspace-relative
  // to that project's root, so a project switch re-reads the file against the
  // new root rather than saving one project's content into another's.
  const { activeId } = useProjects();
  const project = activeId ?? DEFAULT_PROJECT_ID;
  const userSettings = isVscodeUserSettingsPath(path);
  const contentRef = useRef("");
  const baselineRef = useRef("");
  const etagRef = useRef("");
  const dirtyRef = useRef(false);
  const saveRef = useRef<() => Promise<boolean>>(() => Promise.resolve(false));
  // Breadcrumb menus are the explorer's own listing: the level's siblings,
  // read fresh on open. Folders expand inside the menu; files open here.
  const loadPathSiblings = useCallback(
    async (directory: string) => {
      if (userSettings) return [];
      const page = await fetchFileTree(project, directory);
      return page.entries.map((entry) => ({
        path: entry.path,
        name: entry.name,
        folder: entry.type === "directory",
        current: entry.path === path,
      }));
    },
    [path, project, userSettings],
  );
  const navigate = userSettings ? () => {} : (onPathNavigate ?? openFile);

  const resolvedIconTheme = useResolvedIconTheme();

  // The icon actions the hosted extensions contribute to this document's title
  // bar, placed by the same `when` clauses the workbench places them by.
  const language = monacoLanguageForPath(path);
  const titleActions = useEditorTitleActions(
    userSettings ? "" : path,
    language,
  );

  // LSP attachment (change add-lsp-editor-integration, tasks 7.1–7.3):
  // reactive on catalog/enablement, released on unmount or path change. The
  // ref lets the save path notify without re-creating the callback per render.
  const lsp = useLspDocument(userSettings ? "" : path);
  const lspSymbols = useLspDocumentSymbols(lsp.binding);
  const lspHandleRef = useRef(lsp.handle);
  lspHandleRef.current = lsp.handle;

  // Cross-file LSP locations (fix-lsp-definition-navigation, design D3): the
  // kit editor handles same-file jumps itself, so only foreign document URIs
  // arrive here. Resolve inside the session's file root and reuse the
  // file-open seam so the target opens with its configured editor and reveals
  // the server-reported position.
  const onOpenResource = useCallback(
    (uri: string, selection: RevealPosition | null): boolean => {
      const handle = lspHandleRef.current;
      if (!handle) return false;
      const target = lspSessionManager.workspacePathForUri(handle, uri);
      if (target === null) return false;
      openFile(target, selection ? { reveal: selection } : undefined);
      return true;
    },
    [],
  );

  // The editor's external-value channel: set on every server load. User edits
  // flow only through onChange into contentRef, never back into this state,
  // so the kit component sees prop changes exactly when the server content
  // replaces the buffer.
  const [editorContent, setEditorContent] = useState("");
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Position intent (add-workspace-content-search, design D5): a pending
  // reveal stored by the file-open seam, consumed here and handed to the kit
  // editor on load; a fresh object identity per notification re-applies it.
  const [reveal, setReveal] = useState<RevealPosition | null>(null);

  useEffect(() => {
    const applyPendingReveal = () => {
      const pending = consumePendingReveal(path);
      if (pending) setReveal({ ...pending });
    };
    applyPendingReveal();
    return subscribeReveal(path, applyPendingReveal);
  }, [path]);

  const load = useCallback(
    async (discardLocal = true) => {
      setLoadState({ status: "loading" });
      setSaveError(null);
      if (discardLocal) setConflict(false);
      try {
        const file = userSettings
          ? await fetchVscodeUserSettings()
          : await fetchFileText(project, path);
        contentRef.current = file.content;
        baselineRef.current = file.content;
        etagRef.current = file.etag;
        setEditorContent(file.content);
        setDirty(false);
        setLoadState({ status: "ready", file });
      } catch (error) {
        const normalized =
          error instanceof FileApiError || error instanceof Error
            ? error
            : new Error("Failed to load file");
        setLoadState({ status: "error", error: normalized });
      }
    },
    [path, project, userSettings],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!userSettings) return;
    return subscribeVscodeUserSettingsChanged(() => {
      if (!dirtyRef.current) void load();
    });
  }, [load, userSettings]);

  const save = useCallback(async (): Promise<boolean> => {
    if (!etagRef.current || saving || !dirty) return false;
    setSaving(true);
    setSaveError(null);
    try {
      const result = userSettings
        ? await saveVscodeUserSettings(contentRef.current, etagRef.current)
        : await saveFileText(
            project,
            path,
            contentRef.current,
            etagRef.current,
          );
      etagRef.current = result.etag;
      baselineRef.current = contentRef.current;
      setDirty(false);
      setConflict(false);
      editorRegistry.notifySavedForPath(path);
      // Only a save that reached the server notifies the session (7.2);
      // conflicts and errors fall through to the catch below. The session
      // notification is an enhancement and must never turn a good save into
      // an error banner.
      try {
        lspHandleRef.current?.notifySaved();
      } catch {
        // The file is saved; only the language server missed the event.
      }
      return true;
    } catch (error) {
      if (error instanceof FileConflictError) {
        setConflict(true);
      } else {
        setSaveError(
          error instanceof Error ? error.message : "Failed to save file",
        );
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [dirty, path, project, saving, userSettings]);
  saveRef.current = save;

  // The extension host's editor port (add-browser-extension-host, task 6.1)
  // sees this editor through the registry: the live Monaco objects, the
  // unsaved-changes marker, and the save above.
  dirtyRef.current = dirty;
  const unregisterRef = useRef<(() => void) | null>(null);
  const onEditorReady = useCallback(
    (handle: CodeEditorHandle | null) => {
      unregisterRef.current?.();
      unregisterRef.current = null;
      if (!handle || userSettings) return;
      unregisterRef.current = editorRegistry.register({
        path,
        handle,
        isDirty: () => dirtyRef.current,
        save: () => saveRef.current(),
      });
    },
    [path, userSettings],
  );

  const overwrite = useCallback(async () => {
    try {
      const current = userSettings
        ? await fetchVscodeUserSettings()
        : await fetchFileText(project, path);
      etagRef.current = current.etag;
      await save();
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Failed to overwrite file",
      );
    }
  }, [path, project, save, userSettings]);

  if (loadState.status === "loading") {
    return <PaneState spin>Loading {path}…</PaneState>;
  }

  if (loadState.status === "error") {
    const status =
      loadState.error instanceof FileApiError ? loadState.error.status : null;
    return (
      <div
        role="alert"
        className="pane-enter flex h-full flex-col items-center justify-center p-6"
      >
        <div className="relative w-full max-w-md overflow-hidden rounded-lg border border-[var(--status-error-border)] bg-[var(--surface-elevated)] text-left shadow-[var(--oc-shadow-floating)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[radial-gradient(120%_100%_at_50%_0%,var(--status-error-background),transparent_70%)]"
          />
          <div className="relative flex items-start gap-3 p-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-md border border-[var(--status-error-border)] bg-[var(--status-error-background)] text-[var(--status-error)]">
              <WarningIcon size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <strong className="typography-ui-label block break-all text-foreground">
                Unable to open <span className="typography-code">{path}</span>
              </strong>
              <span className="typography-micro mt-0.5 block text-muted-foreground">
                {errorMessage(loadState.error)}
              </span>
            </div>
            {status !== null && (
              <span className="typography-micro shrink-0 rounded border border-[var(--status-error-border)] px-1.5 py-0.5 font-mono text-[var(--status-error)]">
                {status}
              </span>
            )}
          </div>
          <div className="relative flex items-center gap-2 border-t border-[color-mix(in_srgb,var(--interactive-border)_60%,transparent)] bg-[color-mix(in_srgb,var(--surface-muted)_60%,transparent)] px-4 py-3">
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Retry
            </Button>
            {userSettings ? null : (
              <Button asChild size="sm" variant="ghost">
                <a href={createFileDownloadUrl(project, path)} download>
                  Download file
                </a>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <CodeEditor
      className="file-editor min-h-0 flex-1"
      value={editorContent}
      language={language}
      path={path}
      pathIcon={glyphSelector(resolvedIconTheme, path) ?? undefined}
      pathSiblings={loadPathSiblings}
      onPathNavigate={navigate}
      actions={titleActions}
      dirty={dirty}
      onChange={(next) => {
        contentRef.current = next;
        setDirty(next !== baselineRef.current);
      }}
      onSave={() => void saveRef.current()}
      onEditorReady={onEditorReady}
      saveAction={{
        disabled: !dirty || saving,
        label: saving ? "Saving…" : "Save",
      }}
      banner={
        conflict ? (
          <div
            className="flex min-w-0 flex-1 items-center gap-2"
            role="alert"
            data-slot="file-editor-conflict"
          >
            <span>File changed on the server.</span>
            <Button size="xs" variant="ghost" onClick={() => void load()}>
              Reload
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void overwrite()}>
              Overwrite
            </Button>
          </div>
        ) : saveError ? (
          <div
            className="min-w-0 flex-1 text-[var(--status-error)]"
            role="alert"
            data-slot="file-editor-save-error"
          >
            {saveError}
          </div>
        ) : null
      }
      lsp={lsp.binding}
      onOpenResource={onOpenResource}
      reveal={reveal}
      symbols={lspSymbols.symbols}
      activeSymbolIds={lspSymbols.activeSymbolIds}
      onSymbolNavigate={lspSymbols.onSymbolNavigate}
      options={{ fontSize: 12 }}
    />
  );
}
