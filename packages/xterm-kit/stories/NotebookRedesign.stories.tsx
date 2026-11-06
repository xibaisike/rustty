import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import { NotebookDocument } from "../src/views/NotebookView";
// Vite raw import: the frozen fixture ships inside the story bundle.
import toolsFixture from "../tests/fixtures/dsh-success-tools.ndjson?raw";

/**
 * The redesign showcase: every cell kind and every interactive state of the
 * canon notebook in one document.
 *
 *  - cell 1: a RUNNING chat cell — engine selector top-right, streaming
 *    markdown draft, collapsed tool calls — then a PERMISSION request blocks
 *    the run (amber card; the story's play function resolves it and the
 *    decision lands in the record as a record row),
 *  - cell 2: a chat cell paused on a QUESTION (blue card, option chips +
 *    free text),
 *  - cell 3: a finalized record cell, hand-authored to show a subagent
 *    `## sub:` section and resolved interaction record rows,
 *  - cell 4: a live terminal cell (LocalEchoPty).
 *
 * The scene is module-level so the play function can address cells by their
 * stable model ids (the view asserts inside one cell, never page-wide, since
 * two cells stream at once with identical region names).
 */
interface Scene {
  model: NotebookModel;
  controller: NotebookController;
  channel: MockRunChannel;
  blockedCellId: string;
  questionCellId: string;
  recordCellId: string;
  xtermCellId: string;
}

function buildScene(): Scene {
  const model = new NotebookModel({
    initialConfig: {
      engine: "dsh-headless",
      model: "deepseek-chat",
      keyRef: "deepseek",
      cwd: "/home/xibai/ttyx",
      contextBlock: "CONTEXT: the notebook redesign showcase.",
    },
    engines: ["dsh-headless", "mock", "codex-json"],
  });
  const channel = new MockRunChannel({ idPrefix: "show" });
  const controller = new NotebookController({ model, channel });

  const blockedCellId = model.insertAgentCell({
    prompt: "List the workspace root, then write a summary into src/notes.md.",
  });
  const questionCellId = model.insertAgentCell({
    prompt: "Which module owns the markdown renderer?",
  });
  // A finalized record cell: shows subagent nesting + resolved record rows.
  const recordCellId = model.insertMarkdownCell({
    text: [
      "# dsh-headless",
      "",
      "The workspace root holds 14 entries; `packages/` dominates.",
      "",
      "## sub: researcher",
      "",
      "Scanned manifests for dependency weight.",
      "",
      "> [tool: glob] call=c1 status=completed",
      '> input: {"pattern":"packages/*/package.json"}',
      "> result:",
      "> 3 matches",
      "",
      "> [question: Include devDependencies?] id=q9",
      "> answer: yes, but not peer ones",
      "",
      "> [permission: write_file] id=p7",
      "> decision: allow-once",
      '> input: {"path":"src/notes.md"}',
      "",
      "---",
      "*run: completed · engine: dsh-headless 1.4.2 · session: session-9f2 · tokens: 1,204 in / 312 out*",
    ].join("\n"),
  });
  // A long notes cell gives the page real scroll depth (the attention-badge
  // story beat needs the waiting cells able to leave the viewport).
  model.insertMarkdownCell({
    text: [
      "# Redesign checklist",
      "",
      "The canon pass over the notebook surface, itemized for the record:",
      "",
      ...[
        "Cell gutter: grip + delete, hover/focus revealed",
        "Insert zones between cells: chat / text / terminal",
        "Chat cell: top-right engine selector, per-cell override",
        "Status pills across the full status machine",
        "Streaming draft with live caret; finalized cells decoupled from re-runs",
        "Permission card: allow once / always / deny — decision lands in the record",
        "Question card: option chips + free text",
        "Attention badge: off-screen waiting count, click to scroll back",
        "Subagent sections nest as `## sub:` headings and outline entries",
        "Terminal cell: live PTY on the transport seam; local echo in stories",
        "Outline rail: sticky, level indentation, waiting dot on held runs",
        "Config bar: slim row, collapsed context block with a count chip",
        "Dark theme: token aliases resolve per-element under `.dark`",
        "Persistence: notebook.md + sidecars; xterm cells persist title only",
        "Keyboard: sortable keyboard sensor, focus-visible rings, aria labels",
      ].map((item) => `- [x] ${item}`),
      "",
      "Open: server-side answer endpoint for question/permission forwards; the app-side PTY binding lands with the dock-integration slice.",
    ].join("\n"),
  });
  const xtermCellId = model.insertXtermCell({ title: "zsh · pts/4" });
  return {
    model,
    controller,
    channel,
    blockedCellId,
    questionCellId,
    recordCellId,
    xtermCellId,
  };
}

/**
 * Per-mount scenes: each story render builds its OWN scene (model +
 * controller), so switching AllStates ↔ Dark in one storybook session never
 * shares a live controller ("already has an active run" contamination). The
 * play function reaches the CURRENT scene through this module slot,
 * registered at mount; cell ids are stable within a scene (default id
 * factory), and an unmount disposes the controller's mock runs.
 */
let currentScene: Scene | null = null;

function NotebookShowcaseScene() {
  const [scene] = React.useState(buildScene);
  React.useEffect(() => {
    currentScene = scene;
    void (async () => {
      // Cell 1: a live run that streams the fixture UP TO (never past) the
      // terminal events — the run must stay streaming while it waits on the
      // write permission below.
      const runId = await scene.controller.runCell(scene.blockedCellId);
      const fixtureLines = toolsFixture.split("\n");
      const turnEndAt = fixtureLines.findIndex((line) =>
        line.includes('"turn_end"'),
      );
      const prefixLines = fixtureLines.slice(
        0,
        turnEndAt > 0 ? turnEndAt : Math.floor(fixtureLines.length * 0.5),
      );
      scene.channel.pump(
        runId,
        new TextEncoder().encode(`${prefixLines.join("\n")}\n`),
      );
      await new Promise((resolve) => setTimeout(resolve, 120));
      scene.model.applyEvent(runId, {
        type: "permission-request",
        requestId: "p1",
        tool: "write_file",
        input: { path: "src/notes.md" },
        reason: "The agent wants to write the summary it produced.",
      });
      // Cell 2: a live run paused on a question.
      const runId2 = await scene.controller.runCell(scene.questionCellId);
      scene.model.applyEvent(runId2, {
        type: "question",
        questionId: "q1",
        text: "Should I trace re-exports through the barrel files?",
        options: ["Yes, full graph", "Top-level only", "Skip barrels"],
      });
    })();
    return () => scene.controller.dispose();
  }, [scene]);

  return (
    <NotebookContextProvider controller={scene.controller}>
      <NotebookDocument />
    </NotebookContextProvider>
  );
}

const meta: Meta = {
  title: "xterm-kit/Notebook redesign",
  parameters: { layout: "fullscreen" },
};

export default meta;

/** Prompt-card element lookup by stable model id (two cells stream at once). */
function cellEl(canvas: HTMLElement, cellId: string): HTMLElement {
  const el = canvas.querySelector<HTMLElement>(
    `[data-cell-id="${cellId}"]:not([data-output-block])`,
  );
  if (!el) throw new Error(`cell ${cellId} not rendered`);
  return el;
}

/** The cell's single run-output block (UIUX.md §2.4): tabs + panels. */
function blockEl(canvas: HTMLElement, cellId: string): HTMLElement {
  const el =
    canvas.querySelector<HTMLElement>(
      `[data-output-block][data-cell-id="${cellId}"]`,
    ) ?? canvas.querySelector<HTMLElement>(`#cell-output-${cellId}`);
  if (!el) throw new Error(`output block for ${cellId} not rendered`);
  return el;
}

export const AllStates: StoryObj = {
  render: () => <NotebookShowcaseScene />,
  play: async ({ canvasElement }) => {
    // The play phase can run before the mount effect registers the scene.
    await waitFor(() => expect(currentScene).not.toBeNull());
    const scene = currentScene!;
    // Cell 1: the prompt is a rendered markdown block at rest (§2.3 focus
    // toggle); activating it swaps in the input box, and the prompt is the
    // editor's VALUE, not rendered text.
    const cell1 = cellEl(canvasElement, scene.blockedCellId);
    await userEvent.click(
      await within(cell1).findByRole("button", {
        name: `edit prompt ${scene.blockedCellId}`,
      }),
    );
    await within(cell1).findByLabelText(`prompt ${scene.blockedCellId}`);
    expect(
      (
        within(cell1).getByLabelText(
          `prompt ${scene.blockedCellId}`,
        ) as HTMLTextAreaElement
      ).value,
    ).toBe("List the workspace root, then write a summary into src/notes.md.");
    // The top-right engine selector.
    await within(cell1).findByLabelText(`engine for ${scene.blockedCellId}`);
    // The live draft streams inside the cell's single output block (scoped:
    // cell 2 streams too, so never query page-wide).
    const block1 = blockEl(canvasElement, scene.blockedCellId);
    await within(block1).findByRole("region", { name: "streaming run output" });
    // The permission card blocks the run; resolving lands it in the record.
    const approval = await within(block1).findByRole("group", {
      name: "Permission request: write_file",
    });
    await userEvent.click(
      within(approval).getByRole("button", { name: "Allow once" }),
    );
    await within(block1).findByText("allow-once");
    // The question card waits with its option chips.
    const block2 = blockEl(canvasElement, scene.questionCellId);
    const question = await within(block2).findByRole("group", {
      name: "The agent asks a question",
    });
    await within(question).findByRole("button", { name: "Yes, full graph" });
    // The finalized record cell shows the subagent section and record rows.
    const cell3 = cellEl(canvasElement, scene.recordCellId);
    await within(cell3).findByRole("heading", {
      level: 2,
      name: "sub: researcher",
    });
    await within(cell3).findByText("yes, but not peer ones");
    // The terminal cell mounted a live xterm.
    await waitFor(() => {
      expect(
        cellEl(canvasElement, scene.xtermCellId).querySelector(".xterm"),
      ).not.toBeNull();
    });
  },
};

export const Dark: StoryObj = {
  render: () => (
    <div
      className="dark"
      style={{ background: "var(--background)", minHeight: "100vh" }}
    >
      <NotebookShowcaseScene />
    </div>
  ),
};
