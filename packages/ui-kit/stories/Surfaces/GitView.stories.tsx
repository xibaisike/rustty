import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import { Icon } from "../../src/icon/Icon";
import { GitView } from "../../src/surfaces/git-view/git-view";
import type {
  CommitState,
  GitChange,
  GitChangeAction,
  RepositoryState,
} from "../../src/surfaces/git-view/types";
import { docs, source } from "../lib/story-docs";
import { CHANGES, gitViewArgTypes, READY } from "./GitView/utils";

const meta = {
  title: "Surfaces/GitView",
  component: GitView,
  tags: ["autodocs"],
  parameters: docs(
    "The whole source-control surface: a repository header (name, branch, ahead/behind), the changes column, the commit box, and the diff pane the consumer owns. Discovery state drives the empty frames — no repository offers initialize, a discovery error offers retry, a clean tree keeps the box and explains why it is disabled. Nothing here runs git; every verb is an intent callback.",
    `import { GitView } from "@ttyx/ui-kit";

<GitView
  repository={{ state: "ready", repository: "ttyx", branch: "main", ahead: 2, behind: 1 }}
  changes={changes}
  selectedPath={selected}
  pendingPaths={pending}
  message={message}
  commit={commit}
  onSelect={(change) => setSelected(change.path)}
  onAction={(change, action) => mutate(change, action)}
  onMessageChange={setMessage}
  onCommit={commitNow}
  onInitialize={() => init()}
  onRetry={() => retryDiscovery()}
>
  <DiffPane path={selected} />
</GitView>;`,
  ),
  argTypes: gitViewArgTypes,
  args: { changes: [] },
} satisfies Meta<typeof GitView>;
export default meta;
type Story = StoryObj<typeof meta>;

function DiffPane({ path }: { path: string | null }) {
  return (
    <div className="flex h-full flex-col">
      <p className="border-b px-3 py-1 typography-ui-label text-muted-foreground">
        {path ?? "nothing selected"}
      </p>
      <pre className="min-h-0 flex-1 overflow-auto p-3 typography-code">{`@@ -12,7 +12,9 @@\n-    let old = 1;\n+    let surface = GitView::new();\n+    surface.render();`}</pre>
    </div>
  );
}

/** The worked holder: a panel that owns selection and reads the intent log. */
function RepositoryHolder({
  repository = READY,
  changes = CHANGES,
}: {
  repository?: RepositoryState;
  changes?: readonly GitChange[];
}) {
  const [selected, setSelected] = useState<string | null>(
    changes[0]?.path ?? null,
  );
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<readonly string[]>([]);
  const [log, setLog] = useState<string[]>([]);

  const note = (entry: string) =>
    setLog((current) => [entry, ...current].slice(0, 6));

  const commit: CommitState =
    changes.length === 0
      ? { status: "blocked", reason: "Stage a change to commit" }
      : message.trim().length === 0
        ? { status: "blocked", reason: "Write a message first" }
        : pending.length > 0
          ? { status: "busy", reason: "Committing…" }
          : { status: "ready" };

  return (
    <div className="flex h-[26rem] w-full max-w-3xl gap-3">
      <GitView
        repository={repository}
        changes={changes}
        selectedPath={selected}
        pendingPaths={pending}
        message={message}
        commit={commit}
        onSelect={(change) => {
          setSelected(change.path);
          note(`select ${change.path}`);
        }}
        onAction={(change, action: GitChangeAction) => {
          setPending((current) => [...current, change.path]);
          note(`${action} ${change.path}`);
          setTimeout(
            () =>
              setPending((current) => current.filter((p) => p !== change.path)),
            700,
          );
        }}
        onMessageChange={setMessage}
        onCommit={(value) => note(`commit “${value}”`)}
        onToggleGroup={(group, open) =>
          note(`${group} ${open ? "opened" : "closed"}`)
        }
        onToggleDirectory={(path, open) =>
          note(`${path} ${open ? "opened" : "closed"}`)
        }
        onInitialize={() => note("git init")}
        onRetry={() => note("retry discovery")}
        headerActions={
          <Button size="xs" variant="ghost" aria-label="Fetch">
            <Icon name="restart" className="size-3.5" />
          </Button>
        }
        changesHeader={
          <>
            <span className="typography-ui-label font-medium">Changes</span>
            <div className="flex-1" />
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Stage all"
              onClick={() => note("stage all")}
            >
              <Icon name="add" className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Discard all"
              onClick={() => note("discard all")}
            >
              <Icon name="arrow-go-back" className="size-3.5" />
            </Button>
          </>
        }
        toolbar={
          <>
            <Button size="xs" variant="ghost">
              Stage all
            </Button>
            <Button size="xs" variant="ghost">
              Commit & push
            </Button>
          </>
        }
      >
        <DiffPane path={selected} />
      </GitView>

      <aside className="flex w-52 shrink-0 flex-col gap-2 typography-meta text-muted-foreground">
        <h3 className="typography-ui-label font-medium text-foreground">
          Intent log
        </h3>
        <ol className="flex flex-col gap-1">
          {log.length === 0 ? (
            <li>Nothing yet — pick a change.</li>
          ) : (
            log.map((entry) => <li key={entry}>{entry}</li>)
          )}
        </ol>
      </aside>
    </div>
  );
}

export const Populated: Story = {
  render: () => <RepositoryHolder />,
  ...source(`<GitView
  repository={{ state: "ready", repository: "ttyx", branch: "main", ahead: 2, behind: 1 }}
  changes={changes}
  selectedPath={selected}
  message={message}
  commit={commit}
  onSelect={(change) => setSelected(change.path)}
  onAction={(change, action) => mutate(change, action)}
  onMessageChange={setMessage}
  onCommit={commitNow}
  headerActions={<Button size="xs" variant="ghost" aria-label="Fetch"><Icon name="restart" /></Button>}
  toolbar={<><Button size="xs" variant="ghost">Stage all</Button></>}
>
  <DiffPane path={selected} />
</GitView>`),
};

/** The sidebar-shaped read-only host: everything reads, nothing mutates. */
function ReadOnlyHolder() {
  const [selected, setSelected] = useState<string | null>(
    CHANGES[0]?.path ?? null,
  );

  return (
    <div className="h-[26rem] w-full max-w-sm">
      <GitView
        readOnly
        repository={READY}
        changes={CHANGES}
        changesWidth="100%"
        selectedPath={selected}
        onSelect={(change) => setSelected(change.path)}
        headerActions={
          <Button size="xs" variant="ghost" aria-label="Refresh">
            <Icon name="restart" className="size-3.5" />
          </Button>
        }
      />
    </div>
  );
}

/** A repository host that can only read: rows carry no mutations and the
 * commit box stays out. */
export const ReadOnly: Story = {
  render: () => <ReadOnlyHolder />,
  ...source(`<GitView
  readOnly
  repository={{ state: "ready", repository: "ttyx", branch: "main", ahead: 2, behind: 1 }}
  changes={changes}
  changesWidth="100%"
  selectedPath={selected}
  onSelect={(change) => setSelected(change.path)}
  headerActions={<Button size="xs" variant="ghost" aria-label="Refresh"><Icon name="restart" className="size-3.5" /></Button>}
/>`),
};

/** Nothing to commit: the box stays visible and says why it is disabled. */
export const Clean: Story = {
  render: () => <RepositoryHolder changes={[]} />,
  ...source(
    `<GitView repository={repository} changes={[]} message={message} commit={{ status: "blocked", reason: "Stage a change to commit" }} />`,
  ),
};

/** The directory is not a repository. */
export const NoRepository: Story = {
  render: () => <RepositoryHolder repository={{ state: "noRepository" }} />,
  ...source(
    `<GitView repository={{ state: "noRepository" }} onInitialize={() => init()} />`,
  ),
};

/** Discovery failed; the caller's message wins. */
export const DiscoveryError: Story = {
  render: () => (
    <RepositoryHolder
      repository={{ state: "error", message: "git: not a valid repository" }}
    />
  ),
  ...source(`<GitView
  repository={{ state: "error", message: "git: not a valid repository" }}
  onRetry={() => retryDiscovery()}
/>`),
};
