/**
 * NotebookDoc ↔ notebook.md codec (change add-agent-notebook-mvp, task 8.1).
 *
 * Spec (specs/agent-notebook, "Markdown-first persistence"): frontmatter for
 * configuration, cell order, and session references; prompts and finalized
 * outputs as the body; one raw-event sidecar per run under `runs/`. Design
 * D7: markdown-primary — the finalized output is REAL markdown in the file
 * (greppable, outline-navigable, git-trackable), never an opaque blob, and
 * hand edits survive re-runs.
 *
 * # Document format (v0)
 *
 * ```md
 * ---
 * ttyxNotebook: 0
 * engine: "dsh-headless"
 * model: "deepseek-chat"
 * keyRef: "deepseek"
 * contextBlock: "notebook context\nline two"
 * cwd: "/workspace"
 * cells:
 *   - id: "cell-1"
 *     kind: "agent"
 *     sessionId: "session-abc"
 *     refs: ["cell-0"]
 *     activeRunId: "run-1931ab3c4d2-0"
 *   - id: "cell-2"
 *     kind: "markdown"
 *     handEdited: true
 *     finalizedFromRunId: "run-1"
 * ---
 *
 * <!-- ttyx:cell {"id":"cell-1","kind":"agent"} -->
 * ~~~~ttyx-prompt
 * the cell prompt (any text: fences, # headers, markers)
 * ~~~~
 *
 * <!-- ttyx:cell {"id":"cell-2","kind":"markdown"} -->
 * # finalized output — raw markdown, rendered by any viewer
 * ```
 *
 * Rules that make the body unambiguously reparseable (both directions are
 * total for encoder-produced documents, and the encoder is injective):
 *
 * 1. Frontmatter values are single-line JSON scalars (JSON strings are
 *    valid YAML flow scalars), so any text — newlines, quotes, colons —
 *    round-trips through one physical line. This is a narrow, deterministic
 *    YAML subset, not a general parser; unknown keys are ignored on decode
 *    (forward compatibility), and every emitted scalar is JSON-quoted.
 * 2. An AGENT cell's prompt lives in a tilde fence tagged `ttyx-prompt`
 *    whose length is one longer than the longest `~` run anywhere in the
 *    prompt — CommonMark guarantees no content line can close it, so prompts
 *    survive containing fences, headers, markers, anything.
 * 3. A MARKDOWN cell's text is RAW markdown (renders in any viewer). The
 *    only lines needing protection are the codec's own structural markers:
 *    during encode, every content line starting with the reserved prefix
 *    `<!-- ttyx:` is preceded by the escape line `<!-- ttyx:esc -->`, and
 *    the decoder consumes escape+next-line verbatim. The transformation is
 *    exactly invertible (an escape line in the content is itself escaped),
 *    so decode(encode(doc)) === doc for ALL text.
 * 4. Cell blocks are separated by exactly one blank line; the decoder strips
 *    exactly one trailing blank line when a block ends at the next marker,
 *    so content-leading/trailing blank lines round-trip.
 * 5. Line endings: the codec's canonical form is LF. Content may contain
 *    `\r` characters and they round-trip verbatim inside lines.
 * 6. `activeRunId` (optional, AGENT cells only): the server run that was
 *    live when the document was saved — task 8.3's on-open recovery binding
 *    (reattach or mark interrupted). Both encode and decode REJECT the field
 *    on a markdown cell (`cell_mismatch`) instead of silently dropping it.
 * 7. `runs` (optional, AGENT cells only; change add-notebook-run-history):
 *    the cell's persisted run-file history — a single-line JSON flow array of
 *    entries `{path, endedAt?, outcome?}` where `path` is a document-relative
 *    POSIX path confined to the notebook's `runs/` directory. Decode also
 *    accepts a bare string entry as `{path}` (hand-authored docs). Encode and
 *    decode REJECT the field on non-agent cells (`cell_mismatch`) and reject
 *    unsafe entry paths (`bad_run_entry`): absolute paths, `..` components,
 *    backslashes, empty filenames, and escapes from `runs/`.
 *
 * Secrets: the doc shape carries `keyRef` — a server-held key NAME — and
 * nothing else key-related (design D4: keys never reach frontend/files/git).
 * `encodeNotebookDoc` structurally reads ONLY the declared fields, so stray
 * properties smuggled onto config/cell objects (apiKey, token, ...) can
 * never land in the markdown.
 */

/** Cell kinds mirror the model's (src/models/NotebookModel.ts). */
export type NotebookCellKind = "agent" | "markdown" | "xterm";

/** One cell's persisted state. `text` = prompt (agent), output (markdown), or display title (xterm — scrollback is never persisted). */
export interface NotebookCellDoc {
  id: string;
  kind: NotebookCellKind;
  /** Agent: the cell prompt. Markdown: finalized/hand-edited output text. */
  text: string;
  /** AGENT cells ONLY: generated or user-edited display title. */
  title?: string;
  /** Agent cells: engine session for `--session-id` resume (design D6). */
  sessionId?: string;
  /**
   * AGENT cells ONLY (UIUX.md §5.2): the per-cell engine override. Persisted
   * so the selector's choice survives a reload instead of silently falling
   * back to the notebook default. Absent = "follow the default".
   */
  engine?: string;
  /**
   * AGENT cells ONLY: the per-cell model override set from the chat cell's
   * settings popover. Absent = follow the notebook default.
   */
  model?: string;
  /**
   * AGENT cells ONLY: the per-cell workspace root override set from the chat
   * cell's settings popover. Absent = follow the notebook default.
   */
  cwd?: string;
  /** Agent cells: @-referenced cell ids composed into the prompt (task 9.2). */
  refs?: string[];
  /** Markdown cells: user-edited; re-runs must never overwrite (design D7). */
  handEdited?: boolean;
  /** Markdown cells: the run whose finalized output materialized this cell. */
  finalizedFromRunId?: string;
  /**
   * AGENT cells ONLY: the server run id this cell was streaming when the
   * document was saved — the live-run binding for task 8.3 "on document
   * open" recovery (reattach via channel.attachRun; a run the server no
   * longer knows marks the cell interrupted, keeping sessionId). A run id
   * is server-issued identity, not secret material. Presence on a markdown
   * cell is a mapper bug and is REJECTED (code `cell_mismatch`) by both
   * encode and decode rather than silently dropped.
   */
  activeRunId?: string;
  /**
   * AGENT cells ONLY (change add-notebook-run-history): the cell's persisted
   * run-file history — ordered entries naming the raw-event files this cell's
   * runs produced, appended at every terminal state. The document is the ONLY
   * persistent index of run files. Entries are objects; decode additionally
   * tolerates bare-string entries (normalized to `{path}`). Presence on a
   * non-agent cell is REJECTED (`cell_mismatch`) by both encode and decode;
   * unsafe paths are REJECTED (`bad_run_entry`) by both directions.
   */
  runs?: RunHistoryEntryDoc[];
}

/** Terminal outcome recorded for a history entry (design D1 summary). */
export type RunHistoryOutcome = "done" | "failed" | "cancelled" | "interrupted";

/**
 * One recorded run-file entry in a cell's history. `path` is a
 * document-relative POSIX path confined to the notebook's `runs/` directory
 * (validated on BOTH encode and decode); `endedAt` is an ISO timestamp of
 * the terminal transition; both summary fields are optional so hand-authored
 * entries stay writable (decode also accepts the entry as a bare string).
 */
export interface RunHistoryEntryDoc {
  path: string;
  endedAt?: string;
  outcome?: RunHistoryOutcome;
  /**
   * `run <n>` ordinal (UIUX.md §2.4): stable per cell, oldest = 1. Persisted
   * so deleting a middle run never renumbers the survivors across a reload.
   */
  seq?: number;
  /** Run start time (ISO 8601) — tab meta while streaming / for old runs. */
  startedAt?: string;
  /** Engine that produced this run (tab meta, rendered with no file fetch). */
  engine?: string;
  /** Model requested at run start (tab meta; config defaults may change later). */
  model?: string;
}

/** Notebook-level configuration — key material ONLY as `keyRef` (a name). */
export interface NotebookConfigDoc {
  engine: string;
  model?: string;
  /** Reference to a server-held key. NEVER a secret value. */
  keyRef?: string;
  /** Notebook context block composed into prompts (task 9.2). */
  contextBlock?: string;
  /** Workspace root runs are pinned to (design D6). */
  cwd?: string;
  /** Persisted appearance preference (`light` | `dark`; UIUX.md §5.9). */
  theme?: string;
}

/** The full persisted notebook document (task 8.1 `NotebookDoc`). */
export interface NotebookDoc {
  /** Document-format version; current codec writes/reads 0. */
  version: number;
  config: NotebookConfigDoc;
  /** Cells in document order. */
  cells: NotebookCellDoc[];
}

export const NOTEBOOK_DOC_VERSION = 0;

const FRONTMATTER_DELIMITER = "---";
/** Reserved structural-comment prefix; content lines using it are escaped. */
const RESERVED_PREFIX = "<!-- ttyx:";
const ESCAPE_MARKER = "<!-- ttyx:esc -->";
const CELL_MARKER_PATTERN = /^<!-- ttyx:cell (.+) -->$/;
const PROMPT_FENCE_INFO = "ttyx-prompt";
const MIN_FENCE_LEN = 3;

/** Codec failure with a stable machine-readable code. */
export class NotebookCodecError extends Error {
  readonly code:
    | "empty_document"
    | "missing_frontmatter"
    | "bad_frontmatter"
    | "unknown_version"
    | "duplicate_cell_id"
    | "cell_mismatch"
    | "bad_marker"
    | "bad_fence"
    | "stray_body_line"
    | "bad_run_id"
    | "bad_run_entry";

  constructor(code: NotebookCodecError["code"], message: string) {
    super(`notebook.md: ${message}`);
    this.name = "NotebookCodecError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Encode
// ---------------------------------------------------------------------------

/** Serialize a NotebookDoc to its notebook.md text (LF, trailing newline). */
export function encodeNotebookDoc(doc: NotebookDoc): string {
  if (doc.version !== NOTEBOOK_DOC_VERSION) {
    throw new NotebookCodecError(
      "unknown_version",
      `cannot encode document version ${doc.version} (codec writes ${NOTEBOOK_DOC_VERSION})`,
    );
  }
  const seen = new Set<string>();
  for (const cell of doc.cells) {
    if (cell.id.length === 0) {
      throw new NotebookCodecError(
        "duplicate_cell_id",
        "cell id must not be empty",
      );
    }
    if (seen.has(cell.id)) {
      throw new NotebookCodecError(
        "duplicate_cell_id",
        `duplicate cell id "${cell.id}"`,
      );
    }
    seen.add(cell.id);
    if (cell.kind !== "agent" && cell.activeRunId !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": activeRunId belongs to agent cells only`,
      );
    }
    if (cell.kind !== "agent" && cell.runs !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": runs belongs to agent cells only`,
      );
    }
    if (cell.kind !== "agent" && cell.engine !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": engine belongs to agent cells only`,
      );
    }
    if (cell.kind !== "agent" && cell.model !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": model belongs to agent cells only`,
      );
    }
    if (cell.kind !== "agent" && cell.cwd !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": cwd belongs to agent cells only`,
      );
    }
    if (cell.kind !== "agent" && cell.title !== undefined) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `cell "${cell.id}": title belongs to agent cells only`,
      );
    }
    if (cell.runs !== undefined) {
      for (const entry of cell.runs) validateRunEntryPath(entry.path, cell.id);
    }
  }

  const lines: string[] = [
    FRONTMATTER_DELIMITER,
    ...encodeFrontmatter(doc),
    FRONTMATTER_DELIMITER,
    "",
  ];
  doc.cells.forEach((cell, index) => {
    if (index > 0) lines.push(""); // exactly one blank line between blocks
    lines.push(encodeCellMarker(cell));
    if (cell.kind === "agent") {
      const fenceLen = promptFenceLength(cell.text);
      lines.push(`${"~".repeat(fenceLen)}${PROMPT_FENCE_INFO}`);
      lines.push(...splitLines(cell.text));
      lines.push("~".repeat(fenceLen));
    } else {
      for (const line of splitLines(cell.text)) {
        if (line.startsWith(RESERVED_PREFIX)) lines.push(ESCAPE_MARKER);
        lines.push(line);
      }
    }
  });
  return `${lines.join("\n")}\n`;
}

function encodeFrontmatter(doc: NotebookDoc): string[] {
  const lines: string[] = [`ttyxNotebook: ${doc.version}`];
  // Structurally ONLY these fields are read — anything else on the config
  // object (a smuggled apiKey, token, ...) is invisible to the encoder.
  lines.push(`engine: ${JSON.stringify(doc.config.engine)}`);
  pushOptional(lines, "model", doc.config.model);
  pushOptional(lines, "keyRef", doc.config.keyRef);
  pushOptional(lines, "contextBlock", doc.config.contextBlock);
  pushOptional(lines, "cwd", doc.config.cwd);
  pushOptional(lines, "theme", doc.config.theme);
  if (doc.cells.length > 0) {
    lines.push("cells:");
    for (const cell of doc.cells) {
      lines.push(`  - id: ${JSON.stringify(cell.id)}`);
      lines.push(`    kind: ${JSON.stringify(cell.kind)}`);
      pushOptional(lines, "sessionId", cell.sessionId, "    ");
      pushOptional(lines, "title", cell.title, "    ");
      pushOptional(lines, "engine", cell.engine, "    ");
      pushOptional(lines, "model", cell.model, "    ");
      pushOptional(lines, "cwd", cell.cwd, "    ");
      pushOptionalArray(lines, "refs", cell.refs);
      pushOptional(lines, "handEdited", cell.handEdited, "    ");
      pushOptional(
        lines,
        "finalizedFromRunId",
        cell.finalizedFromRunId,
        "    ",
      );
      pushOptional(lines, "activeRunId", cell.activeRunId, "    ");
      pushOptionalRuns(lines, cell.runs);
    }
  } else {
    lines.push("cells: []");
  }
  return lines;
}

function pushOptional(
  lines: string[],
  key: string,
  value: string | boolean | undefined,
  indent = "",
): void {
  if (value === undefined) return;
  lines.push(`${indent}${key}: ${JSON.stringify(value)}`);
}

function pushOptionalArray(
  lines: string[],
  key: string,
  value: string[] | undefined,
): void {
  if (value === undefined) return;
  lines.push(`    ${key}: ${JSON.stringify(value)}`);
}

/** Run history: one single-line JSON flow array (the codec scalar rule). */
function pushOptionalRuns(
  lines: string[],
  value: RunHistoryEntryDoc[] | undefined,
): void {
  if (value === undefined) return;
  lines.push(`    runs: ${JSON.stringify(value)}`);
}

function encodeCellMarker(cell: NotebookCellDoc): string {
  return `${RESERVED_PREFIX}cell ${JSON.stringify({ id: cell.id, kind: cell.kind })} -->`;
}

// ---------------------------------------------------------------------------
// Run history entries (change add-notebook-run-history, design D1)
// ---------------------------------------------------------------------------

/** The document-relative directory prefix every history entry lives under. */
export const RUNS_DIR_PREFIX = "runs/";

const RUN_HISTORY_OUTCOMES: readonly RunHistoryOutcome[] = [
  "done",
  "failed",
  "cancelled",
  "interrupted",
];

/**
 * Validate one history entry path (used by BOTH encode and decode): a
 * document-relative POSIX path of exactly `runs/<filename>` — one filename
 * component, never absolute, never containing `..` or backslashes. This
 * confinement is what lets the client later DELETE the file an entry names
 * without ever escaping the notebook's runs directory (design D1/D4). The
 * `.ndjson` suffix is intentionally NOT required: hand-authored entries
 * stay writable, and every encoder-produced sidecar carries it anyway.
 */
export function validateRunEntryPath(
  path: unknown,
  cellId: string,
): asserts path is string {
  const fail = (reason: string): never => {
    throw new NotebookCodecError(
      "bad_run_entry",
      `cell "${cellId}" run entry ${JSON.stringify(path)}: ${reason}`,
    );
  };
  if (typeof path !== "string" || path.length === 0) {
    throw new NotebookCodecError(
      "bad_run_entry",
      `cell "${cellId}" run entry ${JSON.stringify(path)}: path must be a non-empty string`,
    );
  }
  if (!path.startsWith(RUNS_DIR_PREFIX))
    fail(`path must live under "${RUNS_DIR_PREFIX}"`);
  const filename = path.slice(RUNS_DIR_PREFIX.length);
  if (filename.length === 0) fail("missing filename");
  if (filename.includes("/")) fail("nested paths are not supported");
  if (filename === "." || filename === ".." || filename.includes("..")) {
    fail("parent traversal is not allowed");
  }
  if (filename.includes("\\"))
    fail("backslashes are not allowed (POSIX paths only)");
}

/** Normalize a decoded frontmatter `runs` value into validated entries. */
function normalizeRunEntries(
  raw: unknown,
  cellId: string,
): RunHistoryEntryDoc[] {
  if (!Array.isArray(raw)) {
    throw new NotebookCodecError(
      "bad_run_entry",
      `cell "${cellId}": runs must be an array of entries`,
    );
  }
  return raw.map((item, index) => {
    if (typeof item === "string") {
      // Hand-authored bare form: just the path.
      validateRunEntryPath(item, cellId);
      return { path: item };
    }
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new NotebookCodecError(
        "bad_run_entry",
        `cell "${cellId}" run entry #${index}: expected a path string or an object`,
      );
    }
    const record = item as Record<string, unknown>;
    validateRunEntryPath(record.path, cellId);
    const entry: RunHistoryEntryDoc = { path: record.path };
    if (record.endedAt !== undefined) {
      if (typeof record.endedAt !== "string") {
        throw new NotebookCodecError(
          "bad_run_entry",
          `cell "${cellId}" run entry ${JSON.stringify(record.path)}: endedAt must be a string`,
        );
      }
      entry.endedAt = record.endedAt;
    }
    if (record.outcome !== undefined) {
      if (!RUN_HISTORY_OUTCOMES.includes(record.outcome as RunHistoryOutcome)) {
        throw new NotebookCodecError(
          "bad_run_entry",
          `cell "${cellId}" run entry ${JSON.stringify(record.path)}: unknown outcome ${JSON.stringify(record.outcome)}`,
        );
      }
      entry.outcome = record.outcome as RunHistoryOutcome;
    }
    if (record.seq !== undefined) {
      if (
        typeof record.seq !== "number" ||
        !Number.isFinite(record.seq) ||
        record.seq < 1
      ) {
        throw new NotebookCodecError(
          "bad_run_entry",
          `cell "${cellId}" run entry ${JSON.stringify(record.path)}: seq must be a positive number`,
        );
      }
      entry.seq = record.seq;
    }
    for (const key of ["startedAt", "engine", "model"] as const) {
      const value = record[key];
      if (value === undefined) continue;
      if (typeof value !== "string") {
        throw new NotebookCodecError(
          "bad_run_entry",
          `cell "${cellId}" run entry ${JSON.stringify(record.path)}: ${key} must be a string`,
        );
      }
      entry[key] = value;
    }
    return entry;
  });
}

/** Fence length that no content line can close (longest ~ run + 1). */
function promptFenceLength(text: string): number {
  let longest = 0;
  let run = 0;
  for (const char of text) {
    if (char === "~") {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }
  return Math.max(MIN_FENCE_LEN, longest + 1);
}

/** Split text into lines WITHOUT losing trailing-newline information:
 * "" → [], "a" → ["a"], "a\n" → ["a", ""], "\n" → ["", ""]. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.split("\n");
}

// ---------------------------------------------------------------------------
// Decode
// ---------------------------------------------------------------------------

interface FrontmatterCell {
  id: string;
  kind: NotebookCellKind;
  sessionId?: string;
  title?: string;
  engine?: string;
  model?: string;
  cwd?: string;
  refs?: string[];
  handEdited?: boolean;
  finalizedFromRunId?: string;
  activeRunId?: string;
  runs?: RunHistoryEntryDoc[];
}

interface Frontmatter {
  version: number;
  config: NotebookConfigDoc;
  cells: FrontmatterCell[];
}

/** Parse notebook.md text back into a NotebookDoc (exact inverse of encode). */
export function decodeNotebookDoc(text: string): NotebookDoc {
  const lines = splitDocumentLines(text);
  const { frontmatter, bodyStart } = decodeFrontmatter(lines);
  const bodies = decodeBody(lines, bodyStart);

  if (bodies.length !== frontmatter.cells.length) {
    throw new NotebookCodecError(
      "cell_mismatch",
      `frontmatter lists ${frontmatter.cells.length} cell(s) but the body has ${bodies.length} block(s)`,
    );
  }
  const cells: NotebookCellDoc[] = bodies.map((body, index) => {
    const meta = frontmatter.cells[index]!;
    if (body.id !== meta.id || body.kind !== meta.kind) {
      throw new NotebookCodecError(
        "cell_mismatch",
        `body block ${index} (${body.kind} "${body.id}") disagrees with frontmatter (${meta.kind} "${meta.id}")`,
      );
    }
    const cell: NotebookCellDoc = {
      id: meta.id,
      kind: meta.kind,
      text: body.text,
    };
    if (meta.sessionId !== undefined) cell.sessionId = meta.sessionId;
    if (meta.title !== undefined) cell.title = meta.title;
    if (meta.engine !== undefined) cell.engine = meta.engine;
    if (meta.model !== undefined) cell.model = meta.model;
    if (meta.cwd !== undefined) cell.cwd = meta.cwd;
    if (meta.refs !== undefined) cell.refs = meta.refs;
    if (meta.handEdited !== undefined) cell.handEdited = meta.handEdited;
    if (meta.finalizedFromRunId !== undefined)
      cell.finalizedFromRunId = meta.finalizedFromRunId;
    if (meta.activeRunId !== undefined) cell.activeRunId = meta.activeRunId;
    if (meta.runs !== undefined) cell.runs = meta.runs;
    return cell;
  });

  return { version: frontmatter.version, config: frontmatter.config, cells };
}

function splitDocumentLines(text: string): string[] {
  if (text === "")
    throw new NotebookCodecError("empty_document", "document is empty");
  const lines = text.split("\n");
  // Canonical documents end with exactly one trailing newline.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function decodeFrontmatter(lines: string[]): {
  frontmatter: Frontmatter;
  bodyStart: number;
} {
  if (lines[0] !== FRONTMATTER_DELIMITER) {
    throw new NotebookCodecError(
      "missing_frontmatter",
      "document must start with a --- frontmatter block",
    );
  }
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === FRONTMATTER_DELIMITER) {
      close = i;
      break;
    }
  }
  if (close < 0) {
    throw new NotebookCodecError(
      "missing_frontmatter",
      "frontmatter --- delimiter never closes",
    );
  }

  let version: number | undefined;
  let engine: string | undefined;
  let model: string | undefined;
  let keyRef: string | undefined;
  let contextBlock: string | undefined;
  let cwd: string | undefined;
  let theme: string | undefined;
  const cells: FrontmatterCell[] = [];
  let current: Record<string, unknown> | null = null;

  const scalarPattern = /^([A-Za-z][A-Za-z0-9]*):(?: (.*)?|)$/;
  const itemPattern = /^\s+-\s+([A-Za-z][A-Za-z0-9]*):(?: (.*)?|)$/;
  const contPattern = /^\s+([A-Za-z][A-Za-z0-9]*):(?: (.*)?|)$/;
  let inCells = false;

  for (let i = 1; i < close; i += 1) {
    const line = lines[i]!;
    if (line.trim() === "") continue;
    const item = itemPattern.exec(line);
    if (inCells && item) {
      current = {};
      current[item[1]!] = parseScalar(item[2] ?? "");
      cells.push(current as unknown as FrontmatterCell);
      continue;
    }
    const cont = contPattern.exec(line);
    if (inCells && cont && current) {
      (current as Record<string, unknown>)[cont[1]!] = parseScalar(
        cont[2] ?? "",
      );
      continue;
    }
    const scalar = scalarPattern.exec(line);
    if (!scalar) {
      throw new NotebookCodecError(
        "bad_frontmatter",
        `cannot parse frontmatter line ${i + 1}: ${line}`,
      );
    }
    const key = scalar[1]!;
    const raw = scalar[2] ?? "";
    if (key === "cells") {
      // `cells: []` = inline empty list; a bare `cells:` opens the block.
      inCells = raw.trim() !== "[]";
      continue;
    }
    inCells = false;
    const value = parseScalar(raw);
    switch (key) {
      case "ttyxNotebook":
        version = typeof value === "number" ? value : undefined;
        break;
      case "engine":
        engine = asString(value);
        break;
      case "model":
        model = asString(value);
        break;
      case "keyRef":
        keyRef = asString(value);
        break;
      case "contextBlock":
        contextBlock = asString(value);
        break;
      case "cwd":
        cwd = asString(value);
        break;
      case "theme":
        theme = asString(value);
        break;
      default:
        break; // unknown keys ignored (forward compatibility)
    }
  }

  if (version === undefined) {
    throw new NotebookCodecError(
      "bad_frontmatter",
      "missing ttyxNotebook version",
    );
  }
  if (version !== NOTEBOOK_DOC_VERSION) {
    throw new NotebookCodecError(
      "unknown_version",
      `document version ${version}, codec reads ${NOTEBOOK_DOC_VERSION}`,
    );
  }
  if (engine === undefined) {
    throw new NotebookCodecError("bad_frontmatter", "missing engine");
  }
  const seen = new Set<string>();
  const normalizedCells: FrontmatterCell[] = cells.map((raw) => {
    const record = raw as unknown as Record<string, unknown>;
    const id = asString(record.id);
    const kind = asString(record.kind);
    if (id === undefined || id.length === 0) {
      throw new NotebookCodecError(
        "bad_frontmatter",
        "cell entry without an id",
      );
    }
    if (seen.has(id)) {
      throw new NotebookCodecError(
        "duplicate_cell_id",
        `duplicate cell id "${id}"`,
      );
    }
    seen.add(id);
    if (kind !== "agent" && kind !== "markdown" && kind !== "xterm") {
      throw new NotebookCodecError(
        "bad_frontmatter",
        `cell "${id}" has unknown kind "${String(kind)}"`,
      );
    }
    const cell: FrontmatterCell = { id, kind };
    if (typeof record.sessionId === "string") cell.sessionId = record.sessionId;
    if (typeof record.engine === "string") {
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": engine belongs to agent cells only`,
        );
      }
      cell.engine = record.engine;
    }
    if (typeof record.model === "string") {
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": model belongs to agent cells only`,
        );
      }
      cell.model = record.model;
    }
    if (typeof record.title === "string") {
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": title belongs to agent cells only`,
        );
      }
      cell.title = record.title;
    }
    if (typeof record.cwd === "string") {
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": cwd belongs to agent cells only`,
        );
      }
      cell.cwd = record.cwd;
    }
    if (
      Array.isArray(record.refs) &&
      record.refs.every((entry) => typeof entry === "string")
    ) {
      cell.refs = record.refs as string[];
    }
    if (typeof record.handEdited === "boolean")
      cell.handEdited = record.handEdited;
    if (typeof record.finalizedFromRunId === "string")
      cell.finalizedFromRunId = record.finalizedFromRunId;
    if (typeof record.activeRunId === "string") {
      // Symmetric with encode: a live-run binding on a markdown cell is a
      // corrupted/hand-mangled document, rejected instead of silently kept.
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": activeRunId belongs to agent cells only`,
        );
      }
      cell.activeRunId = record.activeRunId;
    }
    if (record.runs !== undefined) {
      // Symmetric with encode: a run history on a non-agent cell is a
      // corrupted/hand-mangled document, rejected instead of silently kept.
      if (kind !== "agent") {
        throw new NotebookCodecError(
          "cell_mismatch",
          `cell "${id}": runs belongs to agent cells only`,
        );
      }
      cell.runs = normalizeRunEntries(record.runs, id);
    }
    return cell;
  });

  const config: NotebookConfigDoc = { engine };
  if (model !== undefined) config.model = model;
  if (keyRef !== undefined) config.keyRef = keyRef;
  if (contextBlock !== undefined) config.contextBlock = contextBlock;
  if (cwd !== undefined) config.cwd = cwd;
  if (theme !== undefined) config.theme = theme;

  // Body starts after the closing delimiter; the encoder emits exactly one
  // blank line there.
  let bodyStart = close + 1;
  if (lines[bodyStart] === "") bodyStart += 1;
  return {
    frontmatter: { version, config, cells: normalizedCells },
    bodyStart,
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Values are emitted as JSON scalars; tolerate hand-written plain forms. */
function parseScalar(raw: string): unknown {
  const text = raw.trim();
  if (text === "") return "";
  const first = text[0];
  if (first === '"' || first === "[" || first === "{") {
    try {
      return JSON.parse(text);
    } catch {
      return raw;
    }
  }
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return raw;
}

interface BodyBlock {
  id: string;
  kind: NotebookCellKind;
  text: string;
}

function decodeBody(lines: string[], start: number): BodyBlock[] {
  const blocks: BodyBlock[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line === "") {
      i += 1; // inter-block separator
      continue;
    }
    const marker = CELL_MARKER_PATTERN.exec(line);
    if (!marker) {
      throw new NotebookCodecError(
        "stray_body_line",
        `line ${i + 1} is outside any cell block: ${JSON.stringify(line)}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(marker[1]!);
    } catch {
      parsed = null;
    }
    const id =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { id?: unknown }).id
        : undefined;
    const kind =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { kind?: unknown }).kind
        : undefined;
    if (
      typeof id !== "string" ||
      (kind !== "agent" && kind !== "markdown" && kind !== "xterm")
    ) {
      throw new NotebookCodecError(
        "bad_marker",
        `invalid cell marker on line ${i + 1}`,
      );
    }
    i += 1;
    if (kind === "agent") {
      const fence = /^(~{3,})ttyx-prompt[ \t]*$/.exec(lines[i] ?? "");
      if (!fence) {
        throw new NotebookCodecError(
          "bad_fence",
          `agent cell "${id}" is missing its prompt fence`,
        );
      }
      const fenceLen = fence[1]!.length;
      const closePattern = new RegExp(`^~{${fenceLen},}[ \\t]*$`);
      const promptLines: string[] = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        if (closePattern.test(lines[i]!)) {
          closed = true;
          i += 1;
          break;
        }
        promptLines.push(lines[i]!);
        i += 1;
      }
      if (!closed) {
        throw new NotebookCodecError(
          "bad_fence",
          `agent cell "${id}" prompt fence never closes`,
        );
      }
      blocks.push({ id, kind, text: promptLines.join("\n") });
    } else {
      const contentLines: string[] = [];
      let stoppedAtMarker = false;
      while (i < lines.length) {
        const current = lines[i]!;
        if (current === ESCAPE_MARKER && i + 1 < lines.length) {
          contentLines.push(lines[i + 1]!);
          i += 2;
          continue;
        }
        if (CELL_MARKER_PATTERN.test(current)) {
          stoppedAtMarker = true;
          break;
        }
        contentLines.push(current);
        i += 1;
      }
      if (
        stoppedAtMarker &&
        contentLines.length > 0 &&
        contentLines[contentLines.length - 1] === ""
      ) {
        // Strip exactly the one blank line the encoder inserted as the
        // block separator; content's own trailing blanks survive.
        contentLines.pop();
      }
      blocks.push({ id, kind, text: contentLines.join("\n") });
    }
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Run sidecar placement
// ---------------------------------------------------------------------------

/** The `runs/` directory beside a notebook document (POSIX-relative paths). */
export function runsDirFor(notebookPath: string): string {
  const slash = notebookPath.lastIndexOf("/");
  return slash === -1 ? "runs" : `${notebookPath.slice(0, slash)}/runs`;
}

/**
 * A run's raw-event sidecar path, relative to the notebook document's
 * location: `<dir>/runs/<runId>.ndjson` (design D7 dual representation).
 */
export function sidecarPathFor(notebookPath: string, runId: string): string {
  if (runId.length === 0 || runId.includes("/") || runId.includes("..")) {
    throw new NotebookCodecError("bad_run_id", `unsafe run id "${runId}"`);
  }
  return `${runsDirFor(notebookPath)}/${runId}.ndjson`;
}

/**
 * Derive the run id a validated history entry refers to: the filename minus
 * the `.ndjson` suffix (encoder-produced entries always carry it; a
 * hand-authored entry without one resolves to its whole filename). Call only
 * with paths that passed validateRunEntryPath.
 */
export function runIdFromHistoryPath(entryPath: string): string {
  const filename = entryPath.slice(RUNS_DIR_PREFIX.length);
  return filename.endsWith(".ndjson")
    ? filename.slice(0, -".ndjson".length)
    : filename;
}

/**
 * The document-relative sidecar path for one run id (`runs/<runId>.ndjson`).
 * Single source of truth for the convention the encoder, the replay loader
 * and the tab strip all rely on — do not rebuild the string elsewhere.
 */
export function runEntryPath(runId: string): string {
  return `${RUNS_DIR_PREFIX}${runId}.ndjson`;
}

/**
 * Resolve a document-relative history entry path against the notebook
 * document's location into a Files-API-relative path (the inverse of the
 * doc-relative recording in the document; mirrors runsDirFor).
 */
export function resolveRunEntryPath(
  notebookPath: string,
  entryPath: string,
): string {
  const slash = notebookPath.lastIndexOf("/");
  return slash === -1
    ? entryPath
    : `${notebookPath.slice(0, slash)}/${entryPath}`;
}
