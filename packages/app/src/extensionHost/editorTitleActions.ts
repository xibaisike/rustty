/**
 * The icon actions the installed extensions contribute to an editor's title
 * bar, as the kit's `EditorHeader` renders them.
 *
 * An extension places a command in the title bar through
 * `contributes.menus["editor/title"]`; the host reads those items from the scan
 * it was initialized with, and this module turns the ones a running host serves
 * into the kit's own actions — the command's title as the button's name, its
 * codicon as the glyph, and the command itself as what a click runs.
 *
 * A `when` clause is answered from the document the header names and from the
 * configuration the hosts answer `config.` keys from, so an item an extension
 * places only while a setting holds is placed only while it does.
 */

import {
  type ConfigurationStore,
  contributedEditorTitleActions,
} from "@ttyx/extension-host";
import type { IconName } from "@ttyx/ui-kit";
import type { EditorAction } from "@ttyx/ui-kit/monaco";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import {
  type AppExtensionHosts,
  appExtensionHosts,
  browserExtensions,
  nodeExtensions,
} from "./appHosts";

/**
 * The kit glyphs the codicons an extension may name are drawn with. A codicon
 * the kit has no counterpart for is drawn with `FALLBACK_ICON` rather than
 * left out, because a placed action without a glyph is not a control.
 */
const CODICONS: Readonly<Record<string, IconName>> = {
  copy: "file-copy",
  edit: "pencil",
  file: "file-2",
  files: "file-list-3",
  "file-text": "file-text",
  "file-code": "file-code",
  "file-directory": "folder-2",
  folder: "folder-2",
  link: "external-link",
  "new-file": "file-add",
  "new-folder": "folder-add",
  "symbol-string": "braces",
  "symbol-file": "file-2",
  "go-to-file": "search",
  tag: "price-tag-3",
  note: "file-edit",
  "list-tree": "node-tree",
  "root-folder": "folder-open",
  "root-folder-opened": "folder-open",
  "folder-opened": "folder-open",
};

const FALLBACK_ICON: IconName = "file-2";

/**
 * The scheme the documents are addressed under. The VS Code server's scanner
 * rewrites every `resourceScheme` literal a contribution compares against —
 * `file` becomes the remote scheme — before the scan reaches the app, so a
 * clause that names a local file arrives naming this.
 */
const RESOURCE_SCHEME = "vscode-remote";

type Layers = ReturnType<ConfigurationStore["snapshot"]>;

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The descriptions a running kind serves, and only those. */
function hostedExtensions(hosts: AppExtensionHosts): readonly unknown[] {
  const state = hosts.state();
  const scan = state.scan;
  if (!scan) return [];
  return [
    ...(state.running.includes("worker") ? browserExtensions(scan) : []),
    ...(state.running.includes("node") ? nodeExtensions(scan) : []),
  ];
}

/** The value a setting holds, the way the extension host's own reads see it. */
function configurationValue(layers: Layers | null, key: string): unknown {
  if (!layers) return undefined;
  const holds = (values: Readonly<Record<string, unknown>> | undefined) =>
    values !== undefined && Object.hasOwn(values, key);
  if (holds(layers.policy)) return layers.policy?.[key];
  for (const folder of layers.folders ?? []) {
    if (holds(folder.values)) return folder.values?.[key];
  }
  for (const layer of [
    layers.workspace,
    layers.userRemote,
    layers.userLocal,
    layers.application,
    layers.defaults,
  ]) {
    if (holds(layer)) return layer?.[key];
  }
  return undefined;
}

/** The context keys a title bar's items are placed against. */
function contextOf(
  path: string,
  languageId: string | undefined,
  layers: Layers | null,
): (key: string) => unknown {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return (key) => {
    if (key.startsWith("config.")) {
      return configurationValue(layers, key.slice("config.".length));
    }
    switch (key) {
      case "resourceScheme":
        return RESOURCE_SCHEME;
      case "resourceFilename":
        return name;
      case "resourceExtname":
        return dot > 0 ? name.slice(dot) : "";
      case "resourceLangId":
        return languageId ?? "";
      default:
        return undefined;
    }
  };
}

/** The header actions the hosted extensions contribute for one document. */
export function editorTitleActions({
  hosts,
  path,
  languageId,
}: {
  readonly hosts: AppExtensionHosts;
  /** The workspace-relative path the header names. */
  readonly path: string;
  readonly languageId?: string;
}): readonly EditorAction[] {
  const extensions = hostedExtensions(hosts);
  if (extensions.length === 0) return [];
  const lookup = contextOf(
    path,
    languageId,
    hosts.configuration()?.snapshot() ?? null,
  );
  return contributedEditorTitleActions(extensions, lookup).map(
    (contributed) => {
      const { command, title, icon } = contributed;
      return {
        id: command,
        icon: (icon !== null && CODICONS[icon]) || FALLBACK_ICON,
        codicon: icon ?? undefined,
        label: title,
        onSelect: () => {
          void hosts.executeCommand(command).catch((error: unknown) => {
            console.debug(
              `[extensionHost] ${command} failed: ${messageOf(error)}`,
            );
          });
        },
      };
    },
  );
}

/** The header actions for a document, following the hosts and their settings. */
export function useEditorTitleActions(
  path: string,
  languageId?: string,
): readonly EditorAction[] {
  const hosts = appExtensionHosts();
  const state = useSyncExternalStore(hosts.subscribe, hosts.state);
  const store = hosts.configuration();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!store) return;
    return store.subscribe(() => setRevision((current) => current + 1));
  }, [store]);
  return useMemo(
    () => editorTitleActions({ hosts, path, languageId }),
    // The hosts mint a fresh state on every publish, and a setting an
    // extension writes changes nothing else the header renders from.
    [hosts, path, languageId, state, store, revision],
  );
}
