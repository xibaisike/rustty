/**
 * The keys the app's editors hand to the extension host before the editor
 * takes them. An editor dispatches a key the way a workbench editor does: the
 * contributed keybindings are resolved first, and a key no keybinding takes
 * is typed through the `type` command an extension may have registered — which
 * is how a modal extension such as Vim sees `j` in normal mode and decides
 * whether the key reaches the document at all.
 *
 * A key is taken before the editor's own handler sees it, so the extension
 * host's answer is final; what it runs is queued in the order the keys were
 * pressed, because a key that reaches the extension host runs asynchronously
 * while the next one is already on its way.
 */

import type { HostKeyboard, HostKeyEvent } from "@ttyx/extension-host";
import type { IStandaloneCodeEditor } from "@ttyx/ui-kit/monaco";

import {
  type EditorRegistry,
  editorRegistry,
  type RegisteredEditor,
} from "./editorRegistry";

export interface ExtensionKeyboardOptions {
  /** The keys the hosted extensions take, over every running session. */
  readonly keyboard: () => HostKeyboard | null;
  readonly registry?: EditorRegistry;
  readonly log?: (message: string) => void;
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const hostEventOf = (event: KeyboardEvent): HostKeyEvent => ({
  key: event.key,
  ctrlKey: event.ctrlKey,
  shiftKey: event.shiftKey,
  altKey: event.altKey,
  metaKey: event.metaKey,
});

/** The text a key press types, or null when the key types nothing. */
function typedText(event: KeyboardEvent): string | null {
  // A composition is the input method's own text, which the editor already
  // receives through its composition handlers.
  if (event.isComposing || event.key === "Process") return null;
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  return event.key.length === 1 ? event.key : null;
}

const platform =
  typeof navigator === "object" && navigator !== null
    ? `${String(navigator.platform ?? "")} ${String(navigator.userAgent ?? "")}`
    : "";

/**
 * The context keys of the surface the key was pressed in. The keys of the
 * app's own surfaces are reported here and win over the keys the extension
 * host recorded, which is what makes a contributed keybinding's `when` clause
 * read the same way it reads in the workbench.
 */
function contextOf(): Record<string, unknown> {
  return {
    editorTextFocus: true,
    inputFocus: false,
    listFocus: false,
    listSupportsKeyboardNavigation: false,
    inDebugRepl: false,
    suggestWidgetVisible:
      document.querySelector(".suggest-widget.visible") !== null,
    parameterHintsVisible:
      document.querySelector(".parameter-hints-widget.visible") !== null,
    isMac: /mac|iphone|ipad/i.test(platform),
    isWindows: /win/i.test(platform),
    isLinux: /linux/i.test(platform) && !/android/i.test(platform),
    isWeb: true,
  };
}

/**
 * Follows the registry's editors and takes the keys the extension host wants.
 * Returns the function that stops following it.
 */
export function attachExtensionKeyboard({
  keyboard,
  registry = editorRegistry,
  log,
}: ExtensionKeyboardOptions): () => void {
  const attached = new Map<string, () => void>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Runs what a key resolved to after everything the keys before it ran. */
  const enqueue = (run: () => Promise<unknown>): void => {
    queue = queue.then(run).catch((error: unknown) => {
      log?.(`a key the extension host took failed: ${messageOf(error)}`);
    });
  };

  const onKeyDown = (editor: IStandaloneCodeEditor, event: KeyboardEvent) => {
    const host = keyboard();
    // A key pressed in one of the editor's own inputs — the find widget, a
    // rename box — is that input's key, not the document's.
    if (!host || !editor.hasTextFocus()) return;

    const resolution = host.resolve(hostEventOf(event), contextOf());
    if (resolution) {
      event.preventDefault();
      event.stopPropagation();
      if (resolution.kind === "command") enqueue(() => resolution.execute());
      return;
    }

    const text = typedText(event);
    if (text === null || !host.contributed("type")) return;
    event.preventDefault();
    event.stopPropagation();
    enqueue(() => host.execute("type", [{ text }]));
  };

  const attach = (entry: RegisteredEditor): void => {
    const node = entry.handle.editor.getDomNode();
    if (!node) return;
    const listener = (event: Event) =>
      onKeyDown(entry.handle.editor, event as KeyboardEvent);
    node.addEventListener("keydown", listener, true);
    attached.set(entry.id, () =>
      node.removeEventListener("keydown", listener, true),
    );
  };

  const sync = (): void => {
    const present = new Set<string>();
    for (const entry of registry.list()) {
      present.add(entry.id);
      if (!attached.has(entry.id)) attach(entry);
    }
    for (const [id, detach] of attached) {
      if (present.has(id)) continue;
      detach();
      attached.delete(id);
    }
  };

  sync();
  // An editor mounts and unmounts with the documents it shows; its content
  // changes are not the router's business.
  const stop = registry.onDidChange((change) => {
    if (change.kind === "state") sync();
  });

  return () => {
    stop();
    for (const detach of attached.values()) detach();
    attached.clear();
  };
}
