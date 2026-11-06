import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import type { CellEvent } from "../src/contract/index";
import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import { NotebookDocument } from "../src/views/NotebookView";

/**
 * The `@`-reference surface (UIUX.md §2.3/§5.10): one seeded notebook that
 * shows the whole composition story on the document itself —
 *
 *  - the consumer chat cell's prompt ends with `@desi`, so the inline menu
 *    opens on interaction (the play function types the next character and
 *    leaves the filtered list open for the visual review),
 *  - the footer chip row carries all three reference states at once:
 *    a resolved `@design-v2` (its producer cell has output), a dashed
 *    `@pending run` (no finalized output yet), and a dashed `(missing cell)`
 *    for a target that has been deleted,
 *  - a `research-notes` text cell gives the menu a second, unrelated kind.
 *
 * Notebook configuration (including the context block) lives in the Settings
 * dialog, so this scene deliberately seeds no context editor on the document
 * surface.
 */
interface Scene {
  model: NotebookModel;
  controller: NotebookController;
  channel: MockRunChannel;
  producerId: string;
  pendingId: string;
  notesId: string;
  consumerId: string;
}

/** A cell id that no longer exists: drives the `(missing cell)` chip state. */
const DELETED_CELL_ID = "cell-deleted";

function buildScene(): Scene {
  const model = new NotebookModel({
    initialConfig: {
      engine: "dsh-headless",
      keyRef: "deepseek",
      cwd: "/workspace/nb",
    },
    engines: ["dsh-headless", "mock"],
  });
  const channel = new MockRunChannel({ idPrefix: "refs" });
  const controller = new NotebookController({ model, channel });

  // Producer cell driven through the real model pipeline to a finalized
  // output cell, so its reference resolves for real. Its first meaningful
  // prompt line ("design-v2") is the label the @ token carries.
  const producerId = model.insertAgentCell({
    prompt: "# design-v2\nList the workspace root, then reply ok.",
  });
  model.beginRun(producerId, "refs-run");
  const events: CellEvent[] = [
    {
      type: "run-start",
      engine: "dsh-headless",
      engineVersion: "0.0.0-story",
      sessionId: "session-refs",
      cwd: "/workspace/nb",
    },
    { type: "message-chunk", kind: "text", text: "Listed 12 files. ok." },
    { type: "run-end", status: "completed" },
  ];
  model.applyEvents("refs-run", events);
  model.flushNow();

  // A hand-edited text cell: a second kind in the menu, resolved by its text.
  const notesId = model.insertMarkdownCell({
    text: "# research-notes\n\nRe-runs never overwrite this cell.",
  });
  // A chat cell that has never run: the dashed "no output yet" reference.
  const pendingId = model.insertAgentCell({ prompt: "pending run" });

  // The consumer: its prompt carries the tokens (the text is the view's source
  // of truth) and the menu is shown open on the trailing `@desi` query.
  const consumerId = model.insertAgentCell({
    prompt:
      "Summarise @design-v2 and reconcile with @research-notes and @pending run and remove @removed cell then sketch @desi",
  });
  model.setCellRefs(consumerId, [
    producerId,
    notesId,
    pendingId,
    DELETED_CELL_ID,
  ]);

  return {
    model,
    controller,
    channel,
    producerId,
    pendingId,
    notesId,
    consumerId,
  };
}

/**
 * Per-mount scenes: each render builds its own model + controller so switching
 * stories never shares a live controller. The play function reaches the
 * CURRENT scene through this module slot (cell ids are stable within a scene).
 */
let currentScene: Scene | null = null;

function RefsScene() {
  const [scene] = React.useState(buildScene);
  React.useEffect(() => {
    currentScene = scene;
    return () => {
      scene.controller.dispose();
    };
  }, [scene]);
  return (
    <NotebookContextProvider controller={scene.controller}>
      <NotebookDocument />
    </NotebookContextProvider>
  );
}

const meta: Meta = {
  title: "xterm-kit/RefsAndContext",
  parameters: { layout: "padded" },
};

export default meta;

export const SeededReferencesAndContext: StoryObj = {
  render: () => <RefsScene />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(currentScene).not.toBeNull());
    const scene = currentScene!;
    const cell = canvasElement.querySelector<HTMLElement>(
      `section[data-cell-id="${scene.consumerId}"]`,
    );
    if (!cell)
      throw new Error(`consumer cell ${scene.consumerId} not rendered`);
    // The prompt is a rendered markdown block at rest (§2.3 focus toggle);
    // activating it swaps in the input box, caret at the end.
    await userEvent.click(
      await within(cell).findByRole("button", {
        name: `edit prompt ${scene.consumerId}`,
      }),
    );
    const textarea = (await within(cell).findByLabelText(
      `prompt ${scene.consumerId}`,
    )) as HTMLTextAreaElement;
    expect(textarea.value.endsWith("@desi")).toBe(true);

    // Type the next query character at the caret: the inline menu opens,
    // filtered to labels/ids containing "desig".
    await userEvent.click(textarea);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    await userEvent.keyboard("g");
    const menu = await within(cell).findByRole("listbox", {
      name: `cells to reference from ${scene.consumerId}`,
    });
    await within(menu).findByText("@design-v2");
    expect(within(menu).getByText("has output")).toBeInTheDocument();
    expect(textarea).toHaveAttribute("aria-expanded", "true");

    // The chip row mirrors the text's tokens: resolved, no-output, missing.
    const chips = within(cell).getByRole("list", {
      name: `references of ${scene.consumerId}`,
    });
    expect(within(chips).getByText("@design-v2")).toBeInTheDocument();
    expect(within(chips).getByText("@pending run")).toBeInTheDocument();
    expect(within(chips).getByText("@(missing cell)")).toBeInTheDocument();
    expect(chips.querySelector('[data-missing="true"]')).not.toBeNull();
  },
};
