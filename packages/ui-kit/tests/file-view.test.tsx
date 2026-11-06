// The file surface (change add-file-git-surfaces tasks 3.1-3.6; consumer
// seams from change add-file-explorer-folder-menu-and-icon-themes tasks
// 2.2-2.4).
// DOM contracts the spec names: a treeitem row carries its level, expansion and
// status; the tree is controlled and keyboard-navigable; row actions come from
// props and change nothing by themselves; the path header disambiguates; and
// the surface renders a caller's pane without reaching for a network. The
// seams: `renderRowIcon` paints the row's kind glyph without touching the
// expander, and `editing` renders one input row that stays out of the tree's
// navigation and reports commit/cancel exactly once.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import { FileTreeEditRow, FileTreeRow } from "../src/surfaces/file-view/file-tree-row-parts";
import { FileTree } from "../src/surfaces/file-view/file-tree";
import { FileTreeRowMenu } from "../src/surfaces/file-view/file-tree-menu";
import { FilePathHeader } from "../src/surfaces/file-view/path-header";
import { FileView } from "../src/surfaces/file-view/file-view";
import type { FileNode, FileTreeEditing, FileTreeRowAction } from "../src/surfaces/file-view/types";

const file = (path: string, extra: Partial<FileNode> = {}): FileNode => ({
  path,
  name: path.split("/").pop() as string,
  type: "file",
  ...extra,
});

const directory = (path: string, children: readonly FileNode[], extra: Partial<FileNode> = {}): FileNode => ({
  path,
  name: path.split("/").pop() as string,
  type: "directory",
  children,
  ...extra,
});

const NODES: readonly FileNode[] = [
  directory("src", [file("src/a.ts", { status: "git-modified" }), file("src/b.ts")], { badge: { modified: 1, added: 0 } }),
  { path: "docs", name: "docs", type: "directory", hasChildren: true },
  file("README.md"),
];

const actions = (overrides: Partial<FileTreeRowAction> = {}): FileTreeRowAction[] => [
  { id: "open", label: "Open", onSelect: vi.fn(), ...overrides },
];

describe("FileTreeRow", () => {
  it("is a treeitem with its level, expansion and selection", () => {
    render(
      <FileTreeRow node={NODES[0]} depth={1} expanded selected />,
    );

    const row = screen.getByRole("treeitem", { name: /src/ });
    expect(row).toHaveAttribute("aria-level", "2");
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveAttribute("data-path", "src");
  });

  it("indents by the ported geometry without re-flowing", () => {
    const { container } = render(<FileTreeRow node={file("src/a.ts")} depth={3} />);
    const row = screen.getByRole("treeitem") as HTMLElement;

    expect(row.style.paddingLeft).toBe("44px");
    // The row still spans the tree: indent is padding, not margin.
    expect(row.className).toContain("w-full");
    expect(row.className).toContain("min-w-0");
    // The row is a HoverActionRow, so it inherits the reveal grammar.
    expect(container.querySelector("[data-slot='hover-action-row']")).toBe(row);
  });

  it("renders the status letter with a word and keeps the name in the accessible name", () => {
    const { container } = render(<FileTreeRow node={file("src/a.ts", { status: "git-modified" })} depth={0} />);
    const mark = container.querySelector("[data-slot='file-tree-row-status']") as HTMLElement;

    expect(mark).toHaveTextContent("M");
    expect(mark).toHaveAccessibleName("Modified");
    expect(mark.getAttribute("style")).toContain("var(--status-warning)");
    expect(screen.getByRole("treeitem", { name: /a\.ts/ })).toBeInTheDocument();
  });

  it("falls back to the directory badge when there is no status", () => {
    const { container } = render(<FileTreeRow node={NODES[0]} depth={0} expanded />);
    const badge = container.querySelector("[data-slot='file-tree-row-badge']") as HTMLElement;

    expect(badge).toHaveAccessibleName("1 modified, 0 added");
    expect(badge).toHaveTextContent("1");
  });

  it("spins a loader in place of the expander while children are in flight", () => {
    const { container } = render(<FileTreeRow node={directory("docs", [])} depth={0} pending />);
    const expander = container.querySelector("[data-slot='file-tree-row-leading']") as HTMLElement;

    expect(expander.querySelector("use")?.getAttribute("href")).toBe("#kit-loader");
  });

  it("reveals actions on focus exactly as on hover, with no geometry change", async () => {
    const user = userEvent.setup();
    const { container } = render(<FileTreeRow node={file("src/a.ts")} depth={0} actions={actions()} />);
    const row = screen.getByRole("treeitem") as HTMLElement;
    const label = container.querySelector("[data-slot='hover-action-row-label']") as HTMLElement;
    const reveal = container.querySelector("[data-slot='hover-action-row-actions']") as HTMLElement;
    const before = [row.className, label.className, reveal.className];

    // Both affordances come from HoverActionRow's group, so they cannot differ.
    expect(reveal.className).toContain("group-hover/hover-row:opacity-100");
    expect(reveal.className).toContain("group-has-[:focus-visible]/hover-row:opacity-100");
    expect(label.className).toContain("group-hover/hover-row:oc-actions-mask");
    expect(label.className).toContain("group-has-[:focus-visible]/hover-row:oc-actions-mask");
    expect(reveal.className).toContain("absolute");

    await user.hover(row);
    expect([row.className, label.className, reveal.className]).toEqual(before);
  });

  it("reports selection, activation and toggling through callbacks", () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const onToggle = vi.fn();
    const node = file("src/b.ts");
    render(
      <FileTreeRow node={node} depth={0} onSelect={onSelect} onActivate={onActivate} onToggle={onToggle} />,
    );

    fireEvent.click(screen.getByRole("treeitem", { name: /b\.ts/ }));
    expect(onSelect).toHaveBeenCalledWith(node);
    expect(onActivate).toHaveBeenCalledWith(node);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("toggles a directory instead of activating it", () => {
    const onToggle = vi.fn();
    const onActivate = vi.fn();
    render(<FileTreeRow node={NODES[0]} depth={0} expanded onToggle={onToggle} onActivate={onActivate} />);

    fireEvent.click(screen.getByRole("treeitem", { name: /src/ }));
    expect(onToggle).toHaveBeenCalledWith(NODES[0], false);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("keeps a click on an action with the action", () => {
    const onSelect = vi.fn();
    const action = actions()[0] as FileTreeRowAction;
    const { container } = render(
      <FileTreeRow node={file("src/a.ts")} depth={0} onSelect={onSelect} actions={[action]} />,
    );

    const button = within(container.querySelector("[data-slot='hover-action-row-actions']") as HTMLElement).getByRole("button", { name: "Open" });
    fireEvent.click(button);
    expect(action.onSelect).toHaveBeenCalledWith(expect.objectContaining({ path: "src/a.ts" }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("FileTreeRowMenu", () => {
  it("renders the row untouched when there are no actions", () => {
    const { container } = render(
      <FileTreeRowMenu node={file("src/a.ts")}>
        <FileTreeRow node={file("src/a.ts")} depth={0} />
      </FileTreeRowMenu>,
    );

    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(screen.getByRole("treeitem")).toBeInTheDocument();
  });

  it("folds the actions past the inline two into a menu that reports them", async () => {
    const user = userEvent.setup();
    const third = vi.fn();
    const rowActions: FileTreeRowAction[] = [
      { id: "one", label: "Action 0", onSelect: vi.fn() },
      { id: "two", label: "Action 1", onSelect: vi.fn() },
      { id: "three", label: "Action 2", onSelect: third },
    ];

    const { container } = render(
      <FileTree
        nodes={[directory("src", [file("src/a.ts"), file("src/b.ts")])]}
        expandedPaths={["src"]}
        rowActions={() => rowActions}
      />,
    );

    const row = within(container.querySelector("[data-path='src/a.ts']") as HTMLElement).getByRole("button", {
      name: "More actions",
    });
    await user.click(row);

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Action 2" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Action 2" }));
    expect(third).toHaveBeenCalledWith(expect.objectContaining({ path: "src/a.ts" }));
  });

  it("attaches a right-click menu to the row", async () => {
    const onSelect = vi.fn();
    render(
      <FileTreeRowMenu node={file("src/a.ts")} actions={[{ id: "open", label: "Reveal", onSelect }]}>
        <div data-testid="row">src/a.ts</div>
      </FileTreeRowMenu>,
    );

    fireEvent.mouseDown(screen.getByTestId("row"), { button: 2, ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("row"));

    const menu = await screen.findByRole("menu");
    await waitFor(() => expect(within(menu).getByRole("menuitem", { name: "Reveal" })).toBeInTheDocument());
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Reveal" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ path: "src/a.ts" }));
  });

  it("marks a destructive action in the right-click menu", async () => {
    render(
      <FileTreeRowMenu
        node={file("src/a.ts")}
        actions={[
          { id: "open", label: "Open", onSelect: vi.fn() },
          { id: "delete", label: "Delete Permanently", destructive: true, onSelect: vi.fn() },
        ]}
      >
        <div data-testid="row">src/a.ts</div>
      </FileTreeRowMenu>,
    );

    fireEvent.mouseDown(screen.getByTestId("row"), { button: 2, ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("row"));

    const menu = await screen.findByRole("menu");
    const destructive = await within(menu).findByRole("menuitem", { name: "Delete Permanently" });
    // The destructive marker drives the shared `data-[variant=destructive]`
    // styling, exactly as the overflow dropdown's variant does.
    expect(destructive).toHaveAttribute("data-variant", "destructive");
    // A non-destructive sibling stays default.
    expect(within(menu).getByRole("menuitem", { name: "Open" })).toHaveAttribute("data-variant", "default");
  });
});

describe("FileTree", () => {
  it("is a tree of treeitems, flattened by expansion", () => {
    const { container } = render(<FileTree nodes={NODES} expandedPaths={["src"]} selectedPath="README.md" />);

    expect(screen.getByRole("tree")).toHaveAccessibleName("Files");
    const rows = container.querySelectorAll('[role="treeitem"]');
    expect(rows).toHaveLength(5); // src, src/a.ts, src/b.ts, docs, README.md
    expect(container.querySelector('[data-path="docs"]')).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("treeitem", { name: /README/ })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps exactly one row in the tab sequence", () => {
    const { container } = render(<FileTree nodes={NODES} expandedPaths={[]} selectedPath="docs" />);
    const tabbable = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
      (row) => row.tabIndex === 0,
    );

    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]).toHaveAttribute("data-path", "docs");
  });

  it("moves the cursor with Up and Down without touching selection", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <FileTree nodes={NODES} expandedPaths={[]} selectedPath="src" onSelect={onSelect} />,
    );
    const rows = container.querySelectorAll<HTMLElement>('[role="treeitem"]');

    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });

    expect(document.activeElement).toBe(rows[1]);
    expect(onSelect).not.toHaveBeenCalled();
    expect(rows[0]).toHaveAttribute("aria-selected", "true");
  });

  it("asks to expand with Right and collapses with Left, reporting both", () => {
    const onToggle = vi.fn();
    const onRequestChildren = vi.fn();
    const { container, rerender } = render(
      <FileTree nodes={NODES} expandedPaths={[]} onToggle={onToggle} onRequestChildren={onRequestChildren} />,
    );
    const docsRow = container.querySelector<HTMLElement>('[data-path="docs"]')!;

    docsRow.focus();
    fireEvent.keyDown(docsRow, { key: "ArrowRight" });
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ path: "docs" }), true);
    // `docs` has no children loaded, so the tree asks for them.
    expect(onRequestChildren).toHaveBeenCalledWith(expect.objectContaining({ path: "docs" }));
    // Still collapsed: the caller owns that.
    expect(docsRow).toHaveAttribute("aria-expanded", "false");

    // Now as the caller would render it after honoring the request.
    rerender(
      <FileTree
        nodes={[directory("src", [file("src/a.ts"), file("src/b.ts")], { badge: { modified: 1, added: 0 } }), NODES[1], file("README.md")]}
        expandedPaths={["src"]}
        onToggle={onToggle}
        onRequestChildren={onRequestChildren}
      />,
    );
    const src = container.querySelector<HTMLElement>('[data-path="src"]')!;
    src.focus();
    fireEvent.keyDown(src, { key: "ArrowLeft" });
    expect(onToggle).toHaveBeenLastCalledWith(expect.objectContaining({ path: "src" }), false);
  });

  it("activates the row under Enter", () => {
    const onActivate = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(<FileTree nodes={NODES} expandedPaths={["src"]} onActivate={onActivate} onSelect={onSelect} />);
    const row = container.querySelector<HTMLElement>('[data-path="src/b.ts"]')!;

    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ path: "src/b.ts" }));
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ path: "src/b.ts" }));
  });

  it("re-renders with the same props and shows the same tree", () => {
    const onToggle = vi.fn();
    const { container, rerender } = render(
      <FileTree nodes={NODES} expandedPaths={[]} onToggle={onToggle} />,
    );
    const docs = () => container.querySelector<HTMLElement>('[data-path="docs"]')!;

    docs().focus();
    fireEvent.keyDown(docs(), { key: "ArrowRight" });
    rerender(<FileTree nodes={NODES} expandedPaths={[]} onToggle={onToggle} />);

    expect(docs()).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(3);
  });

  it("renders its states through EmptyState", () => {
    const { rerender } = render(<FileTree nodes={[]} state={{ status: "loading" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading files…");

    rerender(<FileTree nodes={[]} state={{ status: "error", message: "workspace offline" }} onRetry={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("workspace offline");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    rerender(<FileTree nodes={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("This folder has no files.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("scrolls its own region and never the document", () => {
    const { container } = render(<FileTree nodes={NODES} expandedPaths={["src"]} />);
    const scroller = container.querySelector(".overlay-scrollbar-target") as HTMLElement;

    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller).toContainElement(container.querySelector('[data-path="README.md"]')!);
  });
});

describe("FilePathHeader", () => {
  it("reads as the root alone when the path is empty", () => {
    const { container } = render(<FilePathHeader path="" />);
    const crumbs = container.querySelectorAll("[data-slot='file-path-header-crumb']");

    expect(crumbs).toHaveLength(1);
    expect(crumbs[0]).toHaveTextContent("Workspace");
    expect(crumbs[0]).toHaveAttribute("data-root", "true");
  });

  it("walks a nested path one crumb per directory", () => {
    const { container } = render(<FilePathHeader path="packages/ui/src/index.ts" />);

    expect(
      Array.from(container.querySelectorAll("[data-slot='file-path-header-crumb']")).map((c) => c.textContent),
    ).toEqual(["Workspace", "packages", "ui", "src", "index.ts"]);
  });

  it("shows the folders that tell two same-named directories apart", () => {
    const { container, rerender } = render(
      <FilePathHeader path="packages/ui/src" candidates={["packages/web/src"]} />,
    );
    const suffix = container.querySelector("[data-slot='file-path-header-disambiguation']") as HTMLElement;

    expect(suffix).toHaveTextContent("ui");

    rerender(<FilePathHeader path="packages/ui/src" candidates={[]} />);
    expect(container.querySelector("[data-slot='file-path-header-disambiguation']")).toBeNull();
  });

  it("turns crumbs into buttons only when the caller can navigate", async () => {
    const onNavigate = vi.fn();
    const { rerender } = render(<FilePathHeader path="src" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(<FilePathHeader path="src" onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    expect(onNavigate).toHaveBeenCalledWith("");
    fireEvent.click(screen.getByRole("button", { name: "src" }));
    expect(onNavigate).toHaveBeenCalledWith("src");
  });
});

describe("FileView", () => {
  it("renders the caller's pane unchanged beside the tree, each scrolling on its own", () => {
    const { container } = render(
      <FileView nodes={NODES} expandedPaths={["src"]} selectedPath="src/a.ts" path="src/a.ts">
        <textarea data-testid="pane" defaultValue="keep me" />
      </FileView>,
    );

    const content = container.querySelector("[data-slot='file-view-content']") as HTMLElement;
    const tree = container.querySelector("[data-slot='file-view-tree']") as HTMLElement;

    expect(within(content).getByTestId("pane")).toBeInTheDocument();
    expect(within(content).getByTestId("pane")).toHaveValue("keep me");
    expect(content).not.toContainElement(tree);

    // Two scrollers, one per region: neither wraps the other.
    const scrollers = container.querySelectorAll(".overlay-scrollbar-target");
    expect(scrollers).toHaveLength(1);
    expect(tree).toContainElement(scrollers[0] as HTMLElement);
    expect(content.getAttribute("class")).toContain("overflow-hidden");
    expect(content.getAttribute("class")).toContain("flex-1");
  });

  it("names the located path in the header and keeps its actions quiet", () => {
    const { container } = render(
      <FileView
        nodes={NODES}
        path="src"
        headerActions={<button type="button">Save all</button>}
        toolbar={<button type="button">Refresh</button>}
      >
        <p>pane</p>
      </FileView>,
    );

    const header = container.querySelector("[data-slot='file-view-header']") as HTMLElement;
    expect(within(header).getByRole("button", { name: "Save all" })).toBeInTheDocument();
    expect(
      Array.from(header.querySelectorAll("[data-slot='file-path-header-crumb']")).map((c) => c.textContent),
    ).toEqual(["Workspace", "src"]);

    const bar = screen.getByRole("toolbar");
    expect(within(bar).getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(bar.className).toContain("shrink-0");
  });

  it("hides the tree when the caller only wants the pane", () => {
    const { container } = render(
      <FileView nodes={NODES} showTree={false}>
        <p>pane</p>
      </FileView>,
    );

    expect(container.querySelector("[data-slot='file-view-tree']")).toBeNull();
    expect(screen.queryByRole("tree")).not.toBeInTheDocument();
    expect(container.querySelector("[data-slot='file-view-content']")).toContainElement(screen.getByText("pane"));
  });

  it("issues no request while mounted", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { container } = render(
        <FileView nodes={NODES} expandedPaths={["src"]} rowActions={() => actions()}>
          <p>pane</p>
        </FileView>,
      );

      fireEvent.click(within(container.querySelector('[data-path="src/a.ts"]') as HTMLElement).getByRole("button", { name: "Open" }));
      fireEvent.click(screen.getByRole("treeitem", { name: /README/ }));

      expect(container.querySelector("[data-slot='file-view']")).toBeInTheDocument();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders overridden copy", () => {
    render(
      <UiKitProvider
        strings={{ fileView: { treeLabel: "Dateibaum", errorTitle: "Fehler", retry: "Erneut versuchen" } }}
      >
        <FileView nodes={[]} state={{ status: "error" }} onRetry={() => {}}>
          <p>pane</p>
        </FileView>
      </UiKitProvider>,
    );

    expect(screen.getByRole("tree")).toHaveAccessibleName("Dateibaum");
    expect(screen.getByRole("status")).toHaveTextContent("Fehler");
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeInTheDocument();
  });
});

// --- Consumer seams (change add-file-explorer-folder-menu-and-icon-themes) ---

const iconHrefs = (row: Element): (string | null)[] =>
  Array.from(row.querySelectorAll("use")).map((use) => use.getAttribute("href"));

describe("FileTree renderRowIcon seam", () => {
  it("renders the consumer's node per row with the expansion flag", () => {
    const renderRowIcon = vi.fn((node: FileNode, expanded: boolean) => (
      <span data-testid={`glyph-${node.path}`} data-expanded={String(expanded)}>
        ◆
      </span>
    ));
    const { container } = render(
      <FileTree nodes={NODES} expandedPaths={["src"]} renderRowIcon={renderRowIcon} />,
    );

    expect(renderRowIcon).toHaveBeenCalledWith(expect.objectContaining({ path: "src" }), true);
    expect(renderRowIcon).toHaveBeenCalledWith(expect.objectContaining({ path: "docs" }), false);
    expect(screen.getByTestId("glyph-src")).toHaveAttribute("data-expanded", "true");
    expect(screen.getByTestId("glyph-docs")).toHaveAttribute("data-expanded", "false");
    expect(screen.getByTestId("glyph-src/a.ts")).toHaveAttribute("data-expanded", "false");

    // The consumer's node replaces the default kind glyph…
    const fileRow = container.querySelector('[data-path="README.md"]') as HTMLElement;
    expect(iconHrefs(fileRow)).toEqual([]); // no kit icon left on a file row
    // …but the expander chevron stays kit-owned on directory rows.
    const srcRow = container.querySelector('[data-path="src"]') as HTMLElement;
    expect(iconHrefs(srcRow)).toEqual(["#kit-arrow-right-s"]);
  });

  it("keeps the kit's glyphs when no renderer is supplied", () => {
    const { container } = render(<FileTree nodes={NODES} expandedPaths={["src"]} />);

    expect(iconHrefs(container.querySelector('[data-path="src"]') as HTMLElement)).toEqual([
      "#kit-arrow-right-s",
      "#kit-folder-open",
    ]);
    expect(iconHrefs(container.querySelector('[data-path="docs"]') as HTMLElement)).toEqual([
      "#kit-arrow-right-s",
      "#kit-folder-2",
    ]);
    expect(iconHrefs(container.querySelector('[data-path="README.md"]') as HTMLElement)).toEqual([
      "#kit-file-2",
    ]);
  });

  it("keeps the kit's glyph where the renderer returns undefined", () => {
    const { container } = render(
      <FileTree
        nodes={NODES}
        expandedPaths={["src"]}
        renderRowIcon={(node) =>
          node.type === "file" ? <span data-testid={`glyph-${node.path}`}>◆</span> : undefined
        }
      />,
    );

    expect(iconHrefs(container.querySelector('[data-path="src"]') as HTMLElement)).toEqual([
      "#kit-arrow-right-s",
      "#kit-folder-open",
    ]);
    expect(iconHrefs(container.querySelector('[data-path="README.md"]') as HTMLElement)).toEqual([]);
    expect(screen.getByTestId("glyph-README.md")).toBeInTheDocument();
  });
});

describe("FileTree editing seam", () => {
  const session = (overrides: Partial<FileTreeEditing> = {}): FileTreeEditing => ({
    initialName: "untitled.txt",
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  });

  it("inserts the create row as the parent's first child at depth+1, even unloaded", () => {
    const { container } = render(
      <FileTree
        nodes={[{ path: "docs", name: "docs", type: "directory", hasChildren: true }, file("README.md")]}
        expandedPaths={[]}
        editing={session({ parentPath: "docs" })}
      />,
    );

    const editRow = container.querySelector("[data-slot='file-tree-edit-row']") as HTMLElement;
    const docsRow = container.querySelector('[data-path="docs"]') as HTMLElement;
    // Immediately after the parent row — its children are not even loaded.
    expect(docsRow.nextElementSibling).toBe(editRow);
    // One indent level deeper than the parent (8 + 12).
    expect(editRow.style.paddingLeft).toBe("20px");
  });

  it("inserts the create row before the parent's loaded children", () => {
    const { container } = render(
      <FileTree nodes={NODES} expandedPaths={["src"]} editing={session({ parentPath: "src" })} />,
    );

    const ordered = Array.from(
      container.querySelectorAll<HTMLElement>('[data-path], [data-slot="file-tree-edit-row"]'),
    ).map((row) => row.dataset.path ?? "<edit>");
    expect(ordered).toEqual(["src", "<edit>", "src/a.ts", "src/b.ts", "docs", "README.md"]);
    expect(
      (container.querySelector("[data-slot='file-tree-edit-row']") as HTMLElement).style.paddingLeft,
    ).toBe("20px");
  });

  it("replaces the rename target row in place, at its own depth", () => {
    const { container } = render(
      <FileTree nodes={NODES} expandedPaths={["src"]} editing={session({ replacePath: "src/b.ts", initialName: "b.ts" })} />,
    );

    expect(container.querySelector('[data-path="src/b.ts"]')).toBeNull();
    const ordered = Array.from(
      container.querySelectorAll<HTMLElement>('[data-path], [data-slot="file-tree-edit-row"]'),
    ).map((row) => row.dataset.path ?? "<edit>");
    expect(ordered).toEqual(["src", "src/a.ts", "<edit>", "docs", "README.md"]);
    const editRow = container.querySelector("[data-slot='file-tree-edit-row']") as HTMLElement;
    expect(editRow.style.paddingLeft).toBe("20px");
    // The replaced row's treeitem is gone: one row fewer in the a11y tree.
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(4);
  });

  it("carries no treeitem role and no data-path, and arrow keys skip it", () => {
    const { container } = render(
      <FileTree nodes={NODES} expandedPaths={["src"]} editing={session({ parentPath: "src" })} />,
    );

    const editRow = container.querySelector("[data-slot='file-tree-edit-row']") as HTMLElement;
    expect(editRow.getAttribute("role")).toBeNull();
    expect(editRow.hasAttribute("data-path")).toBe(false);
    expect(editRow.closest('[role="treeitem"]')).toBeNull();

    const rows = container.querySelectorAll<HTMLElement>('[role="treeitem"]');
    expect(rows).toHaveLength(5); // the edit row is none of them
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    // DOM-wise the edit row sits between; the cursor lands on the next treeitem.
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1]).toHaveAttribute("data-path", "src/a.ts");

    // The roving tab index still holds exactly one row.
    const tabbable = Array.from(rows).filter((row) => row.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
  });

  it("contains keydowns inside the input, so the tree never activates a row", () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const onOuterKeyDown = vi.fn();
    const editing = session({ parentPath: "docs", onSubmit: vi.fn() });
    render(
      <div onKeyDown={onOuterKeyDown}>
        <FileTree
          nodes={NODES}
          expandedPaths={[]}
          onSelect={onSelect}
          onActivate={onActivate}
          editing={editing}
        />
      </div>,
    );

    const input = screen.getByLabelText("Edit name");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onActivate).not.toHaveBeenCalled();
    expect(input).toHaveFocus();

    // Enter commits through the session, and stops before the tree and beyond.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(editing.onSubmit).toHaveBeenCalledWith("untitled.txt");
    expect(onActivate).not.toHaveBeenCalled();
    expect(onOuterKeyDown).not.toHaveBeenCalled();
  });
});

describe("FileTreeEditRow", () => {
  const renderRow = (overrides: Partial<FileTreeEditing> = {}) => {
    const editing: FileTreeEditing = {
      initialName: "untitled.txt",
      onSubmit: vi.fn(),
      onCancel: vi.fn(),
      ...overrides,
    };
    const result = render(<FileTreeEditRow depth={1} {...editing} />);
    const input = screen.getByLabelText("Edit name") as HTMLInputElement;
    return { ...result, editing, input };
  };

  it("opens focused with the initial name fully selected, at the row indent", () => {
    const { input, container } = renderRow();

    expect(input).toHaveFocus();
    expect(input.value).toBe("untitled.txt");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("untitled.txt".length);
    const row = container.querySelector("[data-slot='file-tree-edit-row']") as HTMLElement;
    expect(row.style.paddingLeft).toBe("20px"); // depth 1: 8 + 12
    // The announced commit/cancel affordance comes from the string group.
    expect(screen.getByText("Press Enter to save, Escape to cancel.")).toBeInTheDocument();
  });

  it("commits the trimmed name on Enter", () => {
    const { input, editing } = renderRow();

    fireEvent.change(input, { target: { value: "  notes.md  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(editing.onSubmit).toHaveBeenCalledWith("notes.md");
    expect(editing.onCancel).not.toHaveBeenCalled();
  });

  it("does not submit an empty or whitespace-only name", () => {
    const { input, editing } = renderRow();

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(editing.onSubmit).not.toHaveBeenCalled();
    expect(editing.onCancel).not.toHaveBeenCalled();
    // The row stays open for another try.
    fireEvent.change(input, { target: { value: "kept.md" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(editing.onSubmit).toHaveBeenCalledWith("kept.md");
  });

  it("cancels on Escape, and the blur trailing the Escape does not cancel again", () => {
    const { input, editing } = renderRow();

    fireEvent.keyDown(input, { key: "Escape" });
    // The blur that trails the Escape must not cancel a second time.
    fireEvent.blur(input);
    expect(editing.onSubmit).not.toHaveBeenCalled();
    expect(editing.onCancel).toHaveBeenCalledTimes(1);
  });

  it("refocuses instead of cancelling when a blur lands within the mount grace", () => {
    // Simulates the trigger menu's focus restore blurring the freshly-focused
    // input right after mount: within the grace, the row reclaims focus (a
    // one-shot refocus) instead of cancelling, so a menu-launched rename opens
    // reliably. jsdom does not move focus on a synthetic blur, so the refocus
    // is asserted by the focus() call and the absence of a cancel.
    const { input, editing, container } = renderRow();
    expect(input).toHaveFocus(); // autofocused on mount
    const focusSpy = vi.spyOn(input, "focus");

    fireEvent.blur(input);

    expect(focusSpy).toHaveBeenCalled();
    expect(editing.onCancel).not.toHaveBeenCalled();
    expect(
      container.querySelector("[data-slot='file-tree-edit-row']"),
    ).not.toBeNull();
  });

  it("cancels on a second blur once the one-shot grace refocus is spent", () => {
    const { input, editing } = renderRow();

    // First blur: within the grace, reclaimed (one-shot spent), no cancel.
    fireEvent.blur(input);
    expect(editing.onCancel).not.toHaveBeenCalled();
    // Second blur: a genuine user blur now cancels.
    fireEvent.blur(input);
    expect(editing.onCancel).toHaveBeenCalledTimes(1);
  });

  it("fires only the submit when the blur trails an Enter", () => {
    const { input, editing } = renderRow();

    fireEvent.change(input, { target: { value: "done.md" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(editing.onSubmit).toHaveBeenCalledWith("done.md");
    expect(editing.onCancel).not.toHaveBeenCalled();
  });

  it("renders the consumer's error on the row and marks the input invalid", () => {
    const { input, container, rerender } = renderRow();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(
      <FileTreeEditRow
        depth={1}
        initialName="untitled.txt"
        error="A file with that name already exists"
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("A file with that name already exists");
    expect(container.querySelector("[data-slot='file-tree-edit-row-error']")).toBe(alert);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("lets a retry commit again after a failed attempt re-opened with an error", () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(<FileTreeEditRow depth={0} initialName="a.md" error="nope" onSubmit={onSubmit} onCancel={onCancel} />);
    const input = screen.getByLabelText("Edit name") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "b.md" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("b.md");

    // The consumer re-opens the row with a new error; the guard resets, so a
    // retry can commit — and the blur trailing that Enter still stays quiet.
    rerender(<FileTreeEditRow depth={0} initialName="a.md" error="still nope" onSubmit={onSubmit} onCancel={onCancel} />);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith("b.md");
    fireEvent.blur(input);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("renders overridden copy", () => {
    render(
      <UiKitProvider
        strings={{
          fileView: { editRow: { label: "Name bearbeiten", hint: "Enter speichert, Escape bricht ab." } },
        }}
      >
        <FileTreeEditRow depth={0} initialName="a.md" onSubmit={vi.fn()} onCancel={vi.fn()} />
      </UiKitProvider>,
    );

    expect(screen.getByLabelText("Name bearbeiten")).toBeInTheDocument();
    expect(screen.getByText("Enter speichert, Escape bricht ab.")).toBeInTheDocument();
  });
});
