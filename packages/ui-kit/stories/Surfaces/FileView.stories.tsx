import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";

import { Button } from "../../src/components/button";
import { Icon } from "../../src/icon/Icon";
import { FileView } from "../../src/surfaces/file-view/file-view";
import type { FileNode } from "../../src/surfaces/file-view/types";
import { docs, source } from "../lib/story-docs";
import {
  actionsFor,
  fileViewArgTypes,
  LAZY_CHILDREN,
  SEED,
} from "./FileView/utils";

const meta = {
  title: "Surfaces/FileView",
  component: FileView,
  tags: ["autodocs"],
  parameters: docs(
    "The whole file surface: a path header, the caller's toolbar, a controlled tree beside a pane the consumer owns. Each region scrolls on its own and nothing here reads or writes data — expansion, selection and in-flight directories live in the caller, and every interaction is an intent callback.",
    `import { FileView } from "@ttyx/ui-kit";

<FileView
  nodes={nodes}
  expandedPaths={expanded}
  selectedPath={selected}
  path={selected ?? ""}
  rowActions={(node) => rowActions(node)}
  onSelect={(node) => setSelected(node.path)}
  onToggle={(node, open) => setExpanded(toggle(open, node.path))}
  onRequestChildren={(node) => load(node)}
  onNavigate={(path) => open(path)}
>
  <Editor path={selected} />
</FileView>;`,
  ),
  argTypes: fileViewArgTypes,
  args: { nodes: [] },
} satisfies Meta<typeof FileView>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The worked state-holder: this component owns expansion, selection and which
 * directories are in flight, exactly as a consuming panel would, and the
 * surface only reports intent.
 */
function WorkspaceHolder() {
  const [expanded, setExpanded] = useState<readonly string[]>(["src"]);
  const [pending, setPending] = useState<readonly string[]>([]);
  const [selected, setSelected] = useState<string | null>("src/api.rs");
  const [loaded, setLoaded] = useState<Record<string, readonly FileNode[]>>({});
  const [log, setLog] = useState<string[]>([]);

  const nodes = useMemo(() => {
    const withChildren = (list: readonly FileNode[]): readonly FileNode[] =>
      list.map((node) => ({
        ...node,
        children:
          node.type === "directory"
            ? (loaded[node.path] ?? node.children)
            : node.children,
      }));
    return withChildren(SEED);
  }, [loaded]);

  const note = (message: string) =>
    setLog((current) => [message, ...current].slice(0, 6));

  return (
    <div className="flex h-[26rem] w-full max-w-3xl gap-3">
      <FileView
        nodes={nodes}
        expandedPaths={expanded}
        pendingPaths={pending}
        selectedPath={selected}
        path={selected ?? ""}
        candidates={[
          "packages/app/package.json",
          "packages/ui-kit/package.json",
        ]}
        rowActions={(node) => actionsFor(node, note)}
        onSelect={(node) => {
          setSelected(node.path);
          note(`select ${node.path}`);
        }}
        onActivate={(node) => note(`activate ${node.path}`)}
        onToggle={(node, open) => {
          setExpanded((current) =>
            open
              ? [...current, node.path]
              : current.filter((p) => p !== node.path),
          );
          note(`${open ? "expand" : "collapse"} ${node.path}`);
        }}
        onRequestChildren={(node) => {
          setPending((current) => [...current, node.path]);
          note(`load ${node.path}`);
          // A caller's fetch resolves here; the fixture answers in a tick.
          setTimeout(() => {
            setLoaded((current) => ({
              ...current,
              [node.path]: LAZY_CHILDREN[node.path] ?? [],
            }));
            setPending((current) => current.filter((p) => p !== node.path));
          }, 600);
        }}
        onNavigate={(path) => note(`navigate ${path || "workspace"}`)}
        headerActions={
          <Button size="xs" variant="ghost" aria-label="Refresh">
            <Icon name="restart" className="size-3.5" />
          </Button>
        }
        toolbar={
          <>
            <Button size="xs" variant="ghost">
              All
            </Button>
            <Button size="xs" variant="ghost">
              Changes only
            </Button>
          </>
        }
      >
        <div className="flex h-full flex-col gap-2 bg-[var(--surface-muted)] p-3 typography-code">
          <p className="typography-ui-label text-muted-foreground">
            {selected ?? "no file"}
          </p>
          <pre className="min-h-0 flex-1 overflow-auto">{`fn main() {\n    let surface = FileView::new();\n    surface.serve();\n}`}</pre>
        </div>
      </FileView>

      <aside className="flex w-56 shrink-0 flex-col gap-2 typography-meta text-muted-foreground">
        <h3 className="typography-ui-label font-medium text-foreground">
          Intent log
        </h3>
        <ol className="flex flex-col gap-1">
          {log.length === 0 ? (
            <li>Nothing yet — hover a row.</li>
          ) : (
            log.map((entry) => <li key={entry}>{entry}</li>)
          )}
        </ol>
      </aside>
    </div>
  );
}

export const Populated: Story = {
  render: () => <WorkspaceHolder />,
  ...source(`const [expanded, setExpanded] = useState(["src"]);
const [selected, setSelected] = useState<string | null>("src/api.rs");

<FileView
  nodes={nodes}
  expandedPaths={expanded}
  selectedPath={selected}
  path={selected ?? ""}
  candidates={["packages/app/package.json"]}
  rowActions={(node) => actionsFor(node, note)}
  onSelect={(node) => setSelected(node.path)}
  onToggle={(node, open) => setExpanded((current) => (open ? [...current, node.path] : current.filter((p) => p !== node.path)))}
  onRequestChildren={(node) => load(node)}
  onNavigate={(path) => note(\`navigate \${path || "workspace"}\`)}
  headerActions={<Button size="xs" variant="ghost" aria-label="Refresh"><Icon name="restart" /></Button>}
  toolbar={<><Button size="xs" variant="ghost">All</Button><Button size="xs" variant="ghost">Changes only</Button></>}
>
  <Editor path={selected} />
</FileView>`),
};

/** No tree at all: the surface is just a frame around the caller's pane. */
export const PaneOnly: Story = {
  render: () => (
    <div className="h-72 w-[28rem]">
      <FileView nodes={SEED} showTree={false} path="src/ws.rs">
        <div className="flex h-full items-center justify-center typography-ui-label text-muted-foreground">
          the editor lives here
        </div>
      </FileView>
    </div>
  ),
  ...source(`<FileView nodes={nodes} showTree={false} path="src/ws.rs">
  <Editor path="src/ws.rs" />
</FileView>`),
};
