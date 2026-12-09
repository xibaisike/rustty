import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { CodeEditor } from "../../../src/monaco/code-editor";
import {
  LspClient,
  type LspDisposable,
  type LspDocumentBinding,
  type LspTransport,
} from "../../../src/monaco/lsp";
import { docs, source } from "../../lib/story-docs";
import { codeEditorArgTypes } from "./utils";

const DOCUMENT_URI = "file:///workspace/src/todo.ts";
const ROOT_URI = "file:///workspace";

const SAMPLE = `type Todo = { id: string; title: string; done: boolean };

function pending(todos: Todo[]) {
  return todos.filter((todo) => !todo.done);
}

const todos: Todo[] = [];
pending(todos);
`;

/**
 * A scripted, in-memory language server: the story never spawns a process, but
 * the client sees the same three-method transport a WebSocket implementation
 * provides. It finishes the initialize handshake, publishes diagnostics when
 * the document opens, and answers completion, completion resolve, hover, and
 * documentSymbol requests.
 */
class ScriptedLspTransport implements LspTransport {
  private readonly messageListeners = new Set<(message: unknown) => void>();
  private readonly closeListeners = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private documentText = "";

  send(message: unknown): void {
    if (typeof message !== "object" || message === null) return;
    const wire = message as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    };
    if (typeof wire.method !== "string") return;
    this.handle(wire.method, wire.id, wire.params ?? {});
  }

  onMessage(listener: (message: unknown) => void): LspDisposable {
    this.messageListeners.add(listener);
    return {
      dispose: () => {
        this.messageListeners.delete(listener);
      },
    };
  }

  onClose(listener: () => void): LspDisposable {
    this.closeListeners.add(listener);
    return {
      dispose: () => {
        this.closeListeners.delete(listener);
      },
    };
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const listener of [...this.closeListeners]) listener();
  }

  private emit(message: unknown): void {
    for (const listener of [...this.messageListeners]) listener(message);
  }

  private respond(id: number | undefined, result: unknown): void {
    if (id === undefined) return;
    this.emit({ jsonrpc: "2.0", id, result });
  }

  private notify(method: string, params: unknown): void {
    this.emit({ jsonrpc: "2.0", method, params });
  }

  private later(callback: () => void, delay = 250): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, delay);
    this.timers.add(timer);
  }

  private handle(
    method: string,
    id: number | undefined,
    params: Record<string, unknown>,
  ): void {
    switch (method) {
      case "initialize":
        this.respond(id, {
          capabilities: {
            textDocumentSync: 2,
            completionProvider: { triggerCharacters: ["."] },
            hoverProvider: true,
            definitionProvider: true,
            documentSymbolProvider: true,
          },
          serverInfo: { name: "scripted-lsp", version: "1.0.0" },
        });
        return;
      case "initialized":
        return;
      case "textDocument/didOpen": {
        const textDocument = params.textDocument as
          | { uri?: string; text?: string }
          | undefined;
        const uri = textDocument?.uri;
        if (!uri) return;
        this.documentText = textDocument?.text ?? "";
        this.later(() => {
          this.notify("textDocument/publishDiagnostics", {
            uri,
            diagnostics: [
              {
                range: {
                  start: { line: 3, character: 33 },
                  end: { line: 3, character: 42 },
                },
                severity: 2,
                message:
                  "'todo' is known to be truthy here; prefer an explicit predicate.",
                source: "scripted-lsp",
              },
              {
                range: {
                  start: { line: 6, character: 6 },
                  end: { line: 6, character: 11 },
                },
                severity: 1,
                message: "'todos' is declared but never populated.",
                source: "scripted-lsp",
              },
            ],
          });
        });
        return;
      }
      case "textDocument/completion":
        this.respond(id, {
          isIncomplete: false,
          items: [
            {
              label: "done",
              kind: 10,
              detail: "boolean",
              documentation: {
                kind: "markdown",
                value: "Whether the todo is finished.",
              },
              insertText: "done",
              sortText: "1",
            },
            {
              label: "id",
              kind: 10,
              detail: "string",
              insertText: "id",
              sortText: "2",
            },
            {
              label: "title",
              kind: 10,
              detail: "string",
              insertText: "title",
              sortText: "3",
            },
          ],
        });
        return;
      case "completionItem/resolve":
        this.respond(id, {
          ...params,
          documentation: {
            kind: "markdown",
            value: `Resolved by the scripted server for \`${
              (params as { label?: string }).label ?? "item"
            }\`.`,
          },
        });
        return;
      case "textDocument/hover":
        this.respond(id, {
          contents: {
            kind: "markdown",
            value:
              "**pending(todos: Todo[]): Todo[]**\n\nReturns the todos that are not done yet.",
          },
        });
        return;
      case "textDocument/documentSymbol":
        this.respond(id, [
          {
            name: "Todo",
            kind: 26,
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 54 },
            },
            selectionRange: {
              start: { line: 0, character: 5 },
              end: { line: 0, character: 9 },
            },
          },
          {
            name: "pending",
            kind: 12,
            range: {
              start: { line: 2, character: 0 },
              end: { line: 4, character: 1 },
            },
            selectionRange: {
              start: { line: 2, character: 9 },
              end: { line: 2, character: 16 },
            },
          },
          {
            name: "todos",
            kind: 13,
            range: {
              start: { line: 6, character: 0 },
              end: { line: 6, character: 25 },
            },
            selectionRange: {
              start: { line: 6, character: 6 },
              end: { line: 6, character: 11 },
            },
          },
        ]);
        return;
      case "textDocument/definition": {
        const position = params.position as { line?: number } | undefined;
        // On a module specifier: resolve `./x` to the sibling `src/x.ts`;
        // `./missing` has no target, so the specifier stays plain text.
        const lineText = this.documentText.split("\n")[position?.line ?? -1];
        const specifier = /(?:from\s*|import\s*)["']([^"']+)["']/.exec(
          lineText ?? "",
        )?.[1];
        if (specifier) {
          if (specifier === "./missing") {
            this.respond(id, null);
            return;
          }
          const name = specifier.replace(/^\.\//, "");
          this.respond(id, [
            {
              uri: `file:///workspace/src/${name}.ts`,
              range: {
                start: { line: 0, character: 0 },
                end: { line: 0, character: 20 },
              },
            },
          ]);
          return;
        }
        // On the `pending(todos)` call line: the declaration in this file.
        if (position?.line === 7) {
          this.respond(id, [
            {
              targetUri: DOCUMENT_URI,
              targetRange: {
                start: { line: 2, character: 0 },
                end: { line: 4, character: 1 },
              },
              targetSelectionRange: {
                start: { line: 2, character: 9 },
                end: { line: 2, character: 16 },
              },
            },
          ]);
          return;
        }
        // Anywhere else (e.g. the `Todo` references): a foreign document.
        this.respond(id, [
          {
            uri: "file:///workspace/src/types.ts",
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 20 },
            },
          },
        ]);
        return;
      }
      default:
        // references/signatureHelp/formatting have no scripted answer; a real
        // server would return null or an empty result.
        this.respond(id, null);
    }
  }
}

function LspBoundEditor() {
  const [value, setValue] = useState(SAMPLE);
  const [openedResources, setOpenedResources] = useState<string[]>([]);
  const [session, setSession] = useState<{
    client: LspClient;
    binding: LspDocumentBinding;
  } | null>(null);

  useEffect(() => {
    const transport = new ScriptedLspTransport();
    const client = new LspClient(transport, {
      rootUri: ROOT_URI,
      clientInfo: { name: "ttyx-storybook", version: "0.0.0" },
    });
    const binding = client.document({
      documentUri: DOCUMENT_URI,
      languageId: "typescript",
      text: SAMPLE,
    });
    setSession({ client, binding });
    return () => {
      client.dispose();
      transport.close();
    };
  }, []);

  return (
    <CodeEditor
      value={value}
      onChange={setValue}
      language="typescript"
      path="src/todo.ts"
      rootLabel="workspace"
      lsp={session?.binding ?? null}
      onOpenResource={(uri, selection) => {
        setOpenedResources((log) => [
          ...log,
          selection ? `${uri}:${selection.line}:${selection.column}` : uri,
        ]);
        return true;
      }}
      headerExtra={
        <span className="text-[12px] text-muted-foreground">
          LSP: scripted server
        </span>
      }
      banner={
        <span className="text-[12px] text-muted-foreground">
          The server publishes two diagnostics when the document opens (red
          underline on line 7, warning on line 4). Trigger suggestions inside
          the function, hover <code>pending</code>, or press Ctrl/Cmd+Shift+O
          for the document symbols. Go to definition (F12) on{" "}
          <code>pending</code> in the last line jumps to its declaration; on{" "}
          <code>Todo</code> it delegates the foreign file to the log below.
          {openedResources.length > 0 && (
            <span className="block">
              Opened resources: {openedResources.join(", ")}
            </span>
          )}
        </span>
      }
    />
  );
}

/**
 * The same surface with an LSP binding attached: `lsp` is a
 * `LspDocumentBinding` the caller owns — here a document on a client riding a
 * scripted in-memory transport. Monaco's built-in TypeScript diagnostics are
 * muted while the document is bound, and the scripted server's are rendered as
 * model markers instead.
 */
const meta = {
  title: "Surfaces/CodeEditor/Lsp",
  component: CodeEditor,
  tags: ["autodocs"],
  args: {
    value: SAMPLE,
    language: "typescript",
    path: "src/todo.ts",
  },
  parameters: {
    ...docs(
      `A \`CodeEditor\` with the kit's transport-agnostic LSP client attached. The story supplies a scripted in-memory \`LspTransport\` (no process, no socket): it completes the \`initialize\` handshake, publishes diagnostics after \`didOpen\`, and answers completion, resolve, hover, and documentSymbol requests. The client mutes monaco's built-in TypeScript diagnostics for the bound document so only the server's markers appear.

The app implements its own transport (a WebSocket in ttyx), creates one \`LspClient\` per session, calls \`client.document(...)\` per open file, and passes the binding as \`lsp\`. The binding's lifetime belongs to the app: remove the prop to detach (\`unbind()\`), and dispose it when the session ends.`,
      `import { CodeEditor, LspClient } from "@ttyx/ui-kit/monaco";

const client = new LspClient(transport, { rootUri, clientInfo: { name: "ttyx" } });
const binding = client.document({
  documentUri: "file:///workspace/src/todo.ts",
  languageId: "typescript",
});

<CodeEditor value={source} onChange={setSource} language="typescript" lsp={binding} />;`,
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

export const BoundToScriptedServer: Story = {
  render: () => <LspBoundEditor />,
  ...source(`const client = new LspClient(transport, { rootUri: "file:///workspace" });
const binding = client.document({
  documentUri: "file:///workspace/src/todo.ts",
  languageId: "typescript",
});

<CodeEditor
  value={source}
  onChange={setSource}
  language="typescript"
  path="src/todo.ts"
  lsp={binding}
/>`),
};

/**
 * Definition navigation on the same scripted session: a same-file location
 * reveals in place, a foreign location is offered to `onOpenResource` (the
 * app opens the file there; the story logs it).
 */
export const DefinitionNavigation: Story = {
  render: () => <LspBoundEditor />,
  ...source(`<CodeEditor
  value={source}
  onChange={setSource}
  language="typescript"
  lsp={binding}
  onOpenResource={(uri, selection) => {
    // The app converts the file URI to a workspace path and opens it
    // at the selection; returning true accepts the navigation.
    openWorkspaceFile(uri, selection);
    return true;
  }}
/>`),
};

const IMPORT_SAMPLE = `import { Todo } from "./types";
import "./missing";

const todos: Todo[] = [];
`;

/**
 * Import-path links on the same scripted session: the kit's link provider
 * resolves each module specifier through definition, monaco underlines the
 * whole string on Ctrl/Cmd+hover, and a click rides the same navigation seam
 * as a definition jump (the story logs the foreign open).
 */
function ImportLinkEditor() {
  const [value, setValue] = useState(IMPORT_SAMPLE);
  const [openedResources, setOpenedResources] = useState<string[]>([]);
  const [session, setSession] = useState<{
    client: LspClient;
    binding: LspDocumentBinding;
  } | null>(null);

  useEffect(() => {
    const transport = new ScriptedLspTransport();
    const client = new LspClient(transport, {
      rootUri: ROOT_URI,
      clientInfo: { name: "ttyx-storybook", version: "0.0.0" },
    });
    const binding = client.document({
      documentUri: DOCUMENT_URI,
      languageId: "typescript",
      text: IMPORT_SAMPLE,
    });
    setSession({ client, binding });
    return () => {
      client.dispose();
      transport.close();
    };
  }, []);

  return (
    <CodeEditor
      value={value}
      onChange={setValue}
      language="typescript"
      path="src/todo.ts"
      rootLabel="workspace"
      lsp={session?.binding ?? null}
      onOpenResource={(uri, selection) => {
        setOpenedResources((log) => [
          ...log,
          selection ? `${uri}:${selection.line}:${selection.column}` : uri,
        ]);
        return true;
      }}
      headerExtra={
        <span className="text-[12px] text-muted-foreground">
          LSP: scripted server
        </span>
      }
      banner={
        <span className="text-[12px] text-muted-foreground">
          Ctrl/Cmd+hover <code>"./types"</code>: the whole specifier underlines
          as a link; clicking it delegates the target to the log below.{" "}
          <code>"./missing"</code> resolves to no location and stays plain text.
          {openedResources.length > 0 && (
            <span className="block">
              Opened resources: {openedResources.join(", ")}
            </span>
          )}
        </span>
      }
    />
  );
}

/**
 * Import-path links (add-lsp-import-path-links): module specifiers in an
 * LSP-bound document render as clickable links resolved through the
 * definition request; activation navigates through the editor's existing
 * location-navigation seam.
 */
export const ImportPathLinks: Story = {
  render: () => <ImportLinkEditor />,
  ...source(`<CodeEditor
  value={source}
  onChange={setSource}
  language="typescript"
  lsp={binding}
  onOpenResource={(uri, selection) => {
    // An import-link click arrives exactly like a definition jump.
    openWorkspaceFile(uri, selection);
    return true;
  }}
/>`),
};
