import { Button } from "@ttyx/ui-kit";
import { CodeEditor } from "@ttyx/ui-kit/monaco";
import { useCallback, useEffect, useRef, useState } from "react";
import { openFile } from "../../dock/fileActions";
import {
  consumePendingReveal,
  type RevealPosition,
  subscribeReveal,
} from "../../files/revealIntent";
import { useLspDocument } from "../../lsp/useLspDocument";
import { useLspDocumentSymbols } from "../../lsp/useLspDocumentSymbols";
import {
  createFileDownloadUrl,
  FileApiError,
  FileConflictError,
  fetchFileText,
  fetchFileTree,
  saveFileText,
  type TextFile,
} from "../../utils/fileApi";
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
  const contentRef = useRef("");
  const baselineRef = useRef("");
  const etagRef = useRef("");
  const saveRef = useRef<() => Promise<void>>(() => Promise.resolve());
  // Breadcrumb menus are the explorer's own listing: the level's siblings,
  // read fresh on open. Folders expand inside the menu; files open here.
  const loadPathSiblings = useCallback(
    async (directory: string) => {
      const page = await fetchFileTree(directory);
      return page.entries.map((entry) => ({
        path: entry.path,
        name: entry.name,
        folder: entry.type === "directory",
        current: entry.path === path,
      }));
    },
    [path],
  );
  const navigate = onPathNavigate ?? openFile;

  // LSP attachment (change add-lsp-editor-integration, tasks 7.1–7.3):
  // reactive on catalog/enablement, released on unmount or path change. The
  // ref lets the save path notify without re-creating the callback per render.
  const lsp = useLspDocument(path);
  const lspSymbols = useLspDocumentSymbols(lsp.binding);
  const lspHandleRef = useRef(lsp.handle);
  lspHandleRef.current = lsp.handle;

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
        const file = await fetchFileText(path);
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
    [path],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    if (!etagRef.current || saving || !dirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await saveFileText(
        path,
        contentRef.current,
        etagRef.current,
      );
      etagRef.current = result.etag;
      baselineRef.current = contentRef.current;
      setDirty(false);
      setConflict(false);
      // Only a save that reached the server notifies the session (7.2);
      // conflicts and errors fall through to the catch below. The session
      // notification is an enhancement and must never turn a good save into
      // an error banner.
      try {
        lspHandleRef.current?.notifySaved();
      } catch {
        // The file is saved; only the language server missed the event.
      }
    } catch (error) {
      if (error instanceof FileConflictError) {
        setConflict(true);
      } else {
        setSaveError(
          error instanceof Error ? error.message : "Failed to save file",
        );
      }
    } finally {
      setSaving(false);
    }
  }, [dirty, path, saving]);
  saveRef.current = save;

  const overwrite = useCallback(async () => {
    try {
      const current = await fetchFileText(path);
      etagRef.current = current.etag;
      await save();
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Failed to overwrite file",
      );
    }
  }, [path, save]);

  if (loadState.status === "loading") {
    return <div className="file-editor-state">Loading {path}…</div>;
  }

  if (loadState.status === "error") {
    return (
      <div className="file-editor-state file-editor-error">
        <strong>Unable to open {path}</strong>
        <span>{errorMessage(loadState.error)}</span>
        <a href={createFileDownloadUrl(path)} download>
          Download file
        </a>
        <button type="button" onClick={() => void load()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <CodeEditor
      className="file-editor min-h-0 flex-1"
      value={editorContent}
      language={monacoLanguageForPath(path)}
      path={path}
      pathSiblings={loadPathSiblings}
      onPathNavigate={navigate}
      dirty={dirty}
      onChange={(next) => {
        contentRef.current = next;
        setDirty(next !== baselineRef.current);
      }}
      onSave={() => void saveRef.current()}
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
      reveal={reveal}
      symbols={lspSymbols.symbols}
      activeSymbolIds={lspSymbols.activeSymbolIds}
      onSymbolNavigate={lspSymbols.onSymbolNavigate}
      options={{ fontSize: 12 }}
    />
  );
}
