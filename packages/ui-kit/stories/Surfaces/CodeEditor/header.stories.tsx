import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../../src/components/button";
import { CodeEditor } from "../../../src/monaco/code-editor";
import { docs, source } from "../../lib/story-docs";
import { codeEditorArgTypes, SAMPLE } from "./utils";

const meta = {
  title: "Surfaces/CodeEditor/Header",
  component: CodeEditor,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      "The header chrome with everything switched on. `path` + `rootLabel` render the breadcrumb bar, `dirty` adds the unsaved marker and enables the built-in save action, `onSplit` shows split (`splitAction` overrides or drops it, `copyPathAction` the same for copy path), `actions` adds the caller's icon buttons in order and `saveAction` overrides or drops the save button. `headerExtra` takes non-button content at the action strip's start, and `banner` puts a caller-owned notice row under the header. Every verb is an intent callback: the kit never saves, splits or copies on its own.",
      `import { CodeEditor } from "@ttyx/ui-kit";

<CodeEditor
  value={source}
  onChange={setSource}
  path="src/monaco/code-editor.tsx"
  dirty
  onSplit={() => splitEditor()}
  actions={[
    { id: "wrap", icon: "arrow-down-s", label: "Soft wrap", toggled: wrap, onSelect: toggleWrap },
  ]}
  banner={<span>File changed on the server. <Button>Reload</Button></span>}
  onSave={save}
/>;`,
    ),
    layout: "fullscreen",
  },
  argTypes: codeEditorArgTypes,
  args: { value: SAMPLE, language: "json", path: "src/main.ts" },
  decorators: [
    (Story) => (
      <div
        style={{
          height: 360,
          width: "100%",
          padding: "0 12px",
          boxSizing: "border-box",
        }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CodeEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Full header anatomy: the breadcrumb bar, unsaved marker, the built-in
 *  split and copy-path verbs, a caller-owned toggle, save last, and a notice
 *  row under the header. */
export const HeaderActions: Story = {
  args: {
    language: "typescript",
    value: `export function kit(id: string) {\n  return id;\n}\n`,
    path: "packages/ui-kit/src/monaco/code-editor.tsx",
    rootLabel: "ttyx",
    dirty: true,
    onSplit: () => alert("open a second pane for this document"),
    onSave: () => alert("save intent"),
    actions: [
      {
        id: "wrap",
        icon: "arrow-down-s",
        label: "Soft wrap",
        toggled: true,
        onSelect: () => alert("soft wrap"),
      },
    ],
    banner: (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span>File changed on the server.</span>
        <Button size="xs" variant="ghost" onClick={() => alert("reload")}>
          Reload
        </Button>
        <Button size="xs" variant="ghost" onClick={() => alert("overwrite")}>
          Overwrite
        </Button>
      </span>
    ),
  },
  ...source(`<CodeEditor
  value={source}
  onChange={setSource}
  path="src/monaco/code-editor.tsx"
  dirty
  onSplit={() => splitEditor()}
  actions={[
    { id: "wrap", icon: "arrow-down-s", label: "Soft wrap", toggled: wrap, onSelect: toggleWrap },
  ]}
  banner={<span>File changed on the server. <Button>Reload</Button></span>}
  onSave={save}
/>`),
};
