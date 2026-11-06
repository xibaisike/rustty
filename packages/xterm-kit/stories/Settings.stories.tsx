import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import { NotebookDocument } from "../src/views/NotebookView";
import { SettingsDialog } from "../src/views/SettingsDialog";

/**
 * Settings dialog stories (UIUX.md §5.9): notebook configuration lives here
 * and nowhere on the document surface.
 *
 *  - `SettingsOpen` — a seeded notebook behind the dialog with the three tab
 *    groups (AGENT / CONTEXT / Appearance): key reference + workspace +
 *    context block are explicit (`set`), model and theme are inheriting
 *    defaults (`default`).
 *  - `OpenedFromHeader` — the real NotebookDocument scene; the play function
 *    opens the dialog from the header's gear button, proving that the sole
 *    entry point is the chrome (§5.9.1).
 */
function seededController(): NotebookController {
  const model = new NotebookModel({
    initialConfig: {
      engine: "dsh-headless",
      model: "", // inherited: engine default
      keyRef: "deepseek", // explicit reference label (never key material)
      cwd: "/workspace/notebooks/research", // explicit
      contextBlock: "Answer in terse bullets.\nAudience: the platform team.", // explicit
      theme: "", // follows the host until saved
    },
    engines: ["dsh-headless", "claude-code", "codex-json"],
  });

  model.insertAgentCell({
    prompt: "Summarise the workspace root in three bullets.",
  });
  model.insertMarkdownCell({
    text: [
      "# Research notebook",
      "",
      "Engine default, model default, shared context block and workspace root",
      "live in **Settings** — the document surface carries no configuration.",
    ].join("\n"),
  });

  return new NotebookController({ model, channel: new MockRunChannel() });
}

const meta: Meta = {
  title: "xterm-kit/Settings",
  parameters: { layout: "fullscreen" },
};

export default meta;

export const SettingsOpen: StoryObj = {
  render: function Render() {
    const [controller] = React.useState(seededController);
    const [open, setOpen] = React.useState(true);
    return (
      <NotebookContextProvider controller={controller}>
        <div
          style={{ maxWidth: 1180, width: "100%", fontFamily: "sans-serif" }}
        >
          <NotebookDocument />
          <SettingsDialog open={open} onOpenChange={setOpen} />
        </div>
      </NotebookContextProvider>
    );
  },
};

export const OpenedFromHeader: StoryObj = {
  render: function Render() {
    const [controller] = React.useState(seededController);
    return (
      <NotebookContextProvider controller={controller}>
        <div
          style={{ maxWidth: 1180, width: "100%", fontFamily: "sans-serif" }}
        >
          <NotebookDocument />
        </div>
      </NotebookContextProvider>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open settings" }),
    );
    const dialog = await within(document.body).findByRole("dialog", {
      name: "Notebook settings",
    });
    // The dialog fades in; assert visibility once the enter animation settles.
    // The fields group into three tabs; AGENT is the default panel.
    await waitFor(() =>
      expect(within(dialog).getByRole("tab", { name: "AGENT" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(within(dialog).getByLabelText("engine")).toBeVisible(),
    );
    await userEvent.click(
      within(dialog).getByRole("tab", { name: "Appearance" }),
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Dark" }),
      ).toBeVisible(),
    );
  },
};
