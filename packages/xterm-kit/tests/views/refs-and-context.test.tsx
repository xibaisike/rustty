/**
 * The inline `@`-mention menu + the footer reference chips (UIUX.md
 * §2.3/§5.10). Replaces the old popover-picker + context-block-on-surface
 * suite: the picker is now a chip row fed by prompt tokens, and the context
 * block moved to the Settings dialog (covered by its own view test).
 *
 * The components are mounted directly with the real NotebookModel /
 * NotebookController / MockRunChannel composition (house MVC), so the RTL
 * assertions exercise the production wiring without depending on the chat
 * cell's surrounding chrome.
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { CellEvent } from "../../src/contract/index";
import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { NotebookDocument } from "../../src/views/NotebookView";
import { PromptEditor } from "../../src/views/PromptEditor";
import { RefsPicker } from "../../src/views/RefsPicker";

interface SceneIds {
  consumer: string;
  design: string;
  notes: string;
  pending: string;
  xterm: string;
  [key: string]: string;
}

function setup(build: (model: NotebookModel) => SceneIds) {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  const ids = build(model);
  const channel = new MockRunChannel();
  const controller = new NotebookController({ model, channel });
  const view = render(
    <NotebookContextProvider controller={controller}>
      <PromptEditor cellId={ids.consumer} />
      <RefsPicker cellId={ids.consumer} />
    </NotebookContextProvider>,
  );
  const textarea = screen.getByLabelText(`prompt ${ids.consumer}`) as HTMLTextAreaElement;
  return { model, controller, channel, ids, textarea, ...view };
}

function promptOf(model: NotebookModel, cellId: string): string {
  const cell = model.getSnapshot().cells[cellId]!;
  return cell.kind === "agent" ? cell.prompt : "";
}

function refsOf(model: NotebookModel, cellId: string): string[] {
  const cell = model.getSnapshot().cells[cellId]!;
  return cell.kind === "agent" ? cell.refs : [];
}

function menuOptions(): HTMLElement[] {
  return within(screen.getByRole("listbox")).getAllByRole("option");
}

function optionLabels(): string[] {
  return menuOptions().map((option) => option.querySelector(".xk-mention-label")?.textContent ?? "");
}

/** Click into the field and put the caret after the current value. */
async function focusAtEnd(user: UserEvent, textarea: HTMLTextAreaElement): Promise<void> {
  await user.click(textarea);
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/** Drive a run to a finalized output cell through the real model pipeline. */
function finalizeAgentRun(model: NotebookModel, cellId: string, runId: string, answer: string): string | undefined {
  act(() => {
    model.beginRun(cellId, runId);
    const events: CellEvent[] = [
      {
        type: "run-start",
        engine: "dsh-headless",
        engineVersion: "0.0.0-test",
        sessionId: `session-${runId}`,
        cwd: "/ws/root",
      },
      { type: "message-chunk", kind: "text", text: answer },
      { type: "run-end", status: "completed" },
    ];
    model.applyEvents(runId, events);
    model.flushNow();
  });
  return model.getSnapshot().runs[runId]?.finalizedCellId;
}

function baseScene(model: NotebookModel): SceneIds {
  const design = model.insertMarkdownCell({ text: "# design-v2\n\nFinalized design notes." });
  const notes = model.insertMarkdownCell({ text: "# research-notes" });
  const pending = model.insertAgentCell({ prompt: "pending run" });
  const xterm = model.insertXtermCell({ title: "zsh" });
  const consumer = model.insertAgentCell({ prompt: "" });
  return { consumer, design, notes, pending, xterm };
}

describe("PromptEditor — @ mention trigger", () => {
  it("opens the menu on @ at a word boundary and never inside a word", async () => {
    const user = userEvent.setup();
    const { ids, textarea } = setup(baseScene);

    await user.click(textarea);
    await user.type(textarea, "user@host");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(textarea).toHaveAttribute("aria-expanded", "false");

    await user.clear(textarea);
    await user.type(textarea, "@");
    const listbox = await screen.findByRole("listbox");
    expect(textarea).toHaveAttribute("aria-expanded", "true");
    expect(textarea).toHaveAttribute("aria-controls", listbox.id);
    expect(listbox).toHaveAttribute("id", `xk-mention-${ids.consumer}`);
    // All other document cells, in document order; the edited cell excluded.
    expect(optionLabels()).toEqual(["@design-v2", "@research-notes", "@pending run", "@zsh"]);
  });

  it("filters by label or cell id and points aria-activedescendant at the highlight", async () => {
    const user = userEvent.setup();
    const { ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@desi");
    expect(optionLabels()).toEqual(["@design-v2"]);
    expect(menuOptions()[0]!.getAttribute("aria-selected")).toBe("true");
    expect(textarea).toHaveAttribute("aria-activedescendant", menuOptions()[0]!.id);

    await user.clear(textarea);
    await user.type(textarea, `@${ids.notes}`);
    expect(optionLabels()).toEqual(["@research-notes"]);

    await user.keyboard("{ArrowDown}{ArrowUp}");
    expect(menuOptions()[0]!.getAttribute("aria-selected")).toBe("true");
  });

  it("shows one inert 'no matching cells' row and 'no other cells' for an empty notebook", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@zzzz");
    const inert = menuOptions();
    expect(inert).toHaveLength(1);
    expect(inert[0]).toHaveTextContent("no matching cells");
    expect(inert[0]).toHaveAttribute("aria-disabled", "true");
    // Inert: clicking it accepts nothing.
    await user.click(inert[0]!);
    expect(promptOf(model, ids.consumer)).toBe("@zzzz");
    expect(refsOf(model, ids.consumer)).toEqual([]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    // A notebook with no other cells lists the reason instead of vanishing.
    const lonely = setup((model) => {
      const consumer = model.insertAgentCell({ prompt: "" });
      return { consumer, design: "", notes: "", pending: "", xterm: "" };
    });
    await focusAtEnd(user, lonely.textarea);
    await user.type(lonely.textarea, "@");
    expect(menuOptions()).toHaveLength(1);
    expect(menuOptions()[0]).toHaveTextContent("no other cells");
  });
});

describe("PromptEditor — keyboard semantics", () => {
  it("↑/↓ move the highlight, Enter accepts, and the token registers a ref", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@res");
    expect(optionLabels()).toEqual(["@research-notes"]);

    await user.keyboard("{ArrowDown}");
    expect(menuOptions()[0]!.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{Enter}");

    expect(promptOf(model, ids.consumer)).toBe("@research-notes ");
    expect(refsOf(model, ids.consumer)).toEqual([ids.notes]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe("@research-notes ".length);

    // The footer chip mirrors the accepted token.
    const chips = screen.getByRole("list", { name: `references of ${ids.consumer}` });
    expect(within(chips).getByText("@research-notes")).toBeInTheDocument();
  });

  it("accepts with Tab", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@desi");
    await user.keyboard("{Tab}");
    expect(promptOf(model, ids.consumer)).toBe("@design-v2 ");
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);
    expect(textarea).toHaveFocus();
  });

  it("Esc dismisses without removing the typed @ and the next keystroke is ordinary text", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@des");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(textarea).toHaveAttribute("aria-expanded", "false");
    expect(promptOf(model, ids.consumer)).toBe("@des");

    await user.type(textarea, "i");
    expect(promptOf(model, ids.consumer)).toBe("@desi");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(refsOf(model, ids.consumer)).toEqual([]);
  });

  it("moves the highlight with arrow keys and wraps at the ends", async () => {
    const user = userEvent.setup();
    const { textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@");
    expect(menuOptions()[0]!.getAttribute("aria-selected")).toBe("true");

    await user.keyboard("{ArrowDown}");
    expect(menuOptions()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(textarea).toHaveAttribute("aria-activedescendant", menuOptions()[1]!.id);

    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(menuOptions()[3]!.getAttribute("aria-selected")).toBe("true");
  });
});

describe("PromptEditor — pointer accept and the token/ref mirror", () => {
  it("clicking a row inserts the token, adds the ref, keeps focus in the textarea", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@desi");
    await user.click(screen.getByRole("option", { name: /@design-v2/ }));

    expect(promptOf(model, ids.consumer)).toBe("@design-v2 ");
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe("@design-v2 ".length);
  });

  it("allows duplicate tokens but keeps exactly one ref (composition dedupe)", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@desi");
    await user.keyboard("{Enter}");
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "again @desi");
    await user.keyboard("{Enter}");

    expect(promptOf(model, ids.consumer).match(/@design-v2/g)).toHaveLength(2);
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);
  });

  it("deleting the token text prunes the chip (the chips are a view of the text)", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup((m) => {
      const scene = baseScene(m);
      m.setCellPrompt(scene.consumer, "Summarise @design-v2");
      m.setCellRefs(scene.consumer, [scene.design]);
      return scene;
    });

    expect(screen.getByRole("list", { name: `references of ${ids.consumer}` })).toBeInTheDocument();
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);

    await user.clear(textarea);
    expect(promptOf(model, ids.consumer)).toBe("");
    expect(refsOf(model, ids.consumer)).toEqual([]);
    expect(screen.queryByRole("list", { name: `references of ${ids.consumer}` })).not.toBeInTheDocument();
  });

  it("shows no chip row at all when the cell has no refs", () => {
    const { ids } = setup(baseScene);
    expect(screen.queryByRole("list", { name: `references of ${ids.consumer}` })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove reference/ })).not.toBeInTheDocument();
  });
});

describe("RefsPicker — footer chips", () => {
  it("removing a chip removes the ref and its first @token from the prompt", async () => {
    const user = userEvent.setup();
    const { model, ids } = setup((m) => {
      const scene = baseScene(m);
      m.setCellPrompt(scene.consumer, "Summarise @design-v2 and reconcile");
      m.setCellRefs(scene.consumer, [scene.design]);
      return scene;
    });

    const chips = screen.getByRole("list", { name: `references of ${ids.consumer}` });
    expect(within(chips).getByText("@design-v2")).toBeInTheDocument();

    await user.click(within(chips).getByRole("button", { name: "remove reference design-v2" }));

    expect(refsOf(model, ids.consumer)).toEqual([]);
    expect(promptOf(model, ids.consumer)).toBe("Summarise and reconcile");
    expect(screen.queryByRole("list", { name: `references of ${ids.consumer}` })).not.toBeInTheDocument();
  });

  it("renders a no-output chip dashed-but-removable and names the target in its title", async () => {
    const user = userEvent.setup();
    const { model, ids } = setup((m) => {
      const scene = baseScene(m);
      m.setCellPrompt(scene.consumer, "wait on @pending run");
      m.setCellRefs(scene.consumer, [scene.pending]);
      return scene;
    });

    const chips = screen.getByRole("list", { name: `references of ${ids.consumer}` });
    const chip = chips.querySelector<HTMLElement>(`[data-ref-id="${ids.pending}"]`)!;
    expect(chip.getAttribute("data-resolved")).toBe("false");
    expect(chip).toHaveTextContent("@pending run");
    expect(chip.getAttribute("title")).toMatch(/no finalized output yet/);

    await user.click(within(chip).getByRole("button", { name: "remove reference pending run" }));
    expect(refsOf(model, ids.consumer)).toEqual([]);
    expect(promptOf(model, ids.consumer)).toBe("wait on");
  });

  it("renders a deleted target as a dashed (missing cell) chip that is still removable", async () => {
    const user = userEvent.setup();
    const { model, ids } = setup((m) => {
      const scene = baseScene(m);
      m.setCellPrompt(scene.consumer, "keep @design-v2 and @removed cell");
      m.setCellRefs(scene.consumer, [scene.design, "cell-deleted"]);
      return scene;
    });

    const chips = screen.getByRole("list", { name: `references of ${ids.consumer}` });
    const missing = chips.querySelector<HTMLElement>('[data-ref-id="cell-deleted"]')!;
    expect(missing.getAttribute("data-missing")).toBe("true");
    expect(missing).toHaveTextContent("@(missing cell)");

    await user.click(within(missing).getByRole("button", { name: "remove reference (missing cell)" }));
    expect(refsOf(model, ids.consumer)).toEqual([ids.design]);
  });

  it("does not render a chip for a hidden run-output cell", () => {
    const { ids } = setup((m) => {
      const producer = m.insertAgentCell({ prompt: "produce" });
      const design = m.insertMarkdownCell({ text: "# design-v2" });
      const consumer = m.insertAgentCell({ prompt: "keep @produce and @design-v2" });
      const hidden = finalizeAgentRun(m, producer, "run-hidden", "FINAL ANSWER")!;
      m.setCellRefs(consumer, [producer, hidden, design]);
      return { consumer, design, notes: "", pending: "", xterm: "", hidden };
    });

    const chips = screen.getByRole("list", { name: `references of ${ids.consumer}` });
    expect(chips.querySelectorAll(".xk-refs-chip-row")).toHaveLength(2);
    expect(chips.querySelector(`[data-ref-id="${ids.hidden}"]`)).toBeNull();
    expect(within(chips).getByText("@produce")).toBeInTheDocument();
    expect(within(chips).getByText("@design-v2")).toBeInTheDocument();
  });
});

describe("PromptEditor — menu availability", () => {
  it("lists a no-output cell as a dashed row that is still selectable", async () => {
    const user = userEvent.setup();
    const { model, ids, textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@pend");
    const option = menuOptions()[0]!;
    expect(option).toHaveTextContent("@pending run");
    expect(option).toHaveTextContent("chat");
    expect(option).toHaveTextContent("no output yet");
    expect(option.getAttribute("data-resolved")).toBe("false");

    await user.click(option);
    expect(promptOf(model, ids.consumer)).toBe("@pending run ");
    expect(refsOf(model, ids.consumer)).toEqual([ids.pending]);
  });

  it("states availability per row and gives every kind its product word", async () => {
    const user = userEvent.setup();
    const { textarea } = setup(baseScene);

    await focusAtEnd(user, textarea);
    await user.type(textarea, "@");
    const byLabel = new Map(menuOptions().map((option) => [option.querySelector(".xk-mention-label")?.textContent, option]));
    expect(byLabel.get("@design-v2")).toHaveTextContent("text");
    expect(byLabel.get("@design-v2")).toHaveTextContent("has output");
    expect(byLabel.get("@research-notes")).toHaveTextContent("text");
    expect(byLabel.get("@pending run")).toHaveTextContent("chat");
    expect(byLabel.get("@pending run")).toHaveTextContent("no output yet");
    expect(byLabel.get("@zsh")).toHaveTextContent("terminal");
    expect(byLabel.get("@zsh")).toHaveTextContent("no output yet");
  });
});

describe("integrated chat cell — footer chips", () => {
  it("accepts a mention in the real AgentCell and mirrors it in the footer chip row", async () => {
    const user = userEvent.setup();
    const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
    const design = model.insertMarkdownCell({ text: "# design-v2\n\nFinalized design notes." });
    const consumer = model.insertAgentCell({ prompt: "" });
    const controller = new NotebookController({ model, channel: new MockRunChannel() });
    render(
      <NotebookContextProvider controller={controller}>
        <NotebookDocument />
      </NotebookContextProvider>,
    );

    const section = document.querySelector<HTMLElement>(`section[data-cell-kind="agent"][data-cell-id="${consumer}"]`)!;
    const textarea = within(section).getByLabelText(`prompt ${consumer}`) as HTMLTextAreaElement;
    await user.click(textarea);
    await user.type(textarea, "@desi");
    await user.click(within(within(section).getByRole("listbox")).getByRole("option", { name: /@design-v2/ }));

    expect(promptOf(model, consumer)).toBe("@design-v2 ");
    expect(refsOf(model, consumer)).toEqual([design]);
    const chips = within(section).getByRole("list", { name: `references of ${consumer}` });
    expect(within(chips).getByText("@design-v2")).toBeInTheDocument();
    expect(within(section).queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(within(chips).getByRole("button", { name: "remove reference design-v2" }));
    expect(promptOf(model, consumer)).toBe("");
    expect(refsOf(model, consumer)).toEqual([]);
    expect(within(section).queryByRole("list", { name: `references of ${consumer}` })).not.toBeInTheDocument();
  });
});
