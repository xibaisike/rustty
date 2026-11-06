/**
 * Run output derivation (change add-agent-notebook-mvp, tasks 4.1/4.2).
 *
 * Pure functions shared by NotebookModel and the views:
 *  - RunOutputBlock: the ordered content blocks a run's events fold into
 *    (the per-run streaming buffer's materialized form),
 *  - HeaderNode tree: agent `#` sections with tool blocks and OPTIONAL
 *    subagent `##` nesting as first-class children (fixtures have no
 *    subagent events; the degraded tool-under-agent shape is the common
 *    case — task 9.1 refines),
 *  - markdown serialization: the D7 finalized-document format — `# <agent>`
 *    header, message text as body, thinking and tool calls as quote blocks
 *    (ToolCallBlock renders `[tool: ...]` quotes collapsible), raw fallbacks
 *    preserved verbatim, status footer on finalization.
 *
 * Anchor scheme (outline navigation, task 5.3): run container element carries
 * id `run-<runId>` (agent outline entries target it); ToolCallBlock carries
 * id `h-tool-<callId>` (tool entries); `## sub:` headings get the renderer's
 * slug, which equals `sub-<slug(name)>` by construction.
 */
import type {
  EngineErrorDetail,
  MessageChunkKind,
  PermissionDecision,
  RawFallbackReason,
  RunMetadata,
  SubagentEndStatus,
  ToolCallStatus,
} from "../contract/index";
import type { CellEvent } from "../contract/index";

export type RunPhase = "streaming" | "completed" | "failed" | "cancelled" | "interrupted";

export interface MessageBlock {
  kind: "message";
  chunkKind: MessageChunkKind;
  text: string;
}

export interface ToolBlock {
  kind: "tool";
  callId: string;
  tool: string;
  input?: unknown;
  /** undefined until the tool-call-update arrives. */
  status?: ToolCallStatus;
  result?: string;
}

export interface RawBlock {
  kind: "raw";
  reason: RawFallbackReason;
  raw: string;
}

export interface SubagentStartBlock {
  kind: "subagent-start";
  subagentId: string;
  name?: string;
}

export interface SubagentEndBlock {
  kind: "subagent-end";
  subagentId: string;
  status?: SubagentEndStatus;
}

/**
 * A blocking agent question (contract `question`). `answer` undefined =
 * PENDING: the run waits and the cell renders the interactive question card;
 * once answered the card collapses into the record with its answer shown.
 */
export interface QuestionBlock {
  kind: "question";
  questionId: string;
  text: string;
  options?: string[];
  answer?: string;
}

/**
 * A tool-permission request (contract `permission-request`). `decision`
 * undefined = PENDING (blocking card); resolved decisions render as record.
 */
export interface PermissionBlock {
  kind: "permission";
  requestId: string;
  tool: string;
  input?: unknown;
  reason?: string;
  decision?: PermissionDecision;
}

/**
 * A synthetic record line about the run itself — currently used to surface a
 * SKIPPED @-reference at the top of a run (UIUX.md §5.10: "the fact is
 * surfaced in the run's first record line"). It is not an engine event, so it
 * never arrives through applyEventToBlocks; NotebookModel.beginRun seeds it.
 */
export interface NoteBlock {
  kind: "note";
  text: string;
}

export type RunOutputBlock =
  | MessageBlock
  | ToolBlock
  | RawBlock
  | SubagentStartBlock
  | SubagentEndBlock
  | QuestionBlock
  | PermissionBlock
  | NoteBlock;

/** Accumulated token totals from step_end usage objects. */
export interface TokenTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * Fold one contract event into the block list. Events that carry no output
 * content (run-start/status/final/run-end) return the SAME array reference —
 * callers use reference identity to skip re-derivation.
 *
 * Consecutive message chunks of the same kind MERGE into one block: DSH v0
 * emits whole-per-step messages, but ACP-style delta engines (design D2
 * upgrade path) will stream per token, and the block list must not grow per
 * delta.
 */
export function applyEventToBlocks(blocks: RunOutputBlock[], event: CellEvent): RunOutputBlock[] {
  switch (event.type) {
    case "message-chunk": {
      const last = blocks[blocks.length - 1];
      if (last && last.kind === "message" && last.chunkKind === event.kind) {
        const merged: MessageBlock = { kind: "message", chunkKind: event.kind, text: last.text + event.text };
        return [...blocks.slice(0, -1), merged];
      }
      return [...blocks, { kind: "message", chunkKind: event.kind, text: event.text }];
    }
    case "tool-call": {
      const block: ToolBlock = { kind: "tool", callId: event.callId, tool: event.tool };
      if (event.input !== undefined) block.input = event.input;
      return [...blocks, block];
    }
    case "tool-call-update": {
      const index = blocks.findIndex((b) => b.kind === "tool" && b.callId === event.callId);
      if (index < 0) return blocks; // update without a call: nothing to attach to (documented no-op)
      const target = blocks[index] as ToolBlock;
      const updated: ToolBlock = { ...target, status: event.status };
      if (event.result !== undefined) updated.result = event.result;
      return [...blocks.slice(0, index), updated, ...blocks.slice(index + 1)];
    }
    case "subagent-start": {
      const block: SubagentStartBlock = { kind: "subagent-start", subagentId: event.subagentId };
      if (event.name !== undefined) block.name = event.name;
      return [...blocks, block];
    }
    case "subagent-end": {
      const block: SubagentEndBlock = { kind: "subagent-end", subagentId: event.subagentId };
      if (event.status !== undefined) block.status = event.status;
      return [...blocks, block];
    }
    case "question": {
      const block: QuestionBlock = { kind: "question", questionId: event.questionId, text: event.text };
      if (event.options !== undefined) block.options = [...event.options];
      return [...blocks, block];
    }
    case "permission-request": {
      const block: PermissionBlock = { kind: "permission", requestId: event.requestId, tool: event.tool };
      if (event.input !== undefined) block.input = event.input;
      if (event.reason !== undefined) block.reason = event.reason;
      return [...blocks, block];
    }
    case "raw-fallback":
      return [...blocks, { kind: "raw", reason: event.reason, raw: event.raw }];
    case "run-start":
    case "status":
    case "final":
    case "run-end":
      return blocks; // no output-block content; the model handles these separately
  }
}

export interface ToolSectionNode {
  kind: "tool";
  /** DOM anchor: ToolCallBlock renders this id (parsed from the quote marker). */
  id: string;
  title: string;
  tool: string;
  callId: string;
  status?: ToolCallStatus;
}

export interface SubagentSectionNode {
  kind: "subagent";
  id: string;
  title: string;
  level: 2;
  children: ToolSectionNode[];
}

export interface AgentSectionNode {
  kind: "agent";
  /** DOM anchor: the run output container renders this id. */
  id: string;
  title: string;
  level: 1;
  children: (SubagentSectionNode | ToolSectionNode)[];
}

export type HeaderNode = AgentSectionNode | SubagentSectionNode | ToolSectionNode;

/** GitHub-ish slug; stable across serializer and renderer heading ids. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00a1-\uffff]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Agent section title: the engine name once run-start arrived. */
export function runAgentTitle(metadata: RunMetadata | undefined): string {
  return metadata?.engine ?? "agent";
}

/**
 * Derive the header tree from the block list. Tool blocks are first-class
 * sections under whatever agent/subagent section is open; subagent markers
 * open/close nested `##` sections (contract v0 fixtures never emit them —
 * the shape is here so task 9.1 maps real subagents without a redesign).
 */
export function deriveHeaderTree(runId: string, title: string, blocks: RunOutputBlock[]): HeaderNode[] {
  const agent: AgentSectionNode = { kind: "agent", id: `run-${runId}`, title, level: 1, children: [] };
  const openSubagents: SubagentSectionNode[] = [];
  let current: (SubagentSectionNode | ToolSectionNode)[] = agent.children;
  for (const block of blocks) {
    if (block.kind === "tool") {
      const node: ToolSectionNode = {
        kind: "tool",
        id: `h-tool-${block.callId}`,
        title: `tool: ${block.tool}`,
        tool: block.tool,
        callId: block.callId,
      };
      if (block.status !== undefined) node.status = block.status;
      current.push(node);
    } else if (block.kind === "subagent-start") {
      const name = block.name ?? block.subagentId;
      const sub: SubagentSectionNode = {
        kind: "subagent",
        id: `sub-${slugify(name)}`,
        title: name,
        level: 2,
        children: [],
      };
      current.push(sub);
      openSubagents.push(sub);
      current = sub.children;
    } else if (block.kind === "subagent-end") {
      const closing = openSubagents.pop();
      if (closing !== undefined) {
        // record end status on the section title? keep title clean; status
        // lives in the block list / serialized footer of the section if ever needed.
      }
      current = openSubagents.length > 0 ? openSubagents[openSubagents.length - 1]!.children : agent.children;
    }
  }
  return [agent];
}

export interface SerializeRunMarkdownOptions {
  title: string;
  blocks: RunOutputBlock[];
  phase: RunPhase;
  metadata?: RunMetadata;
  error?: EngineErrorDetail;
  usage?: TokenTotals;
  /** Append the status footer (finalized document) vs streaming draft. */
  final?: boolean;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}

function flatten(text: string): string {
  return text.replace(/\s*\n\s*/g, " ");
}

function statusFooter(options: SerializeRunMarkdownOptions): string {
  const parts: string[] = [`run: ${options.phase}`];
  if (options.phase === "failed" && options.error) {
    parts.push(`code: ${options.error.code}`, `message: ${flatten(options.error.message)}`);
  }
  if (options.metadata) {
    parts.push(`engine: ${options.metadata.engine} ${options.metadata.engineVersion}`);
    parts.push(`session: ${options.metadata.sessionId}`);
  }
  const usage = options.usage;
  if (usage && usage.inputTokens + usage.outputTokens > 0) {
    const tokenParts = [`${usage.inputTokens} in / ${usage.outputTokens} out`];
    if (usage.cacheReadTokens > 0) tokenParts.push(`cache +${usage.cacheReadTokens}`);
    parts.push(`tokens: ${tokenParts.join(", ")}`);
  }
  return `*${parts.join(" · ")}*`;
}

/**
 * Serialize a run's blocks to markdown (design D7). Deterministic: same
 * blocks + options → same text (round-trip tests, golden fixtures).
 */
export function serializeRunMarkdown(options: SerializeRunMarkdownOptions): string {
  const parts: string[] = [`# ${options.title}`, ""];
  for (const block of options.blocks) {
    switch (block.kind) {
      case "message":
        if (block.chunkKind === "thinking") {
          parts.push(`> **[thinking]**\n${quote(block.text)}`, "");
        } else {
          parts.push(block.text, "");
        }
        break;
      case "tool": {
        const headerBits = [`[tool: ${block.tool}]`, `call=${block.callId}`];
        if (block.status !== undefined) headerBits.push(`status=${block.status}`);
        const lines = [`> ${headerBits.join(" ")}`];
        if (block.input !== undefined) lines.push(`> input: ${JSON.stringify(block.input)}`);
        if (block.result !== undefined) {
          lines.push("> result:");
          lines.push(quote(block.result));
        }
        parts.push(lines.join("\n"), "");
        break;
      }
      case "raw":
        parts.push(`> [raw: ${block.reason}]\n${quote(block.raw)}`, "");
        break;
      case "subagent-start":
        parts.push(`## sub: ${block.name ?? block.subagentId}`, "");
        break;
      case "subagent-end":
        parts.push("");
        break;
      case "note":
        parts.push(`> [note: ${flatten(block.text)}]`, "");
        break;
      case "question": {
        const state =
          block.answer !== undefined ? `answer: ${flatten(block.answer)}` : "awaiting answer";
        parts.push(`> [question: ${flatten(block.text)}] id=${block.questionId}\n> ${state}`, "");
        break;
      }
      case "permission": {
        const state = block.decision !== undefined ? `decision: ${block.decision}` : "awaiting decision";
        const lines = [`> [permission: ${block.tool}] id=${block.requestId}`, `> ${state}`];
        if (block.input !== undefined) lines.push(`> input: ${JSON.stringify(block.input)}`);
        parts.push(lines.join("\n"), "");
        break;
      }
    }
  }
  let text = parts.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  if (options.final) {
    text += `\n\n---\n${statusFooter(options)}\n`;
  }
  return text;
}

/** The thinking-quote marker the markdown renderer matches for ThinkingBlock.
 *  The serializer emits `> **[thinking]**` so unquoted lines begin with `**[thinking]**`. */
export const THINKING_QUOTE_MARKER = /^\*\*\[thinking\]\*\*$/;

/** The tool-quote marker the markdown renderer matches for ToolCallBlock. */
export const TOOL_QUOTE_MARKER = /^\[tool: (.+?)\] call=(\S+)(?: status=(completed|error))?$/;

/** Parsed shape of a `[tool: ...]` quote marker line. */
export interface ToolQuoteMarker {
  tool: string;
  callId: string;
  status?: ToolCallStatus;
}

export function parseToolQuoteMarker(line: string): ToolQuoteMarker | null {
  const match = TOOL_QUOTE_MARKER.exec(line);
  if (!match) return null;
  const marker: ToolQuoteMarker = { tool: match[1]!, callId: match[2]! };
  if (match[3] !== undefined) marker.status = match[3] as ToolCallStatus;
  return marker;
}

/** The raw-quote marker (`[raw: reason]`) for preserved fallback lines. */
export const RAW_QUOTE_MARKER = /^\[raw: (malformed-json|unknown-type|schema-invalid)\]$/;

/**
 * Resolve a pending question block by id. Returns the SAME array reference
 * when the block is missing or already answered (callers skip re-derivation).
 */
export function resolveQuestionBlock(
  blocks: RunOutputBlock[],
  questionId: string,
  answer: string,
): RunOutputBlock[] {
  const index = blocks.findIndex((b) => b.kind === "question" && b.questionId === questionId && b.answer === undefined);
  if (index < 0) return blocks;
  const target = blocks[index] as QuestionBlock;
  return [...blocks.slice(0, index), { ...target, answer }, ...blocks.slice(index + 1)];
}

/** Resolve a pending permission block by id; same reference semantics as resolveQuestionBlock. */
export function resolvePermissionBlock(
  blocks: RunOutputBlock[],
  requestId: string,
  decision: PermissionDecision,
): RunOutputBlock[] {
  const index = blocks.findIndex(
    (b) => b.kind === "permission" && b.requestId === requestId && b.decision === undefined,
  );
  if (index < 0) return blocks;
  const target = blocks[index] as PermissionBlock;
  return [...blocks.slice(0, index), { ...target, decision }, ...blocks.slice(index + 1)];
}

/** True while any question/permission block is unresolved (the run is blocked on the user). */
export function hasPendingInteraction(blocks: readonly RunOutputBlock[]): boolean {
  return blocks.some(
    (b) => (b.kind === "question" && b.answer === undefined) || (b.kind === "permission" && b.decision === undefined),
  );
}

/** A block awaiting the user's answer/decision (renders as an interactive card, not as text). */
export function isPendingInteraction(block: RunOutputBlock): block is QuestionBlock | PermissionBlock {
  return (
    (block.kind === "question" && block.answer === undefined) ||
    (block.kind === "permission" && block.decision === undefined)
  );
}

/**
 * The streaming draft hides pending interactions: they render as interactive
 * cards BELOW the text (the view), while RESOLVED ones stay in the text as
 * record lines — the decision appears in the document where it happened.
 * Finalized records always serialize the full block list.
 */
export function draftBlocks(blocks: readonly RunOutputBlock[]): RunOutputBlock[] {
  if (!blocks.some(isPendingInteraction)) return blocks as RunOutputBlock[];
  return blocks.filter((b) => !isPendingInteraction(b));
}
