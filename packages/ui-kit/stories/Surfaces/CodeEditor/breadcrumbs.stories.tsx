import type { Meta, StoryObj } from "@storybook/react";

import { CodeEditor } from "../../../src/monaco/code-editor";
import { docs, source } from "../../lib/story-docs";
import { codeEditorArgTypes, SAMPLE } from "./utils";

const meta = {
  title: "Surfaces/CodeEditor/Breadcrumbs",
  component: CodeEditor,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      "Navigation through the path. With `onPathNavigate` every crumb is a button; add `pathSiblings` and a click opens that level's menu instead — the file name included, so a folder level can be opened in place. A sibling list can be sync or async and marks the `current` entry. The symbol trail follows the file name: `symbols` is the document's tree, `activeSymbolIds` the chain from the root down to the symbol at the cursor, and `onSymbolNavigate` reveals a pick. `pathCandidates` disambiguates: when another file shares the leaf name, the leaf's tooltip names the folders that tell them apart while every folder stays visible in the trail.",
      `import { CodeEditor } from "@ttyx/ui-kit";

<CodeEditor
  path="src/theme/service.ts"
  rootLabel="ttyx"
  pathSiblings={listSiblings}
  onPathNavigate={(path) => open(path)}
  symbols={documentSymbols}
  activeSymbolIds={activeSymbolIds}
  onSymbolNavigate={(id) => revealSymbol(id)}
/>;`,
    ),
    layout: "fullscreen",
  },
  argTypes: codeEditorArgTypes,
  args: { value: SAMPLE, language: "json", path: "src/theme/service.ts" },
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

/** VSCode-style navigation: every crumb drops down its level's siblings, the
 *  file name included; choosing a folder opens its contents in place. The
 *  language service's symbol trail follows the file name, each symbol level
 *  dropping down its own siblings and members. */
export const BreadcrumbsNavigation: Story = {
  args: {
    language: "typescript",
    value: `export class ThemeService {\n  resolve() {}\n  apply() {}\n}\n`,
    path: "src/theme/service.ts",
    rootLabel: "ttyx",
    pathSiblings: (path: string) =>
      ({
        "": [
          { path: "src", name: "src", folder: true },
          { path: "package.json", name: "package.json" },
        ],
        src: [
          { path: "src/theme", name: "theme", folder: true },
          { path: "src/main.ts", name: "main.ts" },
        ],
        "src/theme": [
          { path: "src/theme/service.ts", name: "service.ts", current: true },
          { path: "src/theme/tokens.ts", name: "tokens.ts" },
        ],
      })[path] ?? [],
    onPathNavigate: (path: string) => alert(`open ${path || "workspace"}`),
    symbols: [
      {
        id: "theme-service",
        name: "ThemeService",
        children: [
          { id: "resolve", name: "resolve" },
          { id: "apply", name: "apply" },
        ],
      },
      { id: "create", name: "createThemeService" },
    ],
    activeSymbolIds: ["theme-service", "resolve"],
    onSymbolNavigate: (id: string) => alert(`reveal symbol ${id}`),
  },
  ...source(`<CodeEditor
  path="src/theme/service.ts"
  rootLabel="ttyx"
  pathSiblings={listSiblings}
  onPathNavigate={(path) => open(path)}
  symbols={documentSymbols}
  activeSymbolIds={["theme-service", "resolve"]}
  onSymbolNavigate={(id) => revealSymbol(id)}
/>`),
};

/** Two open files sharing a leaf name: the shortest run of folders that tells
 *  them apart is named in the leaf's tooltip, while every folder stays visible
 *  in the breadcrumb trail. */
export const DisambiguatedPath: Story = {
  args: {
    value: `{\n  "name": "ttyx"\n}\n`,
    language: "json",
    path: "packages/ui/src/index.ts",
    pathCandidates: ["packages/web/src/index.ts"],
    onPathNavigate: (path: string) => alert(`navigate ${path || "workspace"}`),
  },
  ...source(`<CodeEditor
  path="packages/ui/src/index.ts"
  pathCandidates={["packages/web/src/index.ts"]}
  onPathNavigate={(path) => open(path)}
/>`),
};
