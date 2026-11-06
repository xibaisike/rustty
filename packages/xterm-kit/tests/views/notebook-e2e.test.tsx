/**
 * End-to-end verification twin of the storybook story (task 5.4): the mock
 * engine runs the sampled tools fixture through controller → model → views
 * with outline and finalization, playing to a finalized markdown cell with
 * ZERO console errors/warnings. This is the CI-enforceable form of "the
 * story plays to a finalized markdown cell without console errors"; the
 * story itself (stories/NotebookEndToEnd.stories.tsx) mirrors it for humans
 * and asserts the same beats in its play function.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { RawByteSidecar } from "../../src/persist/sidecar";
import { NotebookDocument } from "../../src/views/NotebookView";
import { fixtureBytes } from "../helpers/fixtures";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("notebook end-to-end with the mock engine (task 5.4)", () => {
  it("plays a fixture run to a finalized markdown cell with outline and no console errors", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const user = userEvent.setup();

    const model = new NotebookModel({
      initialConfig: {
        engine: "dsh-headless",
        model: "qwen3.8-max",
        keyRef: "deepseek",
        cwd: "/tmp/dsh-fixture-ws",
        contextBlock: "CONTEXT: e2e demo run.",
      },
    });
    const cellId = model.insertAgentCell({ prompt: "list files, then reply ok" });
    const channel = new MockRunChannel({ idPrefix: "e2e-run" });
    const persisted: Uint8Array[] = [];
    const controller = new NotebookController({
      model,
      channel,
      createSidecar: () =>
        new RawByteSidecar({
          sink: {
            write: (chunk) => {
              persisted.push(chunk);
            },
          },
          debounceMs: 50,
          maxWaitMs: 200,
        }),
    });

    render(
      <NotebookContextProvider controller={controller}>
        <NotebookDocument />
      </NotebookContextProvider>,
    );

    // idle → running: the composed prompt carries context block + cell prompt
    const cell = document.querySelector<HTMLElement>('section[data-cell-kind="agent"]')!;
    // act-wrapped: every external drive (controller calls, paced replay)
    // must flush inside act so the console-clean assertion stays honest
    const runId = await act(async () => controller.runCell(cellId));
    expect(channel.starts[0]!.request.prompt).toBe("CONTEXT: e2e demo run.\n\nlist files, then reply ok");
    await waitFor(() => expect(cell.querySelector('[data-status="running"]')).not.toBeNull());

    // paced replay through the SAME normalize+persist path as a real engine —
    // deterministic two-phase pumping (the timer-paced replayFixture variant
    // is covered in mock.test.ts; a racing full replay here could finalize
    // before the streaming view is observed)
    const bytes = fixtureBytes("successTools");
    const half = Math.floor(bytes.length / 2);
    channel.pumpChunked(runId, bytes.subarray(0, half), 96);

    // streaming: the live draft grows INSIDE the run tab of the cell's single
    // output block (UIUX.md §2.4)
    const outputBlock = document.getElementById("cell-output-cell-1")!;
    const streaming = await within(outputBlock).findByRole("region", { name: "streaming run output" });
    await waitFor(() =>
      expect(within(streaming).queryByRole("heading", { level: 1, name: "dsh-headless" })).toBeInTheDocument(),
    );

    // ... and plays to finalization
    channel.pumpChunked(runId, bytes.subarray(half), 96);
    channel.exit(runId, 0);
    await waitFor(() => expect(cell.querySelector('[data-status="done"]')).not.toBeNull(), { timeout: 4000 });
    const outputs = document.querySelectorAll<HTMLElement>('section[data-mode="finalized"]');
    expect(outputs).toHaveLength(1);
    const output = outputs[0]!;
    expect(output.id).toBe(`run-${runId}`); // outline agent anchor on the finalized cell
    expect(within(output).getByRole("heading", { level: 1, name: "dsh-headless" })).toBeInTheDocument();
    expect(output.textContent).toContain("run: completed · engine: dsh-headless 0.2.1-rc.2");
    expect(output.textContent).toContain("alpha.txt");

    // outline is a map of the document: the cell entry, its run tab, then the
    // run's header tree (UIUX.md §5.6)
    const outline = screen.getByRole("navigation", { name: "Output outline" });
    const entries = within(outline).getAllByRole("listitem");
    expect(entries.map((entry) => entry.getAttribute("data-outline-kind"))).toEqual([
      "cell",
      "run",
      "agent",
      "tool",
      "tool",
    ]);
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    await user.click(within(outline).getByRole("button", { name: /Go to tool: glob/ }));
    // The rail selects the run tab and scrolls after a paint (requestAnimationFrame).
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());

    // tool blocks collapse/expand in the finalized document
    await user.click(within(output).getByRole("button", { name: /^glob/ }));
    expect(await within(output).findByText(/alpha\.txt/, { selector: "pre" })).toBeInTheDocument();

    // persistence rode along verbatim (exit flushed the sidecar)
    await waitFor(() => {
      const total = persisted.reduce((sum, chunk) => sum + chunk.length, 0);
      expect(total).toBe(fixtureBytes("successTools").length);
    });

    // THE console-clean requirement
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    model.dispose();
  });
});
