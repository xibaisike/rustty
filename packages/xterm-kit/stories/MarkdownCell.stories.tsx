import type { Meta, StoryObj } from "@storybook/react";
import * as React from "react";

import { DshHeadlessAdapter } from "../src/engines/dsh-headless";
import { NotebookModel } from "../src/models/NotebookModel";
import { MarkdownCell } from "../src/views/MarkdownCell";
// Vite raw import: the frozen fixture travels inside the story bundle
// (storybook runs in the browser — no node:fs there).
import toolsFixture from "../tests/fixtures/dsh-success-tools.ndjson?raw";

/**
 * MarkdownCell stories (task 5.1): the full mock fixture run rendered in its
 * finalized state — agent header, thinking quotes, and the two tool calls as
 * COLLAPSIBLE quote blocks (bash → error, glob → completed) with the status
 * footer. Built through the real pipeline: fixture bytes → dsh adapter →
 * model finalization → serializer → this component.
 */
function finalizedFixtureMarkdown(): string {
  const model = new NotebookModel();
  const cellId = model.insertAgentCell();
  model.beginRun(cellId, "story-run");
  const adapter = new DshHeadlessAdapter();
  model.applyEvents("story-run", [
    ...adapter.normalize(new TextEncoder().encode(toolsFixture)),
    ...adapter.end(),
  ]);
  model.flushNow();
  const snapshot = model.getSnapshot();
  const output = Object.values(snapshot.cells).find((cell) => cell.kind === "markdown");
  model.dispose();
  return output && output.kind === "markdown" ? output.text : "(fixture replay produced no output)";
}

const meta: Meta = {
  title: "xterm-kit/MarkdownCell",
  parameters: { layout: "padded" },
};

export default meta;

export const FinalizedFixtureRun: StoryObj = {
  render: function Render() {
    const markdown = React.useMemo(finalizedFixtureMarkdown, []);
    return (
      <div style={{ maxWidth: 760, width: "100%", fontFamily: "sans-serif" }}>
        <MarkdownCell cellId="story-output" markdown={markdown} mode="finalized" onEdit={() => undefined} />
      </div>
    );
  },
};

export const StreamingDraft: StoryObj = {
  render: function Render() {
    // A mid-run draft: header, thinking, a pending tool block, live text.
    const draft = [
      "# dsh-headless",
      "",
      "> **[thinking]**",
      "> The user asked to list files. Trying the bash tool first.",
      "",
      "> [tool: bash] call=toolu_story1",
      "> input: {\"command\":\"ls -la\"}",
      "",
      "> [tool: glob] call=toolu_story2 status=completed",
      "> input: {\"pattern\":\"*\"}",
      "> result:",
      "> alpha.txt",
      "> beta.txt",
      "",
      "Streaming answer in progress…",
    ].join("\n");
    return (
      <div style={{ maxWidth: 760, width: "100%", fontFamily: "sans-serif" }}>
        <MarkdownCell cellId="story-agent" markdown={draft} mode="streaming" runId="story-run" />
      </div>
    );
  },
};
