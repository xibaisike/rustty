/**
 * The node-hosted `vscode-file-path-header` extension against a running ttyx
 * server. Driven headlessly by
 * `packages/extension-host/scripts/verify-file-path-header.mjs`, which installs
 * the real extension: an editor for a TypeScript file under the workspace's
 * `src` directory is registered with the app's editor registry, the hosts are
 * started, and the page reports what the extension's workspace edit wrote into
 * the document the editor holds.
 */

import {
  appExtensionHosts,
  startAppExtensionHosts,
} from "../src/extensionHost/appHosts";
import { editorRegistry } from "../src/extensionHost/editorRegistry";
import { fakeEditorHandle } from "../src/testkit/kitMonaco";

export interface FilePathHeaderVerification {
  readonly running: readonly string[];
  readonly failures: readonly { kind: string; reason: string }[];
  readonly unavailable: string | null;
  /** The document the app's editor holds, once the hosts have settled. */
  readonly text: string;
  /** The output channels the extension created, by name. */
  readonly channels: readonly string[];
  /** The identifiers the scan resolved to each kind, and the unhosted ones. */
  readonly partition: {
    readonly worker: readonly string[];
    readonly node: readonly string[];
    readonly unhosted: readonly { id: string; reason: string }[];
  };
}

declare global {
  interface Window {
    verifyFilePathHeader(options: {
      readonly timeoutMs: number;
      /** The workspace-relative path of the document the extension edits. */
      readonly path: string;
      readonly languageId: string;
      readonly text: string;
      /** The header the extension is expected to insert, as the document reads with it. */
      readonly expected: string;
    }): Promise<FilePathHeaderVerification>;
  }
}

const idOf = (description: unknown): string => {
  const identifier = (description as { identifier?: { value?: string } })
    ?.identifier;
  return identifier?.value ?? "";
};

window.verifyFilePathHeader = async ({
  timeoutMs,
  path,
  languageId,
  text,
  expected,
}) => {
  const { handle, model } = fakeEditorHandle(text, languageId);
  const unregister = editorRegistry.register({
    path,
    handle,
    isDirty: () => false,
    save: async () => true,
  });
  const hosts = appExtensionHosts();
  const stop = await startAppExtensionHosts({ pollMs: 250 });
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const state = hosts.state();
      // The edit lands in the buffer the editor holds; a kind that failed to
      // attach or a scan that never arrived settles the wait early.
      if (
        model.getValue() === expected ||
        state.unavailable !== null ||
        state.failures.length > 0
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const state = hosts.state();
    return {
      running: [...state.running],
      failures: state.failures.map((failure) => ({
        kind: failure.kind,
        reason: failure.reason,
      })),
      unavailable: state.unavailable,
      text: model.getValue(),
      channels: hosts.output.getSnapshot().channels.map((entry) => entry.name),
      partition: {
        worker: (state.partition?.worker ?? []).map(idOf),
        node: (state.partition?.node ?? []).map(idOf),
        unhosted: (state.partition?.unhosted ?? []).map((entry) => ({
          id: idOf(entry.description),
          reason: entry.reason,
        })),
      },
    };
  } finally {
    stop();
    hosts.end("the verification ended");
    unregister();
  }
};
