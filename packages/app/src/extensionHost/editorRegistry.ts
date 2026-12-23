/**
 * The Monaco editors ttyx has mounted, as the extension host's editor port
 * sees them (change add-browser-extension-host, task 6.1). A file editor
 * registers itself when its kit editor mounts and unregisters when it goes
 * away; the registry turns Monaco's own events into the changes the port
 * reports, and tracks which editor was focused last.
 */

import type {
  CodeEditorHandle,
  IModelContentChangeEvent,
} from "@ttyx/ui-kit/monaco";

export interface RegisteredEditorInput {
  /** Workspace-relative path, as the file API and the dock name it. */
  readonly path: string;
  readonly handle: CodeEditorHandle;
  /** The file editor's unsaved-changes marker. */
  isDirty(): boolean;
  /** Saves through the file editor that owns the document; false when there
   * was nothing to save or the save failed. */
  save(): Promise<boolean>;
}

export interface RegisteredEditor extends RegisteredEditorInput {
  /** Stable for as long as the editor stays mounted. */
  readonly id: string;
}

export type EditorRegistryChange =
  | {
      readonly kind: "content";
      readonly id: string;
      readonly event: IModelContentChangeEvent;
    }
  | { readonly kind: "saved"; readonly id: string }
  /** Documents, editors or the focused editor changed. */
  | { readonly kind: "state" };

interface Entry extends RegisteredEditor {
  readonly disposables: readonly { dispose(): void }[];
}

export class EditorRegistry {
  #entries = new Map<string, Entry>();
  #listeners = new Set<(change: EditorRegistryChange) => void>();
  #activeId: string | null = null;
  #sequence = 0;

  /** Registers a mounted editor; the returned function unregisters it. */
  register(input: RegisteredEditorInput): () => void {
    const id = `ttyx-editor-${++this.#sequence}`;
    const { editor, model } = input.handle;
    const disposables = [
      model.onDidChangeContent((event) =>
        this.#emit({ kind: "content", id, event }),
      ),
      editor.onDidChangeCursorSelection(() => this.#emit({ kind: "state" })),
      editor.onDidScrollChange(() => this.#emit({ kind: "state" })),
      editor.onDidFocusEditorText(() => {
        this.#activeId = id;
        this.#emit({ kind: "state" });
      }),
    ];
    this.#entries.set(id, { ...input, id, disposables });
    this.#activeId = id;
    this.#emit({ kind: "state" });
    return () => {
      if (!this.#entries.delete(id)) return;
      for (const disposable of disposables) disposable.dispose();
      if (this.#activeId === id) this.#activeId = null;
      this.#emit({ kind: "state" });
    };
  }

  list(): readonly RegisteredEditor[] {
    return [...this.#entries.values()];
  }

  get(id: string): RegisteredEditor | null {
    return this.#entries.get(id) ?? null;
  }

  forPath(path: string): RegisteredEditor | null {
    for (const entry of this.#entries.values()) {
      if (entry.path === path) return entry;
    }
    return null;
  }

  /** The editor focused last, or null when none is mounted. */
  activeId(): string | null {
    return this.#activeId;
  }

  /** Reports that the document behind a path reached the server. */
  notifySavedForPath(path: string): void {
    const entry = this.forPath(path);
    if (entry) this.#emit({ kind: "saved", id: entry.id });
  }

  onDidChange(listener: (change: EditorRegistryChange) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Resolves once an editor for `path` is mounted. */
  waitFor(path: string, timeoutMs = 10000): Promise<RegisteredEditor> {
    const existing = this.forPath(path);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const stop = this.onDidChange(() => {
        const editor = this.forPath(path);
        if (!editor) return;
        clearTimeout(timer);
        stop();
        resolve(editor);
      });
      const timer = setTimeout(() => {
        stop();
        reject(new Error(`no editor opened ${path}`));
      }, timeoutMs);
    });
  }

  /** Test seam: forget every editor and listener. */
  __resetForTests(): void {
    for (const entry of [...this.#entries.values()]) {
      for (const disposable of entry.disposables) disposable.dispose();
    }
    this.#entries.clear();
    this.#listeners.clear();
    this.#activeId = null;
  }

  #emit(change: EditorRegistryChange): void {
    for (const listener of [...this.#listeners]) listener(change);
  }
}

/** The registry the app's file editors register with. */
export const editorRegistry = new EditorRegistry();
