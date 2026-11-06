import type { Meta } from "@storybook/react";

import type { CodeEditor } from "../../../src/monaco/code-editor";

/** The document every CodeEditor page opens unless a story says otherwise. */
export const SAMPLE = `{
  "name": "ttyx",
  "terminals": 3,
  "theme": { "mode": "warm", "accent": "#b7783f" }
}`;

/**
 * The editor surface's own props, documented once and shared by every
 * CodeEditor page: the overview, the header chrome, the breadcrumb
 * navigation and the LSP binding are all the same component, so their tables
 * should not drift apart.
 */
export const codeEditorArgTypes = {
  value: {
    control: "text",
    description:
      "Full document text. A changed value replaces the buffer in place.",
  },
  language: {
    control: "text",
    description:
      "Monaco language id, e.g. `typescript`, `json`, `shell`, `markdown`.",
    table: { defaultValue: { summary: "plaintext" } },
  },
  readOnly: {
    control: "boolean",
    description: "Read-only buffer; the header actions remain.",
    table: { defaultValue: { summary: "false" } },
  },
  path: {
    control: "text",
    description: "Document path shown as the header's breadcrumbs.",
  },
  rootLabel: {
    control: "text",
    description:
      "Overrides the root crumb's label (default `strings.editor.root`).",
  },
  pathCandidates: {
    control: false,
    description:
      "Other locations this file is told apart from; names the separating folders in the leaf's tooltip.",
  },
  onPathNavigate: {
    action: "pathNavigated",
    description:
      "Makes the crumbs buttons; with `pathSiblings`, a click opens that level's menu instead of navigating.",
  },
  pathIcon: {
    control: false,
    description:
      "Glyph before the file name; a sprite name or a caller's icon element.",
  },
  pathSiblings: {
    control: false,
    description:
      "Lists a folder level's siblings (sync or async) for its dropdown; selecting one navigates.",
  },
  symbols: {
    control: false,
    description: "The document's symbol tree; rendered after the file path.",
  },
  activeSymbolIds: {
    control: false,
    description: "Ids from the symbol tree down to the symbol at the cursor.",
  },
  onSymbolNavigate: {
    action: "symbolNavigated",
    description: "Reveals the symbol picked from a symbol crumb's menu.",
  },
  onSplit: {
    action: "split",
    description:
      "Shows the built-in Split editor action; the caller opens the second pane.",
  },
  splitAction: {
    control: false,
    description:
      "Overrides the built-in split action's fields, or drops it with `false`.",
  },
  copyPathAction: {
    control: false,
    description:
      "Overrides the built-in copy-path action, or drops it with `false`.",
  },
  onCopyPath: {
    control: false,
    description:
      "Receives the copy-path result, for a caller's toast or logging.",
  },
  dirty: {
    control: "boolean",
    description:
      "Unsaved marker by the file name; enables the built-in save action.",
  },
  onSave: {
    action: "save",
    description: "Ctrl/Cmd+S inside the editor, and the header's save action.",
  },
  onChange: {
    action: "changed",
    description: "Fires with the new full text on every user edit.",
  },
  actions: {
    control: false,
    description: "Icon actions for the header's end, rendered in order.",
  },
  saveAction: {
    control: false,
    description:
      "Overrides the built-in save action's fields, or drops it with `false`.",
  },
  headerExtra: {
    control: false,
    description: "Non-button content at the action strip's start.",
  },
  banner: {
    control: false,
    description: "Caller-owned notice row under the header.",
  },
  lsp: {
    control: false,
    description:
      "Language-server binding for this document; the kit attaches it on mount and releases it on unmount or replacement.",
  },
  loader: {
    control: false,
    description:
      "Injectable runtime loader; tests and the workbench inject a stub.",
  },
  monacoBase: {
    control: false,
    description:
      "Asset base of `dist/monaco/vs`; defaults to `<document.baseURI>monaco/vs/`.",
  },
  options: {
    control: false,
    description:
      "Extra monaco construction options, merged over the kit defaults.",
  },
} satisfies Meta<typeof CodeEditor>["argTypes"];
