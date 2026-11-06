import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { DiffEditor } from "../../src/monaco/diff-editor";
import { docs, source } from "../lib/story-docs";

const BEFORE = `export function terminals(count) {
  return Array.from({ length: count - 1 }).map((_, i) => startTerminal(i));
}
`;

const AFTER = `export function terminals(count) {
  const ids = Array.from({ length: count }).map((_, i) => i);
  return ids.map((id) => startTerminal(id, { focus: id === 0 }));
}
`;

/** Mounts the real monaco runtime served from /monaco (build the artifact
 *  with `npm run build:monaco`; otherwise stories show the kit error chrome). */
const meta = {
  title: "Surfaces/DiffEditor",
  component: DiffEditor,
  tags: ["autodocs"],
  args: {
    original: BEFORE,
    modified: AFTER,
    language: "javascript",
    path: "packages/ui/src/editor.ts",
  },
  parameters: {
    ...docs(
      `A read-only monaco diff with the same header chrome as \`CodeEditor\`: the VSCode breadcrumb bar, built-in copy-path (and split, when \`onSplit\` is given), caller actions and an optional banner. The two documents are owned by the caller and never edited here; a change in props re-renders the diff.

\`unified\` (default \`true\`) is the single-pane inline shape the app has always used; \`unified={false}\` gives side-by-side. A layout toggle belongs in \`actions\`, as toggled icon buttons, so the choice is visible and keyboard reachable.`,
      `import { DiffEditor } from "@ttyx/ui-kit";

<DiffEditor
  original={before}
  modified={after}
  language="typescript"
  path="src/editor.ts"
  unified={!sideBySide}
  actions={[
    { id: "inline", icon: "layout-column", label: "Inline diff", toggled: !sideBySide, onSelect: () => setSideBySide(false) },
    { id: "side", icon: "layout-row", label: "Side-by-side diff", toggled: sideBySide, onSelect: () => setSideBySide(true) },
  ]}
/>;`,
    ),
    layout: "fullscreen",
  },
  argTypes: {
    original: {
      control: "text",
      description: "Original (left/base) document text.",
    },
    modified: {
      control: "text",
      description: "Modified (right/target) document text.",
    },
    language: {
      control: "text",
      description: "Monaco language id applied to both documents.",
    },
    unified: {
      control: "boolean",
      description: "Single-pane inline layout; false for side-by-side.",
      table: { defaultValue: { summary: "true" } },
    },
    readOnly: {
      control: "boolean",
      description: "Both sides read-only (the app's diff viewer).",
      table: { defaultValue: { summary: "true" } },
    },
    path: {
      control: "text",
      description: "Document path shown as the header's breadcrumbs.",
    },
    rootLabel: {
      control: "text",
      description: "Overrides the root crumb's label.",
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
      description: "Glyph before the file name; a sprite name or a caller's icon element.",
    },
    pathSiblings: {
      control: false,
      description:
        "Lists a folder level's siblings (sync or async) for its dropdown; selecting one navigates.",
    },
    symbols: {
      control: false,
      description: "The modified document's symbol tree; rendered after the path.",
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
      description: "Shows the built-in Split editor action; the caller opens the second pane.",
    },
    splitAction: {
      control: false,
      description: "Overrides the built-in split action's fields, or drops it with `false`.",
    },
    copyPathAction: {
      control: false,
      description: "Overrides the built-in copy-path action, or drops it with `false`.",
    },
    onCopyPath: {
      control: false,
      description: "Receives the copy-path result, for a caller's toast or logging.",
    },
    actions: {
      control: false,
      description: "Icon actions for the header's end, e.g. the layout toggle.",
    },
    headerExtra: {
      control: false,
      description: "Non-button content at the action strip's start.",
    },
    banner: {
      control: false,
      description: "Caller-owned notice row under the header.",
    },
    loader: {
      control: false,
      description: "Injectable runtime loader; tests inject a stub.",
    },
    monacoBase: {
      control: false,
      description: "Asset base of `dist/monaco/vs`.",
    },
    options: {
      control: false,
      description: "Extra monaco diff construction options.",
    },
  },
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
} satisfies Meta<typeof DiffEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Inline/unified layout — the shape the app's diff viewer keeps. */
export const Unified: Story = {
  ...source(
    `<DiffEditor original={before} modified={after} language="javascript" />`,
  ),
};

export const SideBySide: Story = {
  args: { unified: false },
  ...source(
    `<DiffEditor original={before} modified={after} language="javascript" unified={false} />`,
  ),
};

/** Header actions driving the layout: the caller's toggle pair, each one a
 *  pressed state, above the same unified canvas. */
export const WithLayoutActions: Story = {
  render: (args) => {
    const [sideBySide, setSideBySide] = useState(false);
    return (
      <DiffEditor
        {...args}
        original={BEFORE}
        modified={AFTER}
        unified={!sideBySide}
        actions={[
          {
            id: "inline",
            icon: "layout-column",
            label: "Inline diff",
            toggled: !sideBySide,
            onSelect: () => setSideBySide(false),
          },
          {
            id: "side",
            icon: "layout-row",
            label: "Side-by-side diff",
            toggled: sideBySide,
            onSelect: () => setSideBySide(true),
          },
        ]}
      />
    );
  },
  ...source(`const [sideBySide, setSideBySide] = useState(false);

<DiffEditor
  original={before}
  modified={after}
  unified={!sideBySide}
  actions={[
    { id: "inline", icon: "layout-column", label: "Inline diff", toggled: !sideBySide, onSelect: () => setSideBySide(false) },
    { id: "side", icon: "layout-row", label: "Side-by-side diff", toggled: sideBySide, onSelect: () => setSideBySide(true) },
  ]}
/>`),
};

/** Synthetic state: a loader that rejects without the artifact. */
export const LoadFailure: Story = {
  args: {
    loader: () =>
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("story-only failure")), 400),
      ),
  },
  ...source(`<DiffEditor
  original={before}
  modified={after}
  loader={() => Promise.reject(new Error("chunk failed"))}
/>`),
};
