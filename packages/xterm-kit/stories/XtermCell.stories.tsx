/**
 * XtermCell story (WP3) — the one dark card on the document ground. A single
 * xterm cell inside a minimal NotebookContextProvider (NotebookModel +
 * NotebookController + MockRunChannel, the NotebookEndToEnd composition),
 * driven by the local-echo mock PTY until the server session binding lands.
 *
 * CSS: the global preview loads kit.css (which @imports views.css →
 * xterm.css once the lead's rewrite lands); the direct xterm.css import here
 * keeps this story fully styled until then and dedupes afterwards.
 */
import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, waitFor, within } from "storybook/test";

import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import "../src/style/xterm.css";
import { localEchoPtyFactory } from "../src/terminal";
import { XtermCell } from "../src/views/XtermCell";

function XtermCellScene() {
  const scene = React.useMemo(() => {
    const model = new NotebookModel();
    const cellId = model.insertXtermCell({ title: "zsh · pts/4" });
    const channel = new MockRunChannel({ idPrefix: "story-xterm" });
    const controller = new NotebookController({ model, channel });
    return { controller, cellId };
  }, []);

  return (
    <NotebookContextProvider controller={scene.controller}>
      <XtermCell cellId={scene.cellId} createTransport={localEchoPtyFactory} />
    </NotebookContextProvider>
  );
}

const meta: Meta = {
  title: "xterm-kit/Xterm cell",
  parameters: { layout: "padded" },
};

export default meta;

export const LocalEcho: StoryObj = {
  render: () => (
    <div style={{ maxWidth: 720, width: "100%", marginInline: "auto" }}>
      <XtermCellScene />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // header chrome: mono title, live dot, restart affordance
    await canvas.findByText("zsh · pts/4");
    canvas.getByRole("button", { name: "Restart" });
    // the terminal mounted and the mock PTY's greeting reached the screen
    await waitFor(() => expect(canvasElement.querySelector(".xterm")).not.toBeNull());
    await waitFor(() => expect(canvasElement.textContent).toContain("local echo shell"));
  },
};
