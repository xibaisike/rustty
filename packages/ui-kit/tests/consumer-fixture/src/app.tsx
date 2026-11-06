import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FileView,
  GitView,
  Icon,
  UiKitProvider,
  cn,
} from "@ttyx/ui-kit";
// Editor subpath: compiles from kit source like everything else. The runtime
// itself must NOT be inlined here — check.mjs asserts the bundle stays free
// of monaco code (it lazy-loads from the served static artifact instead).
import { CodeEditor, DiffEditor } from "@ttyx/ui-kit/monaco";

/** Uses primitives, the icon sprite, the provider seam, and the style entry. */
export function App() {
  void CodeEditor;
  void DiffEditor;
  return (
    <UiKitProvider strings={{ close: "Close this" }}>
      <main className={cn("oc-surface-elevated flex flex-col gap-3 p-6 typography-ui-label")}>
        <Button variant="outline">
          <Icon name="check" /> Connected
        </Button>
        <Card className="w-64">
          <CardContent>raised card</CardContent>
        </Card>
        <Dialog>
          <DialogTrigger asChild>
            <Button>Open</Button>
          </DialogTrigger>
          <DialogContent className="max-w-xs">
            <DialogHeader>
              <DialogTitle>Fixture dialog</DialogTitle>
            </DialogHeader>
          </DialogContent>
        </Dialog>

        {/* Surfaces: the class set a consuming app gets from them. */}
        <FileView
          nodes={[
            {
              path: "src",
              name: "src",
              type: "directory",
              badge: { modified: 1, added: 0 },
              children: [{ path: "src/app.ts", name: "app.ts", type: "file", status: "git-modified" }],
            },
          ]}
          expandedPaths={["src"]}
          selectedPath="src/app.ts"
          path="src/app.ts"
          rowActions={(node) => [{ id: "open", label: "Open", onSelect: () => node.path }]}
        >
          <pre>editor pane</pre>
        </FileView>

        <GitView
          repository={{ state: "ready", repository: "ttyx", branch: "main" }}
          changes={[{ path: "src/app.ts", states: ["unstaged"], index: " ", working_dir: "M" }]}
          commit={{ status: "ready" }}
          message="Fixture"
        >
          <pre>diff pane</pre>
        </GitView>
      </main>
    </UiKitProvider>
  );
}
