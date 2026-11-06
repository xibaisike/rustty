/**
 * The workspace-file half of the chat cell's `@` menu: the host-injected
 * WorkspaceFilePort lists the cwd, folders expand lazily, the top search
 * field narrows both files and cells, and accepting a file inserts a path
 * token WITHOUT registering a cell ref.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { PromptEditor } from "../../src/views/PromptEditor";
import type {
  WorkspaceEntry,
  WorkspaceFilePort,
} from "../../src/workspace/fileTree";

const TREE: Record<string, WorkspaceEntry[]> = {
  "": [
    { name: "src", path: "src", kind: "directory" },
    { name: "README.md", path: "README.md", kind: "file" },
  ],
  src: [
    { name: "main.ts", path: "src/main.ts", kind: "file" },
    { name: "nested", path: "src/nested", kind: "directory" },
  ],
};

function setup(options: { cellCwd?: string } = {}) {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  model.insertMarkdownCell({ text: "# design-notes" });
  const consumer = model.insertAgentCell({ prompt: "" });
  if (options.cellCwd !== undefined) {
    model.setCellCwd(consumer, options.cellCwd);
  }
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  const listDirectory = vi.fn(
    async (path: string): Promise<WorkspaceEntry[]> => TREE[path] ?? [],
  );
  const port: WorkspaceFilePort = { listDirectory };
  render(
    <NotebookContextProvider controller={controller} workspaceFiles={port}>
      <PromptEditor cellId={consumer} />
    </NotebookContextProvider>,
  );
  const textarea = screen.getByLabelText(
    `prompt ${consumer}`,
  ) as HTMLTextAreaElement;
  return { model, consumer, textarea, listDirectory };
}

function labels(): string[] {
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map(
      (option) => option.querySelector(".xk-mention-label")?.textContent ?? "",
    );
}

describe("PromptEditor — workspace file tree", () => {
  it("uses the cell's workspace override as the tree root", async () => {
    const user = userEvent.setup();
    const { textarea, listDirectory } = setup({ cellCwd: "/ws/sub" });
    await user.click(textarea);
    await user.keyboard("@");
    await waitFor(() =>
      expect(listDirectory).toHaveBeenCalledWith("", { cwd: "/ws/sub" }),
    );
  });

  it("loads the cwd root and expands folders lazily on click", async () => {
    const user = userEvent.setup();
    const { model, consumer, textarea, listDirectory } = setup();

    await user.click(textarea);
    await user.type(textarea, "@");
    expect(await screen.findByText("@README.md")).toBeInTheDocument();
    expect(labels()).toEqual(["src", "@README.md", "@design-notes"]);
    expect(listDirectory).toHaveBeenCalledWith("", { cwd: "/ws/root" });

    await user.click(screen.getByText("src"));
    expect(await screen.findByText("@src/main.ts")).toBeInTheDocument();
    expect(listDirectory).toHaveBeenLastCalledWith("src", {
      cwd: "/ws/root",
    });
    expect(labels()).toContain("src");

    await user.click(screen.getByText("@src/main.ts"));
    const cell = model.getSnapshot().cells[consumer]!;
    expect(cell.kind === "agent" ? cell.prompt : "").toBe("@src/main.ts ");
    expect(cell.kind === "agent" ? cell.refs : []).toEqual([]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("filters files from the search field and inserts with Enter", async () => {
    const user = userEvent.setup();
    const { model, consumer, textarea } = setup();

    await user.click(textarea);
    await user.type(textarea, "@");
    const search = await screen.findByLabelText("search files and cells");

    await user.click(search);
    await user.type(search, "read");
    expect(await screen.findByText("@README.md")).toBeInTheDocument();
    expect(screen.queryByText("src")).not.toBeInTheDocument();
    // The typed query lives in the prompt at the original `@` token.
    expect(textarea).toHaveValue("@read");

    await user.keyboard("{Enter}");
    const cell = model.getSnapshot().cells[consumer]!;
    expect(cell.kind === "agent" ? cell.prompt : "").toBe("@README.md ");
  });
});
