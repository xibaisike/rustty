/**
 * NotebookView / AgentCell / Settings RTL tests (task 5.2; UIUX.md round):
 * run-control wiring end to end through the REAL controller+model+adapter
 * pipeline with the MockRunChannel, streaming INSIDE the run tab (§2.4), and
 * the Settings-dialog secret discipline (key REFERENCE only — no secret input
 * exists, no config chrome on the document surface).
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import {
  NotebookController,
  type RunChannelPort,
} from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { NotebookModel } from "../../src/models/NotebookModel";
import { NotebookDocument } from "../../src/views/NotebookView";
import { fixtureLines } from "../helpers/fixtures";

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function renderNotebook(options?: {
  prebuild?: (model: NotebookModel) => void;
  channel?: RunChannelPort;
}) {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  options?.prebuild?.(model);
  const channel = (options?.channel ?? new MockRunChannel()) as MockRunChannel;
  const controller = new NotebookController({ model, channel });
  const utils = render(
    <NotebookContextProvider controller={controller}>
      <NotebookDocument />
    </NotebookContextProvider>,
  );
  return { model, channel, controller, ...utils };
}

async function addAgentCell(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Chat cell" }));
  return waitFor(() => {
    const cell = document.querySelector<HTMLElement>(
      'section[data-cell-kind="agent"]',
    );
    expect(cell).not.toBeNull();
    return cell!;
  });
}

function badgeOf(cell: HTMLElement): HTMLElement {
  const badge = cell.querySelector<HTMLElement>(".xk-status-badge");
  expect(badge).not.toBeNull();
  return badge!;
}

describe("NotebookView — layout and controls (task 5.2)", () => {
  it("adds an agent cell with idle badge, prompt editor, and run controls", async () => {
    const user = userEvent.setup();
    renderNotebook();
    const cell = await addAgentCell(user);
    expect(badgeOf(cell)).toHaveTextContent("idle");
    expect(badgeOf(cell).dataset.status).toBe("idle");
    expect(within(cell).getByRole("textbox")).toBeInTheDocument(); // prompt editor
    expect(within(cell).getByRole("button", { name: "Run" })).toBeEnabled();
    expect(within(cell).getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("adds and edits a markdown cell through the Edit affordance", async () => {
    const user = userEvent.setup();
    const { model } = renderNotebook({
      prebuild: (m) => {
        m.insertMarkdownCell({ text: "# doc" });
      },
    });
    const section = document.querySelector<HTMLElement>(
      'section[data-mode="finalized"]',
    )!;
    await user.click(within(section).getByRole("button", { name: "Edit" }));
    const textarea = await within(section).findByLabelText("markdown source");
    await user.clear(textarea);
    await user.type(textarea, "# edited doc");
    await user.click(within(section).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const cell = Object.values(model.getSnapshot().cells).find(
        (c) => c.kind === "markdown",
      );
      expect(cell).toMatchObject({ text: "# edited doc", handEdited: true });
    });
    await waitFor(() =>
      expect(
        document.querySelector('section[data-mode="finalized"]'),
      ).toHaveAttribute("data-hand-edited", "true"),
    );
  });
});

describe("NotebookView — run flow (task 5.2)", () => {
  it("runs a cell: streams into the output view, finalizes on exit, badge goes done", async () => {
    const user = userEvent.setup();
    const { channel } = renderNotebook();
    const cell = await addAgentCell(user);
    await user.type(
      within(cell).getByRole("textbox"),
      "list files, then reply ok",
    );
    await user.click(within(cell).getByRole("button", { name: "Run" }));

    await waitFor(() => expect(channel.starts).toHaveLength(1));
    const runId = channel.starts[0]!.runId;
    expect(channel.starts[0]!.request.prompt).toBe("list files, then reply ok");
    await waitFor(() => expect(badgeOf(cell).dataset.status).toBe("running"));
    expect(within(cell).getByRole("button", { name: "Cancel" })).toBeEnabled();

    // stream the tools fixture in two phases: partial first so the streaming
    // view is observable (pumping everything at once would complete the run
    // in the same frame and unmount the streaming section)
    channel.pumpChunked(
      runId,
      utf8(fixtureLines("successTools").slice(0, 6).join("\n") + "\n"),
      40,
    );
    // The live run streams INSIDE its own run tab (UIUX.md §2.4), not in the
    // prompt card — the tab panel is document-level, not inside the card.
    const outputBlock = await waitFor(() => {
      const block = document.getElementById("cell-output-cell-1");
      expect(block).not.toBeNull();
      return block!;
    });
    const streaming = await within(outputBlock).findByRole("region", {
      name: "streaming run output",
    });
    await waitFor(() =>
      expect(
        within(streaming).getByRole("heading", {
          level: 1,
          name: "dsh-headless",
        }),
      ).toBeInTheDocument(),
    );
    await waitFor(() => expect(streaming.textContent).toContain("bash"));

    channel.pumpChunked(
      runId,
      utf8(fixtureLines("successTools").slice(6).join("\n") + "\n"),
      40,
    );
    channel.exit(runId, 0);
    await waitFor(() => expect(badgeOf(cell).dataset.status).toBe("done"));
    // live draft gone; the tab now shows the persisted finalized body
    await waitFor(() =>
      expect(
        within(outputBlock).queryByRole("region", {
          name: "streaming run output",
        }),
      ).toBeNull(),
    );
    const outputs = outputBlock.querySelectorAll(
      'section[data-mode="finalized"]',
    );
    expect(outputs).toHaveLength(1);
    expect(
      within(outputs[0] as HTMLElement).getByRole("heading", {
        level: 1,
        name: "dsh-headless",
      }),
    ).toBeInTheDocument();
    expect(outputs[0]!.textContent).toContain("run: completed");
    expect(
      document.querySelector("#h-tool-toolu_e908160e1c4e46c2b09f77f2"),
    ).not.toBeNull();
  });

  it("cancel marks the cell cancelled and keeps the streamed partial output", async () => {
    const user = userEvent.setup();
    const { channel } = renderNotebook();
    const cell = await addAgentCell(user);
    await user.click(within(cell).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(channel.starts).toHaveLength(1));
    const runId = channel.starts[0]!.runId;
    channel.pumpChunked(
      runId,
      utf8(fixtureLines("successTools").slice(0, 6).join("\n") + "\n"),
      40,
    );
    await screen.findByRole("region", { name: "streaming run output" });

    await user.click(within(cell).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(badgeOf(cell).dataset.status).toBe("cancelled"));
    expect(channel.wasKilled(runId)).toBe(true);
    // partial output finalized in the tab: cancelled footer + the streamed tool block
    const outputBlock = document.getElementById("cell-output-cell-1")!;
    await waitFor(() =>
      expect(
        outputBlock.querySelectorAll('section[data-mode="finalized"]'),
      ).toHaveLength(1),
    );
    const output = outputBlock.querySelector(
      'section[data-mode="finalized"]',
    ) as HTMLElement;
    expect(output.textContent).toContain("run: cancelled");
    expect(
      outputBlock.querySelector(
        '[data-tool-call="toolu_e908160e1c4e46c2b09f77f2"]',
      ),
    ).not.toBeNull();
    expect(
      outputBlock.querySelector(
        '[data-tool-call="toolu_069f7c5fd557438daeb40d55"]',
      ),
    ).toBeNull();
  });

  it("shows the engine session reference after run-start write-back", async () => {
    const user = userEvent.setup();
    const { channel } = renderNotebook();
    const cell = await addAgentCell(user);
    await user.click(within(cell).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(channel.starts).toHaveLength(1));
    channel.pump(
      channel.starts[0]!.runId,
      utf8(fixtureLines("successTools")[0]! + "\n"),
    );
    await waitFor(() => {
      const ref = cell.querySelector<HTMLElement>("[data-session-id]");
      expect(ref?.dataset.sessionId).toBe(
        "session-befa5847-6805-4458-97fd-1ca7bc337250",
      );
    });
  });

  it("renders reconnecting and interrupted badges (7.x/8.3 seams)", async () => {
    const { model } = renderNotebook({
      prebuild: (m) => {
        m.insertAgentCell({ prompt: "p" });
      },
    });
    const cellId = model.getSnapshot().cellIds[0]!;
    const cell = document.querySelector<HTMLElement>(
      'section[data-cell-kind="agent"]',
    )!;
    act(() => model.setCellStatus(cellId, "reconnecting"));
    await waitFor(() =>
      expect(badgeOf(cell).dataset.status).toBe("reconnecting"),
    );
    expect(badgeOf(cell)).toHaveTextContent("reconnecting");
    act(() => model.setCellStatus(cellId, "interrupted"));
    await waitFor(() =>
      expect(badgeOf(cell).dataset.status).toBe("interrupted"),
    );
    expect(badgeOf(cell)).toHaveTextContent("interrupted");
  });

  it("a failing spawn keeps the cell idle without console noise", async () => {
    const user = userEvent.setup();
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const refusing: RunChannelPort = {
      startRun: async () => {
        throw new Error("registry empty");
      },
    };
    try {
      renderNotebook({ channel: refusing });
      const cell = await addAgentCell(user);
      await user.click(within(cell).getByRole("button", { name: "Run" }));
      await waitFor(() => expect(badgeOf(cell).dataset.status).toBe("idle"));
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("Settings — key reference only, never a secret (task 5.2)", () => {
  it("persists engine/model/keyRef/contextBlock into the run request and prompt", async () => {
    const user = userEvent.setup();
    const { channel } = renderNotebook();
    // The redesign moved notebook configuration into the settings dialog
    // (AppHeader gear → SettingsDialog); open it to reach the fields.
    await user.click(screen.getByRole("button", { name: "Open settings" }));
    // The engine default is a SELECT over the server registry (UIUX.md §5.9).
    const engineSelect = await screen.findByLabelText("engine");
    expect(engineSelect.tagName).toBe("SELECT");
    await user.selectOptions(engineSelect, "dsh-headless");
    await user.type(screen.getByLabelText("model"), "qwen3.8-max");
    await user.type(screen.getByLabelText("key reference"), "deepseek");
    // The context block lives in the SAME dialog, on the CONTEXT tab (no
    // config chrome on the document surface, UIUX.md §2.1/§5.9).
    await user.click(screen.getByRole("tab", { name: "CONTEXT" }));
    await user.type(
      screen.getByLabelText("context block"),
      "CONTEXT: terse answers.",
    );

    // THE secret discipline: no password input, no secret/api-key labelled field
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText(/secret/i)).toBeNull();
    expect(screen.queryByLabelText(/api key/i)).toBeNull();
    // every config TEXT input is a plain reference field
    for (const input of Array.from(
      document.querySelectorAll<HTMLInputElement>("input"),
    )) {
      expect(input.type).toBe("text");
    }

    // Save commits the draft once; the modal must close before driving the
    // document behind it (a modal hides the background from the a11y tree).
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const cell = await addAgentCell(user);
    await user.type(within(cell).getByRole("textbox"), "hello");
    await user.click(within(cell).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(channel.starts).toHaveLength(1));
    const request = channel.starts[0]!.request;
    expect(request.keyRef).toBe("deepseek"); // the REFERENCE only
    expect(request.model).toBe("qwen3.8-max");
    expect(request.engine).toBe("dsh-headless");
    expect(request.cwd).toBe("/ws/root");
    // context block leads the composed prompt
    expect(request.prompt.startsWith("CONTEXT: terse answers.")).toBe(true);
    expect(request.prompt.endsWith("hello")).toBe(true);
    // nothing secret-ish anywhere in the serialized request
    expect(JSON.stringify(request)).not.toMatch(
      /password|apiKey|api_key|Bearer/i,
    );
  });
});
