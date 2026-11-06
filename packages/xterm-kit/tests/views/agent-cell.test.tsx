/**
 * AgentCell prompt-card tests (UIUX.md §2.3):
 *
 *  - FOCUS TOGGLE: a non-empty prompt renders as a read-only markdown block
 *    at rest; activating it (click / Enter) swaps in the input box with the
 *    caret in the field; blur or Esc swaps back. An EMPTY prompt always
 *    shows the input box (nothing to render — the field is the invitation).
 *  - HEADER: no min/max actions live on the chat cell; the header shows the
 *    effective MODEL ID (the latest run's recorded model when known, else
 *    the notebook default, else the "engine default" fallback) beside the
 *    per-cell engine selector.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { AgentCell } from "../../src/views/AgentCell";

function setup(options?: {
  prompt?: string;
  model?: string;
  /** A recorded terminal run; its model wins the header readout (§5.9). */
  run?: { runId: string; model?: string };
}): { model: NotebookModel; cellId: string; cell: HTMLElement } {
  const model = new NotebookModel({
    initialConfig: { engine: "dsh-headless", model: options?.model ?? "" },
  });
  let cellId: string;
  if (options?.run !== undefined) {
    cellId = "chat";
    model.hydrate({
      cells: [
        {
          kind: "agent",
          id: cellId,
          prompt: options.prompt ?? "p",
          runIds: [options.run.runId],
        },
      ],
      runs: [
        {
          runId: options.run.runId,
          cellId,
          phase: "completed",
          ...(options.run.model !== undefined
            ? { model: options.run.model }
            : {}),
        },
      ],
    });
  } else {
    cellId = model.insertAgentCell({ prompt: options?.prompt ?? "" });
  }
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  render(
    <NotebookContextProvider controller={controller}>
      <AgentCell cellId={cellId} />
    </NotebookContextProvider>,
  );
  const cell = document.querySelector<HTMLElement>(
    `section[data-cell-kind="agent"][data-cell-id="${cellId}"]`,
  )!;
  expect(cell).not.toBeNull();
  return { model, cellId, cell };
}

const previewOf = (cell: HTMLElement): HTMLElement | null =>
  cell.querySelector<HTMLElement>(".xk-agent-prompt-preview");

describe("AgentCell — prompt focus toggle (§2.3)", () => {
  it("renders a non-empty prompt as a markdown block, not an input box", () => {
    const { cell } = setup({ prompt: "# Plan\n\ndo the thing" });
    // Rendered markdown: the heading is real markup, and no textbox exists.
    expect(
      within(cell).getByRole("heading", { level: 1, name: "Plan" }),
    ).toBeInTheDocument();
    expect(within(cell).queryByRole("textbox")).toBeNull();
    expect(previewOf(cell)).not.toBeNull();
    expect(previewOf(cell)).toHaveAttribute("role", "button");
  });

  it("clicking the preview swaps in the input box with the caret at the end", async () => {
    const user = userEvent.setup();
    const { model, cellId, cell } = setup({ prompt: "draft the plan" });

    await user.click(previewOf(cell)!);
    const editor = within(cell).getByLabelText(
      `prompt ${cellId}`,
    ) as HTMLTextAreaElement;
    expect(editor).toHaveFocus();
    expect(editor.value).toBe("draft the plan");
    expect(editor.selectionStart).toBe("draft the plan".length);

    // Typing still lands in the model (the editor is the same PromptEditor).
    await user.type(editor, " today");
    const cellState = model.getSnapshot().cells[cellId]!;
    expect(cellState.kind === "agent" ? cellState.prompt : "").toBe(
      "draft the plan today",
    );
  });

  it("blur returns to the markdown preview", async () => {
    const user = userEvent.setup();
    const { cellId, cell } = setup({ prompt: "draft the plan" });

    await user.click(previewOf(cell)!);
    expect(within(cell).getByLabelText(`prompt ${cellId}`)).toBeInTheDocument();

    await user.click(document.body);
    await waitFor(() => expect(within(cell).queryByRole("textbox")).toBeNull());
    expect(previewOf(cell)).toHaveTextContent("draft the plan");
  });

  it("Esc returns to the preview and keeps keyboard focus on it", async () => {
    const user = userEvent.setup();
    const { cellId, cell } = setup({ prompt: "draft the plan" });

    await user.click(previewOf(cell)!);
    expect(within(cell).getByLabelText(`prompt ${cellId}`)).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(within(cell).queryByRole("textbox")).toBeNull());
    await waitFor(() => expect(previewOf(cell)).toHaveFocus());
  });

  it("Enter on the focused preview enters edit mode", async () => {
    const user = userEvent.setup();
    const { cellId, cell } = setup({ prompt: "draft the plan" });

    previewOf(cell)!.focus();
    await user.keyboard("{Enter}");
    expect(within(cell).getByLabelText(`prompt ${cellId}`)).toBeInTheDocument();
  });

  it("an empty prompt always shows the input box", () => {
    const { cellId, cell } = setup({ prompt: "" });
    expect(within(cell).getByLabelText(`prompt ${cellId}`)).toBeInTheDocument();
    expect(previewOf(cell)).toBeNull();
  });
});

describe("AgentCell — header readout (§2.3)", () => {
  it("carries no min/max actions", () => {
    const { cell } = setup({ prompt: "p" });
    expect(
      within(cell).queryByRole("button", { name: "Collapse cell" }),
    ).toBeNull();
    expect(
      within(cell).queryByRole("button", { name: "Expand cell" }),
    ).toBeNull();
    expect(
      within(cell).queryByRole("button", { name: "Fullscreen" }),
    ).toBeNull();
    expect(
      within(cell).queryByRole("button", { name: "Exit fullscreen" }),
    ).toBeNull();
  });

  it("shows the notebook default model id", () => {
    const { cell } = setup({ prompt: "p", model: "qwen3.8-max" });
    const readout = cell.querySelector<HTMLElement>(".xk-agent-model")!;
    expect(readout).toHaveTextContent("qwen3.8-max");
    expect(readout.dataset.modelId).toBe("qwen3.8-max");
  });

  it("the latest run's recorded model wins over the notebook default", () => {
    const { cell } = setup({
      prompt: "p",
      model: "qwen3.8-max",
      run: { runId: "run-1", model: "sonnet-4.5" },
    });
    expect(cell.querySelector(".xk-agent-model")).toHaveTextContent(
      "sonnet-4.5",
    );
  });

  it("falls back to 'engine default' when no model is known", () => {
    const { cell } = setup({ prompt: "p" });
    const readout = cell.querySelector<HTMLElement>(".xk-agent-model")!;
    expect(readout).toHaveTextContent("engine default");
    expect(readout.dataset.modelId).toBeUndefined();
  });

  it("opens per-cell settings to override model and workspace", async () => {
    const user = userEvent.setup();
    const { model, cellId, cell } = setup({
      prompt: "p",
      model: "notebook-model",
    });
    await user.click(
      within(cell).getByRole("button", { name: `settings for ${cellId}` }),
    );

    const menu = await screen.findByRole("menu");
    const titleInput = within(menu).getByLabelText(
      "Cell title",
    ) as HTMLInputElement;
    await user.clear(titleInput);
    await user.type(titleInput, "Planning notes");
    const modelInput = within(menu).getByLabelText("Model") as HTMLInputElement;
    expect(modelInput.placeholder).toBe("notebook-model");
    await user.clear(modelInput);
    await user.type(modelInput, "sonnet-4.5");
    const cwdInput = within(menu).getByLabelText(
      "Workspace",
    ) as HTMLInputElement;
    await user.type(cwdInput, "/ws/sub");

    const state = model.getSnapshot().cells[cellId]!;
    expect(state.kind === "agent" ? state.title : undefined).toBe(
      "Planning notes",
    );
    expect(state.kind === "agent" ? state.model : undefined).toBe("sonnet-4.5");
    expect(state.kind === "agent" ? state.cwd : undefined).toBe("/ws/sub");
    expect(cell.querySelector(".xk-agent-cell-title")).toHaveTextContent(
      "Planning notes",
    );

    await user.click(
      screen.getByRole("menuitem", { name: "Use notebook defaults" }),
    );
    const reset = model.getSnapshot().cells[cellId]!;
    expect(reset.kind === "agent" ? reset.title : undefined).toBeUndefined();
    expect(reset.kind === "agent" ? reset.model : undefined).toBeUndefined();
    expect(reset.kind === "agent" ? reset.cwd : undefined).toBeUndefined();

    await user.click(
      within(cell).getByRole("button", { name: `settings for ${cellId}` }),
    );
    const escapeInput = within(await screen.findByRole("menu")).getByLabelText(
      "Cell title",
    );
    escapeInput.focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(cell).getByRole("button", { name: `settings for ${cellId}` }),
      ).toHaveFocus(),
    );
  });

  it("collapses and expands the run output from the cell header", async () => {
    const user = userEvent.setup();
    const { cellId, cell } = setup({
      prompt: "p",
      run: { runId: "run-1" },
    });
    const output = document.querySelector<HTMLElement>(
      `[data-output-block="true"][data-cell-id="${cellId}"]`,
    );
    expect(output).not.toBeNull();
    const collapse = within(cell).getByRole("button", {
      name: "Collapse run output",
    });

    expect(collapse).toHaveAttribute("aria-expanded", "true");
    await user.click(collapse);
    expect(
      within(cell).getByRole("button", { name: "Expand run output" }),
    ).toHaveAttribute("aria-expanded", "false");
    await waitFor(() =>
      expect(
        document.querySelector(
          `[data-output-block="true"][data-cell-id="${cellId}"]`,
        ),
      ).toHaveAttribute("data-collapsed", "true"),
    );
  });

  it("keeps the per-cell engine selector in the header", () => {
    const { cellId, cell } = setup({ prompt: "p" });
    expect(
      within(cell).getByLabelText(`engine for ${cellId}`),
    ).toBeInTheDocument();
  });
});
