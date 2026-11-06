import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { CodeEditor } from "../../src/monaco/code-editor";
import { docs, source } from "../lib/story-docs";
import { codeEditorArgTypes, SAMPLE } from "./CodeEditor/utils";

/**
 * Defaults mount the real monaco runtime: Storybook serves dist/monaco as
 * `/monaco` (see .storybook/main.ts), and the component's default base
 * `<document.baseURI>monaco/vs/` resolves from there. Run `npm run
 * build:monaco` first — otherwise stories render the kit's error chrome,
 * which doubles as a visible reminder the artifact is missing.
 */
const meta = {
  title: "Surfaces/CodeEditor",
  component: CodeEditor,
  tags: ["autodocs"],
  args: {
    value: SAMPLE,
    language: "json",
    path: "config/packages/ui/kit.json",
    onSave: () =>
      alert("save intent (Ctrl/Cmd+S inside the editor, or the header action)"),
    onSplit: () => alert("open a second pane for this document"),
  },
  parameters: {
    ...docs(
      `A monaco editor with the kit's VSCode-shaped header: a breadcrumb bar (chevrons, file glyph), the unsaved marker, built-in split and copy-path actions, caller actions, and a save action driven by \`Ctrl/Cmd+S\`. The component owns the editor buffer; the caller owns the document. A changed \`value\` replaces the buffer in place, and \`onChange\` reports the new full text on every keystroke.

The header is optional but consistent: \`path\` + \`rootLabel\` render the breadcrumbs, \`pathCandidates\` names the folders that disambiguate same-named files in the leaf's tooltip, \`onSplit\` enables split, \`copyPathAction={false}\` drops copy path, \`actions\` adds icon buttons, \`saveAction={false}\` drops the save button, and \`banner\` adds a notice row. The monaco runtime is fetched from \`dist/monaco/vs\`; inject a \`loader\` in tests or prop up a loading/failure state.`,
      `import { CodeEditor } from "@ttyx/ui-kit";

const [source, setSource] = useState(text);

<CodeEditor
  value={source}
  onChange={setSource}
  language="typescript"
  path="src/main.ts"
  rootLabel="ttyx"
  dirty={source !== text}
  onSave={() => save(source)}
  onSplit={() => splitEditor()}
/>;`,
    ),
    layout: "fullscreen",
  },
  argTypes: codeEditorArgTypes,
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

export const Ready: Story = {
  ...source(
    `<CodeEditor value={json} language="json" path="config/packages/ui/kit.json" />`,
  ),
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  ...source(`<CodeEditor value={json} language="json" readOnly />`),
};

/** The caller's state is the source of truth: `onChange` writes it back and
 *  the same value prop returns; the editor does not fork its buffer. */
export const FollowsExternalContent: Story = {
  render: (args) => {
    const [value, setValue] = useState(SAMPLE);
    return (
      <CodeEditor {...args} value={value} onChange={(next) => setValue(next)} />
    );
  },
  ...source(`const [value, setValue] = useState(SAMPLE);

<CodeEditor value={value} onChange={setValue} language="json" />`),
};

/** Monaco's own language services provide completion and diagnostics. */
export const TypeScriptIntelligence: Story = {
  args: {
    language: "typescript",
    value: `const numbers = [1, 2, 3];\nconst texted: string[] = numbers.map((n) => n.toFixed());\n`,
  },
  ...source(`<CodeEditor
  language="typescript"
  value={"const numbers = [1, 2, 3];\\nconst texted: string[] = numbers.map((n) => n.toFixed());"}
/>`),
};

/** Synthetic states: a loader that never resolves / rejects (no artifact needed).
 *  Both keep the header row up — the document the caller named stays readable
 *  while the runtime resolves and after it fails. */
export const Loading: Story = {
  args: { loader: () => new Promise(() => {}) },
  ...source(
    `<CodeEditor value={source} loader={() => new Promise(() => {})} />`,
  ),
};

export const LoadFailure: Story = {
  args: {
    loader: () =>
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("story-only failure")), 400),
      ),
  },
  ...source(`<CodeEditor
  value={source}
  loader={() => Promise.reject(new Error("chunk failed"))}
/>`),
};
