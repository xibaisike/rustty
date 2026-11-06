import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";

import { MockRunChannel } from "../src/controllers/MockRunChannel";
import { NotebookController } from "../src/controllers/NotebookController";
import {
  NotebookContextProvider,
  useNotebook,
  useNotebookUI,
} from "../src/controllers/NotebookProvider";
import { NotebookModel } from "../src/models/NotebookModel";
import { AgentCell } from "../src/views/AgentCell";
// Vite raw import: the frozen fixture ships inside the story bundle.
import toolsFixture from "../tests/fixtures/dsh-success-tools.ndjson?raw";

/**
 * Run-tab stories (UIUX.md §2.4/§5.7): ONE output block per chat cell, one
 * tab per run, chronological and equal weight. The four scenes cover the
 * states a reviewer must be able to tell apart at a glance:
 *
 *  a. one idle cell with three recorded runs (done / failed / done, different
 *     engines and models) — the strip reads as a comparison row;
 *  b. a streaming run with an OLDER tab explicitly selected — the live run
 *     never steals the selection and instead shows its pulsing dot;
 *  c. the collapsed block — one row in the document instead of one card per
 *     run;
 *  d. an unavailable run — dashed, meta intact, an inline explanation instead
 *     of a replay.
 */

const NOW = Date.now();

function hoursAgo(hours: number): string {
  return new Date(NOW - hours * 60 * 60 * 1000).toISOString();
}

interface HistoryScene {
  model: NotebookModel;
  controller: NotebookController;
  channel: MockRunChannel;
  cellId: string;
}

interface HistoryRun {
  runId: string;
  seq: number;
  outcome: "done" | "failed" | "interrupted";
  endedAt: string;
  engine: string;
  model?: string;
  body: string;
}

/** One agent cell whose document index already records N terminal runs. */
function buildHistoryScene(runs: HistoryRun[]): HistoryScene {
  const model = new NotebookModel({
    initialConfig: { engine: "dsh-headless", cwd: "/tmp/ttyx-tabs-story" },
  });
  const cellId = "chat-tabs";
  const cells: Parameters<NotebookModel["hydrate"]>[0]["cells"] = [
    {
      kind: "agent",
      id: cellId,
      prompt: "Compare three candidate designs and keep every attempt.",
      runIds: runs.map((run) => run.runId),
    },
  ];
  for (const run of runs) {
    cells.push({
      kind: "markdown",
      id: `out-${run.runId}`,
      text: run.body,
      finalizedFromRunId: run.runId,
    });
  }
  model.hydrate({
    cells,
    runs: runs.map((run) => ({
      runId: run.runId,
      cellId,
      phase: run.outcome === "done" ? "completed" : run.outcome,
      seq: run.seq,
      startedAt: run.endedAt,
      endedAt: run.endedAt,
      engine: run.engine,
      ...(run.model !== undefined ? { model: run.model } : {}),
      finalizedCellId: `out-${run.runId}`,
    })),
  });
  const channel = new MockRunChannel({ idPrefix: "story-tab" });
  const controller = new NotebookController({ model, channel });
  return { model, controller, channel, cellId };
}

function SceneFrame({ children }: { children: React.ReactNode }) {
  // The `xk-notebook` class carries the --xk-* token aliases; without it the
  // isolated cell/block story renders against browser defaults (invalid var()
  // substitutions) and no longer represents the product's stylesheet.
  return (
    <div className="xk-notebook" style={{ width: "100%", maxWidth: 980, padding: 16 }}>
      {children}
    </div>
  );
}

function historyRuns(): HistoryRun[] {
  return [
    {
      runId: "run-a",
      seq: 1,
      outcome: "done",
      endedAt: hoursAgo(48),
      engine: "dsh-headless",
      model: "sonnet",
      body: [
        "# dsh-headless · sonnet",
        "",
        "Direction A: a dense single-column document with a sticky run strip.",
        "",
        "> [tool: glob] call=a1 status=completed",
        '> input: {"pattern":"packages/*/package.json"}',
        "> result: 4 manifests",
        "",
        "*run: completed · engine: dsh-headless · model: sonnet*",
      ].join("\n"),
    },
    {
      runId: "run-b",
      seq: 2,
      outcome: "failed",
      endedAt: hoursAgo(24),
      engine: "codex-json",
      body: [
        "# codex-json",
        "",
        "Direction B failed before it produced a plan: the workspace registry was empty.",
        "",
        "*run: failed · engine: codex-json*",
      ].join("\n"),
    },
    {
      runId: "run-c",
      seq: 3,
      outcome: "done",
      endedAt: hoursAgo(0.08),
      engine: "dsh-headless",
      model: "haiku",
      body: [
        "# dsh-headless · haiku",
        "",
        "Direction C: tabs inside one output block, every run equal weight.",
        "",
        "*run: completed · engine: dsh-headless · model: haiku*",
      ].join("\n"),
    },
  ];
}

/** Scene (a): three recorded runs, newest tab selected, collapse off. */
function ThreeRunsScene() {
  const scene = React.useMemo(() => buildHistoryScene(historyRuns()), []);
  return (
    <NotebookContextProvider controller={scene.controller}>
      <AgentCell cellId={scene.cellId} />
    </NotebookContextProvider>
  );
}

/**
 * Scene (b): a live run appended as a new tab, then the user explicitly
 * selects the older tab while the run is still streaming.
 */
function StreamingWithOlderSelectionScene() {
  const scene = React.useMemo(() => {
    const built = buildHistoryScene(historyRuns().slice(0, 1));
    return built;
  }, []);
  return (
    <NotebookContextProvider controller={scene.controller}>
      <AgentCell cellId={scene.cellId} />
      <StreamingDriver
        controller={scene.controller}
        channel={scene.channel}
        cellId={scene.cellId}
      />
    </NotebookContextProvider>
  );
}

function StreamingDriver({
  controller,
  channel,
  cellId,
}: {
  controller: NotebookController;
  channel: MockRunChannel;
  cellId: string;
}) {
  const { latestRunByCell } = useNotebook();
  const { selectRun } = useNotebookUI();
  const latestRunId = latestRunByCell[cellId];
  const started = React.useRef(false);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void controller.runCell(cellId).then((runId) => {
      const lines = toolsFixture.split("\n").filter((line) => line.length > 0);
      const prefix = `${lines.slice(0, 7).join("\n")}\n`;
      channel.pump(runId, new TextEncoder().encode(prefix));
    });
  }, [controller, channel, cellId]);

  // After the tab appears, simulate selecting the older run mid-stream: the
  // live tab keeps streaming but the selection must stay put (§2.4).
  React.useEffect(() => {
    if (latestRunId === undefined) return;
    const timer = window.setTimeout(() => selectRun(cellId, "run-a"), 0);
    return () => window.clearTimeout(timer);
  }, [latestRunId, cellId, selectRun]);

  return null;
}

/** Scene (c): the same three runs with the block collapsed to its strip. */
function CollapsedScene() {
  const scene = React.useMemo(() => buildHistoryScene(historyRuns()), []);
  return (
    <NotebookContextProvider controller={scene.controller}>
      <AgentCell cellId={scene.cellId} />
      <CollapseOnMount cellId={scene.cellId} />
    </NotebookContextProvider>
  );
}

function CollapseOnMount({ cellId }: { cellId: string }) {
  const { setCollapsed } = useNotebookUI();
  React.useEffect(() => setCollapsed(cellId, true), [cellId, setCollapsed]);
  return null;
}

/** Scene (d): a run whose sidecar is missing from disk (dashed, explained). */
function UnavailableScene() {
  const scene = React.useMemo(() => {
    const model = new NotebookModel({
      initialConfig: { engine: "dsh-headless", cwd: "/tmp/ttyx-tabs-story" },
    });
    const cellId = "chat-tabs";
    model.hydrate({
      cells: [
        {
          kind: "agent",
          id: cellId,
          prompt: "Try one more model, then keep the record.",
          runIds: ["run-kept", "run-orphan"],
        },
        {
          kind: "markdown",
          id: "out-run-kept",
          text: "# dsh-headless · sonnet\n\nThis run still has its saved body.\n\n*run: completed*",
          finalizedFromRunId: "run-kept",
        },
      ],
      runs: [
        {
          runId: "run-kept",
          cellId,
          phase: "completed",
          seq: 1,
          startedAt: hoursAgo(26),
          endedAt: hoursAgo(26),
          engine: "dsh-headless",
          model: "sonnet",
          finalizedCellId: "out-run-kept",
        },
        {
          runId: "run-orphan",
          cellId,
          phase: "interrupted",
          seq: 2,
          startedAt: hoursAgo(0.5),
          endedAt: hoursAgo(0.5),
          engine: "codex-json",
        },
      ],
    });
    // The sidecar vanished from disk: the tab keeps its meta and explains.
    model.setRunUnavailable(
      "runs/run-orphan.ndjson",
      "ENOENT: runs/run-orphan.ndjson",
    );
    return {
      model,
      controller: new NotebookController({
        model,
        channel: new MockRunChannel(),
      }),
      cellId,
    };
  }, []);
  return (
    <NotebookContextProvider controller={scene.controller}>
      <AgentCell cellId={scene.cellId} />
    </NotebookContextProvider>
  );
}

const meta: Meta = {
  title: "xterm-kit/Run tabs",
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: `One output block per chat cell; runs are equal-weight tabs (UIUX.md §2.4, §5.7).`,
      },
    },
  },
  decorators: [
    (Story) => (
      <SceneFrame>
        <Story />
      </SceneFrame>
    ),
  ],
};

export default meta;

export const ThreeRuns: StoryObj = {
  render: () => <ThreeRunsScene />,
};

export const OlderTabSelectedWhileStreaming: StoryObj = {
  render: () => <StreamingWithOlderSelectionScene />,
};

export const CollapsedBlock: StoryObj = {
  render: () => <CollapsedScene />,
};

export const UnavailableRun: StoryObj = {
  render: () => <UnavailableScene />,
};
