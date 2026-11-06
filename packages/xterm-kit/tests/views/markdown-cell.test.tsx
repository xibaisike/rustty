/**
 * MarkdownCell / rendering-seam tests (task 5.1): the RTL test asserts
 * finalized markdown headers are present in the DOM (driven by the REAL
 * tools fixture through model finalization), tool quote blocks render as
 * collapsible ToolCallBlocks (collapsed by default), anchors match the
 * header tree ids, and the editing seam round-trips.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import {
  type MarkdownCellState,
  NotebookModel,
} from "../../src/models/NotebookModel";
import { MarkdownCell } from "../../src/views/MarkdownCell";
import { type FixtureKey, fixtureBytes } from "../helpers/fixtures";

/** Finalized markdown built by the REAL pipeline: fixture → adapter → model → finalize. */
function finalizedFixtureMarkdown(key: FixtureKey): string {
  const model = new NotebookModel();
  const cellId = model.insertAgentCell();
  model.beginRun(cellId, "r1");
  const adapter = new DshHeadlessAdapter();
  model.applyEvents("r1", [
    ...adapter.normalize(fixtureBytes(key)),
    ...adapter.end(),
  ]);
  model.flushNow(); // synchronous: no rAF needed
  const snapshot = model.getSnapshot();
  const output = Object.values(snapshot.cells).find(
    (cell): cell is MarkdownCellState => cell.kind === "markdown",
  );
  model.dispose();
  expect(output).toBeDefined();
  return output!.text;
}

describe("MarkdownCell — finalized fixture output (task 5.1)", () => {
  it("renders the finalized markdown headers in the DOM", () => {
    const markdown = finalizedFixtureMarkdown("successTools");
    const { container } = render(
      <MarkdownCell cellId="out-1" markdown={markdown} mode="finalized" />,
    );
    // the agent header from the fixture run
    expect(
      screen.getByRole("heading", { level: 1, name: "dsh-headless" }),
    ).toBeInTheDocument();
    expect(container.querySelector("h1#dsh-headless")).not.toBeNull(); // stable slug anchor
    // status footer rendered (em inside the finalized document)
    expect(container.textContent).toContain(
      "run: completed · engine: dsh-headless 0.2.1-rc.2",
    );
    // thinking quote renders as a collapsible ThinkingBlock component
    expect(container.querySelector(".xk-thinking")).not.toBeNull();
  });

  it("renders tool quote blocks as ToolCallBlocks, collapsed by default, expandable on click", async () => {
    const user = userEvent.setup();
    const markdown = finalizedFixtureMarkdown("successTools");
    const { container } = render(
      <MarkdownCell cellId="out-1" markdown={markdown} mode="finalized" />,
    );

    const bashTrigger = screen.getByRole("button", { name: /^bash/ });
    const globTrigger = screen.getByRole("button", { name: /^glob/ });
    expect(bashTrigger).toHaveTextContent("error");
    expect(globTrigger).toHaveTextContent("completed");

    const bashSection = container.querySelector<HTMLElement>(
      "#h-tool-toolu_e908160e1c4e46c2b09f77f2",
    );
    const globSection = container.querySelector<HTMLElement>(
      "#h-tool-toolu_069f7c5fd557438daeb40d55",
    );
    expect(bashSection).not.toBeNull();
    expect(globSection).not.toBeNull();

    // Collapsed: the preview shows a truncated input glimpse; full result
    // bodies (inside CollapsibleContent) are not in the DOM.
    const bashPreview = within(bashSection!).getByText(/ls -la/);
    expect(bashPreview.closest(".xk-tool-call-preview")).not.toBeNull();
    expect(within(bashSection!).queryByText(/sandbox mode/)).toBeNull();
    expect(within(globSection!).queryByText(/alpha\.txt/)).toBeNull();

    await user.click(bashTrigger);
    expect(
      await within(bashSection!).findByText(/ls -la/, { selector: "code" }),
    ).toBeInTheDocument();
    expect(
      within(bashSection!).getByText(/sandbox mode/, { selector: "pre" }),
    ).toBeInTheDocument();

    await user.click(globTrigger);
    expect(
      await within(globSection!).findByText(/alpha\.txt/, { selector: "pre" }),
    ).toBeInTheDocument();

    // outline anchors: section roots carry the header-tree ids
    expect(
      container.querySelector(
        '[data-tool-call="toolu_e908160e1c4e46c2b09f77f2"]',
      ),
    ).not.toBeNull();
  });

  it("collapses again on second click", async () => {
    const user = userEvent.setup();
    const markdown = finalizedFixtureMarkdown("successTools");
    const { container } = render(
      <MarkdownCell cellId="out-1" markdown={markdown} mode="finalized" />,
    );
    const globTrigger = screen.getByRole("button", { name: /^glob/ });
    const globSection = container.querySelector<HTMLElement>(
      "#h-tool-toolu_069f7c5fd557438daeb40d55",
    )!;
    await user.click(globTrigger);
    expect(
      await within(globSection).findByText(/alpha\.txt/, { selector: "pre" }),
    ).toBeInTheDocument();
    await user.click(globTrigger);
    expect(within(globSection).queryByText(/alpha\.txt/)).toBeNull();
  });
});

describe("MarkdownCell — streaming mode (task 5.1)", () => {
  it("anchors the streaming section at run-<runId> for outline navigation", () => {
    const { container } = render(
      <MarkdownCell
        cellId="agent-1"
        markdown={"# agent\n\nstreaming answer…"}
        mode="streaming"
        runId="r9"
      />,
    );
    const section = container.querySelector(
      'section#run-r9[data-mode="streaming"]',
    );
    expect(section).not.toBeNull();
    expect(screen.getByText("streaming answer…")).toBeInTheDocument();
  });

  it("renders a live tool block from the streaming draft identically", () => {
    const draft = [
      "# dsh-headless",
      "",
      "> [tool: bash] call=toolu_live",
      '> input: {"command":"pwd"}',
      "",
    ].join("\n");
    const { container } = render(
      <MarkdownCell
        cellId="agent-1"
        markdown={draft}
        mode="streaming"
        runId="rL"
      />,
    );
    expect(screen.getByRole("button", { name: /^bash/ })).toHaveTextContent(
      "pending",
    ); // no status yet
    expect(container.querySelector("#h-tool-toolu_live")).not.toBeNull();
  });
});

describe("MarkdownCell — editing seam (task 5.1)", () => {
  it("edits finalized text through onEdit and marks hand-edited state", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const { container, rerender } = render(
      <MarkdownCell
        cellId="out-1"
        markdown={"# notes"}
        mode="finalized"
        onEdit={onEdit}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const textarea = await screen.findByLabelText("markdown source");
    await user.clear(textarea);
    await user.type(textarea, "# my own notes");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenCalledWith("# my own notes");
    expect(screen.queryByLabelText("markdown source")).toBeNull(); // editor closed

    // hand-edited flag renders on the section; cancel keeps the prop text
    rerender(
      <MarkdownCell
        cellId="out-1"
        markdown={"# notes"}
        mode="finalized"
        handEdited
        onEdit={onEdit}
      />,
    );
    expect(
      container.querySelector('section[data-hand-edited="true"]'),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onEdit).toHaveBeenCalledTimes(1); // cancel does not persist
    expect(
      within(container.querySelector("section")!).getByRole("heading", {
        name: "notes",
      }),
    ).toBeInTheDocument();
  });

  it("double-clicking the rendered card enters the editor", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(
      <MarkdownCell
        cellId="out-1"
        markdown={"# notes"}
        mode="finalized"
        onEdit={onEdit}
      />,
    );
    await user.dblClick(screen.getByRole("heading", { name: "notes" }));
    expect(await screen.findByLabelText("markdown source")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenCalledWith("# notes");
  });

  it("finalized cells without onEdit show no edit affordance", () => {
    render(<MarkdownCell cellId="out-1" markdown={"# x"} mode="finalized" />);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("markdown renderer seam — safety and ids (task 5.1)", () => {
  it("dedupes repeated heading slugs into stable unique anchors", () => {
    const { container } = render(
      <MarkdownCell
        cellId="m"
        markdown={"# dup\n\ntext\n\n# dup"}
        mode="finalized"
      />,
    );
    const headings = container.querySelectorAll("h1");
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveAttribute("id", "dup");
    expect(headings[1]).toHaveAttribute("id", "dup-1");
  });

  it("renders unsafe link schemes inertly and keeps safe ones", () => {
    const { container } = render(
      <MarkdownCell
        cellId="m"
        mode="finalized"
        markdown={
          "[bad](javascript:alert(1))\n\n[good](https://example.com)\n\n<img src=x onerror=alert(1)>"
        }
      />,
    );
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(
      container.querySelector('a[href="https://example.com"]'),
    ).not.toBeNull();
    // block html is inert source text, never live markup
    expect(container.querySelector("img[src='x']")).toBeNull();
    // unsafe link renders its label inertly (no anchor)
    expect(container.textContent).toContain("bad");
  });

  it("renders raw-fallback quotes with their reason and verbatim line", () => {
    const { container } = render(
      <MarkdownCell
        cellId="m"
        mode="finalized"
        markdown={"> [raw: malformed-json]\n> {oops not json"}
      />,
    );
    const quote = container.querySelector(
      'blockquote[data-raw-fallback="malformed-json"]',
    );
    expect(quote).not.toBeNull();
    expect(quote!.textContent).toContain("{oops not json");
  });
});
