import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import { NotebookDocument } from "../src/views/NotebookView";
// Vite raw import: the frozen fixture ships inside the story bundle (browser
// storybook has no node:fs). Bytes go through the SAME normalize path as a
// real engine (MockRunChannel → controller → sidecarless noop persistence →
// DshHeadlessAdapter → model → views).
import toolsFixture from "../tests/fixtures/dsh-success-tools.ndjson?raw";

/**
 * Storybook end-to-end story (task 5.4): the mock engine runs the sampled
 * tools fixture through controller → model → views with outline and
 * finalization. It auto-plays on mount: idle → running (prompt + streaming
 * markdown growing under the agent header) → done (finalized markdown cell
 * with collapsed tool blocks + status footer, outline populated). The play
 * function asserts it reaches the finalized cell and expands a tool block.
 */
function NotebookEndToEndScene() {
  const scene = React.useMemo(() => {
    const model = new NotebookModel({
      initialConfig: {
        engine: "dsh-headless",
        model: "qwen3.8-max",
        keyRef: "deepseek",
        cwd: "/tmp/dsh-fixture-ws",
        contextBlock: "CONTEXT: storybook end-to-end demo run.",
      },
    });
    const cellId = model.insertAgentCell({ prompt: "list files, then reply ok" });
    const channel = new MockRunChannel({ idPrefix: "story-run" });
    const controller = new NotebookController({ model, channel });
    return { model, channel, controller, cellId };
  }, []);

  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return; // once, even under remounts
    started.current = true;
    const bytes = new TextEncoder().encode(toolsFixture);
    void (async () => {
      const runId = await scene.controller.runCell(scene.cellId);
      // paced replay (~27 frames ≈ 0.7s): watch the output stream and finalize
      await scene.channel.replayFixture(runId, bytes, { chunkSize: 96, intervalMs: 24 });
    })();
  }, [scene]);

  return (
    <NotebookContextProvider controller={scene.controller}>
      <NotebookDocument />
    </NotebookContextProvider>
  );
}

const meta: Meta = {
  title: "xterm-kit/Notebook end-to-end",
  parameters: { layout: "padded" },
};

export default meta;

export const MockFixtureRun: StoryObj = {
  render: () => (
    <div style={{ maxWidth: 960, width: "100%", fontFamily: "sans-serif" }}>
      <NotebookEndToEndScene />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // the run auto-plays; wait for the FINALIZED output (footer text)
    await canvas.findByRole("heading", { level: 1, name: "dsh-headless" }, { timeout: 20_000 });
    await waitFor(() => expect(canvasElement.textContent?.includes("run: completed")).toBe(true), {
      timeout: 20_000,
    });
    // status badge reached done (the word also appears on the run tab pill and
    // the outline outcome — scope it to the cell header); the outline shows the
    // fixture's header tree
    await waitFor(() =>
      expect(
        canvasElement.querySelector(
          '[data-cell-kind="agent"] .xk-status-badge[data-status="done"]',
        ),
      ).not.toBeNull(),
    );
    const outline = canvas.getByRole("navigation", { name: "Output outline" });
    await within(outline).findByRole("button", { name: /Go to tool: glob/ });
    // tool blocks render collapsed inside the active run tab; expand the bash
    // error block (the fixture has more than one bash call, so take the first
    // inside the finalized body)
    const user = userEvent.setup();
    const body = await waitFor(() => {
      const el = canvasElement.querySelector<HTMLElement>('section[data-mode="finalized"]');
      expect(el).not.toBeNull();
      return el!;
    });
    await user.click(within(body).getAllByRole("button", { name: /tool: bash/ })[0]!);
    await canvas.findByText(/sandbox mode/, { selector: "pre" });
  },
};
