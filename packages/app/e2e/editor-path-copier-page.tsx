/**
 * The `name-path-copier` extension's title-bar actions in the kit's own
 * `EditorHeader`, against a running ttyx server. Driven headlessly by
 * `packages/extension-host/scripts/verify-editor-path-copier.mjs`, which
 * installs the real extension: a document is registered with the app's editor
 * registry, the kit's `CodeEditor` mounts over it, and the page reports what
 * the header's action strip holds — and, once an action has run, what the
 * extension said.
 */

import {
  CodeEditor,
  type MonacoLoader,
  type MonacoRuntime,
} from "@ttyx/ui-kit/monaco";
import { createRoot, type Root } from "react-dom/client";

import {
  appExtensionHosts,
  startAppExtensionHosts,
} from "../src/extensionHost/appHosts";
import { editorRegistry } from "../src/extensionHost/editorRegistry";
import { useEditorTitleActions } from "../src/extensionHost/editorTitleActions";
import { fakeEditorHandle } from "../src/testkit/kitMonaco";

export interface HeaderAction {
  /** The button's accessible name, which is the command's own title. */
  readonly label: string;
  /** The sprite symbol the button's glyph draws; null when it draws none. */
  readonly icon: string | null;
}

export interface EditorPathCopierVerification {
  readonly running: readonly string[];
  readonly failures: readonly { kind: string; reason: string }[];
  readonly unavailable: string | null;
  readonly actions: readonly HeaderAction[];
}

declare global {
  interface Window {
    verifyEditorPathCopier(options: {
      readonly timeoutMs: number;
      /** The workspace-relative path of the document the header names. */
      readonly path: string;
      readonly languageId: string;
      readonly text: string;
    }): Promise<EditorPathCopierVerification>;
    /** The messages the extension showed, by text. */
    editorPathCopierMessages(): readonly string[];
    endEditorPathCopier(): void;
  }
}

/** The header is chrome: it renders while the runtime is still loading. */
const pendingMonaco: MonacoLoader = () => new Promise<MonacoRuntime>(() => {});

function Document({
  path,
  languageId,
  text,
}: {
  readonly path: string;
  readonly languageId: string;
  readonly text: string;
}) {
  const actions = useEditorTitleActions(path, languageId);
  return (
    <CodeEditor
      className="h-64"
      value={text}
      language={languageId}
      path={path}
      actions={actions}
      loader={pendingMonaco}
    />
  );
}

function readActions(): HeaderAction[] {
  return [
    ...document.querySelectorAll('[data-slot="editor-header-action"]'),
  ].map((button) => ({
    label: button.getAttribute("aria-label") ?? "",
    icon: button.querySelector("use")?.getAttribute("href") ?? null,
  }));
}

let teardown: (() => void) | null = null;

window.verifyEditorPathCopier = async ({
  timeoutMs,
  path,
  languageId,
  text,
}) => {
  const { handle } = fakeEditorHandle(text, languageId);
  const unregisterEditor = editorRegistry.register({
    path,
    handle,
    isDirty: () => false,
    save: async () => true,
  });
  const hosts = appExtensionHosts();
  // A surface answers the message the extension shows once it has copied.
  const unmountSurface = hosts.window.mount();
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  root.render(<Document path={path} languageId={languageId} text={text} />);
  const stopHosts = await startAppExtensionHosts({ pollMs: 250 });
  teardown = () => {
    stopHosts();
    hosts.end("the verification ended");
    root.unmount();
    container.remove();
    unmountSurface();
    unregisterEditor();
    teardown = null;
  };

  const deadline = Date.now() + timeoutMs;
  // The header's own built-in action is there from the first render; the
  // contributed ones arrive once a kind has attached.
  while (Date.now() < deadline) {
    const state = hosts.state();
    // A scan that never arrived or a kind that failed settles the wait early.
    if (state.unavailable !== null || state.failures.length > 0) break;
    if (state.running.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // The state the header reads changed; let React commit what it renders from.
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  const state = hosts.state();
  return {
    running: [...state.running],
    failures: state.failures.map((failure) => ({
      kind: failure.kind,
      reason: failure.reason,
    })),
    unavailable: state.unavailable,
    actions: readActions(),
  };
};

window.editorPathCopierMessages = () =>
  appExtensionHosts()
    .window.getSnapshot()
    .prompts.filter((prompt) => prompt.kind === "message")
    .map((prompt) => prompt.request.message);

window.endEditorPathCopier = () => teardown?.();
