/**
 * docCodec tests (task 8.1): round-trip exactness (adversarial content +
 * REAL fixture-driven model state), save→reopen through InMemoryFileStorage,
 * sidecar placement, frontmatter shape, decode error codes, and the
 * no-secrets structural guarantee.
 */
import { describe, expect, it } from "vitest";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import {
  type CellState,
  NotebookModel,
  type NotebookSnapshot,
} from "../../src/models/NotebookModel";
import {
  decodeNotebookDoc,
  encodeNotebookDoc,
  NOTEBOOK_DOC_VERSION,
  type NotebookCellDoc,
  NotebookCodecError,
  type NotebookConfigDoc,
  type NotebookDoc,
  resolveRunEntryPath,
  runIdFromHistoryPath,
  runsDirFor,
  sidecarPathFor,
} from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { fixtureBytes } from "../helpers/fixtures";

/**
 * Model-snapshot → NotebookDoc mapper (prototypes the task-5 wiring; lives
 * here so the round-trip runs against REAL fixture-driven model state).
 * Reads ONLY declared model fields — mirroring the encoder's discipline.
 */
function docFromSnapshot(snapshot: NotebookSnapshot): NotebookDoc {
  const config: NotebookConfigDoc = { engine: snapshot.config.engine };
  if (snapshot.config.model !== "") config.model = snapshot.config.model;
  if (snapshot.config.keyRef !== "") config.keyRef = snapshot.config.keyRef;
  if (snapshot.config.contextBlock !== "")
    config.contextBlock = snapshot.config.contextBlock;
  if (snapshot.config.cwd !== "") config.cwd = snapshot.config.cwd;

  const cells: NotebookCellDoc[] = snapshot.cellIds.map((id) => {
    const cell: CellState = snapshot.cells[id]!;
    if (cell.kind === "agent") {
      const doc: NotebookCellDoc = {
        id: cell.id,
        kind: "agent",
        text: cell.prompt,
      };
      if (cell.sessionId !== undefined) doc.sessionId = cell.sessionId;
      if (cell.refs.length > 0) doc.refs = [...cell.refs];
      return doc;
    }
    if (cell.kind === "xterm") {
      return { id: cell.id, kind: "xterm", text: cell.title };
    }
    const doc: NotebookCellDoc = {
      id: cell.id,
      kind: "markdown",
      text: cell.text,
    };
    if (cell.handEdited) doc.handEdited = true;
    if (cell.finalizedFromRunId !== undefined)
      doc.finalizedFromRunId = cell.finalizedFromRunId;
    return doc;
  });

  return { version: NOTEBOOK_DOC_VERSION, config, cells };
}

describe("encode/decode round-trip", () => {
  it("restores adversarial content exactly (fences, headers, markers, escapes, blanks, \\r)", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: {
        engine: "dsh-headless",
        model: 'm"quoted": #not-a-comment',
        keyRef: "deepseek",
        contextBlock: "notebook context\n- keep answers short\n",
        cwd: "/workspace/nb",
      },
      cells: [
        {
          id: "c1",
          kind: "agent",
          // A prompt carrying everything that could break a naive format:
          // backtick fences, headers, a forged cell marker, tilde runs.
          text: 'run `this`\n```ts\nconst x = 1;\n```\n# not a header cell\n<!-- ttyx:cell {"id":"evil","kind":"markdown"} -->\n~~~\n~~~~~\nend',
          sessionId: "session-abc",
          refs: ["c0"],
        },
        {
          id: "c2",
          kind: "markdown",
          // Finalized output with real fences AND forged structural lines.
          text: '# agent\n\n```md\n~~~ nested ~~~\n```\n\n<!-- ttyx:esc -->\n<!-- ttyx:cell {"id":"c2","kind":"markdown"} -->\n',
          handEdited: true,
          finalizedFromRunId: "run-1",
        },
        { id: "c3", kind: "markdown", text: "" },
        {
          id: "c4",
          kind: "markdown",
          text: "\n\nleading and trailing blanks\n\n",
        },
        {
          id: "c5",
          kind: "agent",
          text: "multi-byte ✓ é —\r\nwindows-ish line ends",
        },
      ],
    };
    const encoded = encodeNotebookDoc(doc);
    expect(decodeNotebookDoc(encoded)).toEqual(doc);
  });

  it("round-trips an empty notebook and a headerless document shape", () => {
    const empty: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "dsh-headless" },
      cells: [],
    };
    const decoded = decodeNotebookDoc(encodeNotebookDoc(empty));
    expect(decoded).toEqual(empty);
    // Optional config fields stay absent (undefined ≠ "").
    expect("model" in decoded.config).toBe(false);
    expect("keyRef" in decoded.config).toBe(false);
  });

  it("encodes readable markdown: frontmatter fields, fenced prompts, raw outputs", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: {
        engine: "dsh-headless",
        model: "deepseek-chat",
        keyRef: "deepseek",
        cwd: "/w",
      },
      cells: [
        {
          id: "cell-1",
          kind: "agent",
          text: "list files",
          sessionId: "session-9",
        },
        {
          id: "cell-2",
          kind: "markdown",
          text: "# dsh\n\nAll done.\n",
          finalizedFromRunId: "run-1",
        },
      ],
    };
    const text = encodeNotebookDoc(doc);
    // Frontmatter carries the 8.1 fields with JSON-quoted single-line values.
    expect(text.startsWith("---\n")).toBe(true);
    expect(text).toContain("ttyxNotebook: 0");
    expect(text).toContain('engine: "dsh-headless"');
    expect(text).toContain('model: "deepseek-chat"');
    expect(text).toContain('keyRef: "deepseek"');
    expect(text).toContain('cwd: "/w"');
    expect(text).toContain('- id: "cell-1"');
    expect(text).toContain('sessionId: "session-9"');
    expect(text).toContain('finalizedFromRunId: "run-1"');
    // The finalized output is REAL markdown in the body (design D7):
    // the header line appears unescaped and unfenced.
    expect(text).toContain("\n# dsh\n");
    // Agent prompts ride a tagged tilde fence.
    expect(text).toContain("~~~ttyx-prompt\nlist files\n~~~");
    // Cell markers are invisible HTML comments carrying id+kind.
    expect(text).toContain('<!-- ttyx:cell {"id":"cell-1","kind":"agent"} -->');
    expect(text).toContain(
      '<!-- ttyx:cell {"id":"cell-2","kind":"markdown"} -->',
    );
    expect(decodeNotebookDoc(text)).toEqual(doc);
  });
});

describe("fixture-driven model round-trip (real cells, real sessionId)", () => {
  it("save → reopen restores cells, config refs, sessionIds, finalized outputs", async () => {
    const model = new NotebookModel({
      initialConfig: {
        engine: "dsh-headless",
        model: "deepseek-chat",
        keyRef: "deepseek",
        contextBlock: "Context:\n- keep answers short",
        cwd: "/workspace/nb",
      },
    });
    try {
      const cellId = model.insertAgentCell({
        prompt: "list files, then reply ok",
      });
      model.beginRun(cellId, "run-fix-1");

      // Drive the REAL fixture bytes through the REAL adapter into the model.
      const adapter = new DshHeadlessAdapter();
      model.applyEvents(
        "run-fix-1",
        adapter.normalize(fixtureBytes("successSimple")),
      );
      model.applyEvents("run-fix-1", adapter.end());
      model.flushNow();
      model.markRunEndedFromExit("run-fix-1", 0);

      const finalizedId = model
        .getSnapshot()
        .cellIds.find(
          (id) => model.getSnapshot().cells[id]!.kind === "markdown",
        );
      expect(finalizedId).toBeDefined();

      // A hand edit to the finalized output (design D7: edits survive).
      const finalizedBefore = model.getSnapshot().cells[finalizedId!]!;
      expect(finalizedBefore.kind).toBe("markdown");
      model.editMarkdownCell(
        finalizedId!,
        finalizedBefore.kind === "markdown"
          ? `${finalizedBefore.text}\n\nHand note.`
          : "",
      );

      const doc = docFromSnapshot(model.getSnapshot());
      // The model's run-start write-back gave the agent cell its sessionId.
      expect(doc.cells[0]!.sessionId).toMatch(/^session-/);
      expect(doc.cells.some((cell) => cell.handEdited === true)).toBe(true);

      // Save → reopen through the storage port.
      const storage = new InMemoryFileStorage();
      const version = await storage.writeText(
        "notes/book.md",
        encodeNotebookDoc(doc),
      );
      expect(version).toBe("1");
      const read = await storage.readText("notes/book.md");
      expect(read).not.toBeNull();
      const reopened = decodeNotebookDoc(read!.content!);

      expect(reopened).toEqual(doc);
      expect(reopened.config).toEqual({
        engine: "dsh-headless",
        model: "deepseek-chat",
        keyRef: "deepseek",
        contextBlock: "Context:\n- keep answers short",
        cwd: "/workspace/nb",
      });
      const agent = reopened.cells[0]!;
      expect(agent.kind).toBe("agent");
      expect(agent.text).toBe("list files, then reply ok");
      expect(agent.sessionId).toBe(doc.cells[0]!.sessionId);
      const output = reopened.cells[1]!;
      expect(output.kind).toBe("markdown");
      expect(output.text).toContain("Hand note.");
      expect(output.handEdited).toBe(true);
      expect(output.finalizedFromRunId).toBe("run-fix-1");
      // The finalized output stayed real markdown (outline-navigable).
      expect(output.text.startsWith("#")).toBe(true);

      // Optimistic concurrency: a stale write is refused, a fresh one lands.
      const next = decodeNotebookDoc(read!.content!);
      next.cells[0]!.text = "edited prompt";
      await expect(
        storage.writeText(
          "notes/book.md",
          encodeNotebookDoc(next),
          "stale-etag",
        ),
      ).rejects.toMatchObject({ code: "file_changed" });
      const v2 = await storage.writeText(
        "notes/book.md",
        encodeNotebookDoc(next),
        version,
      );
      expect(v2).toBe("2");
      const reread = await storage.readText("notes/book.md");
      expect(decodeNotebookDoc(reread!.content!).cells[0]!.text).toBe(
        "edited prompt",
      );
      expect(reread!.version).toBe("2");
    } finally {
      model.dispose();
    }
  });
});

describe("run sidecar placement", () => {
  it("places runs/<runId>.ndjson beside the notebook document", () => {
    expect(runsDirFor("notes/book.md")).toBe("notes/runs");
    expect(runsDirFor("book.md")).toBe("runs");
    expect(runsDirFor("a/b/c/nb.notebook.md")).toBe("a/b/c/runs");
    expect(sidecarPathFor("notes/book.md", "run-1931ab3c4d2-0")).toBe(
      "notes/runs/run-1931ab3c4d2-0.ndjson",
    );
    expect(sidecarPathFor("book.md", "run-1")).toBe("runs/run-1.ndjson");
  });

  it("rejects unsafe run ids", () => {
    for (const bad of ["", "../escape", "a/b", "run/../x"]) {
      expect(() => sidecarPathFor("notes/book.md", bad)).toThrow(
        NotebookCodecError,
      );
      try {
        sidecarPathFor("notes/book.md", bad);
      } catch (error) {
        expect((error as NotebookCodecError).code).toBe("bad_run_id");
      }
    }
  });
});

describe("decode failures", () => {
  const valid = encodeNotebookDoc({
    version: NOTEBOOK_DOC_VERSION,
    config: { engine: "e" },
    cells: [{ id: "c1", kind: "agent", text: "p" }],
  });

  it("reports typed codes for every malformed shape", () => {
    const cases: [string, NotebookCodecError["code"], string][] = [
      ["", "empty_document", "empty"],
      ["no frontmatter at all\n", "missing_frontmatter", "no delimiter"],
      ['---\nengine: "e"\n', "missing_frontmatter", "unclosed"],
      [
        '---\nttyxNotebook: 0\nengine: "e"\ncells: []\n---\n\nstray line\n',
        "stray_body_line",
        "stray body",
      ],
      [
        '---\nttyxNotebook: 7\nengine: "e"\ncells: []\n---\n',
        "unknown_version",
        "future version",
      ],
      ['---\nengine: "e"\ncells: []\n---\n', "bad_frontmatter", "no version"],
      ["---\n!!!\n---\n", "bad_frontmatter", "unparseable line"],
      [
        valid.replace('"kind":"agent"', '"kind":"ghost"'),
        "bad_marker",
        "bad marker kind",
      ],
      [
        valid.replace("~~~ttyx-prompt", "not a fence"),
        "bad_fence",
        "missing fence",
      ],
      [valid.replace(/~~~\n$/, ""), "bad_fence", "unterminated fence"],
    ];
    for (const [text, code, label] of cases) {
      try {
        decodeNotebookDoc(text);
        throw new Error(`expected decode failure: ${label}`);
      } catch (error) {
        expect(error, label).toBeInstanceOf(NotebookCodecError);
        expect((error as NotebookCodecError).code, label).toBe(code);
      }
    }
  });

  it("rejects frontmatter/body disagreement and duplicate ids", () => {
    // Frontmatter lists a cell the body does not carry.
    const orphan = valid.replace(
      "cells:\n",
      'cells:\n  - id: "ghost"\n    kind: "markdown"\n',
    );
    try {
      decodeNotebookDoc(orphan);
      throw new Error("expected cell_mismatch");
    } catch (error) {
      expect((error as NotebookCodecError).code).toBe("cell_mismatch");
    }

    const duplicated: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [
        { id: "dup", kind: "agent", text: "a" },
        { id: "dup", kind: "markdown", text: "b" },
      ],
    };
    expect(() => encodeNotebookDoc(duplicated)).toThrow(NotebookCodecError);
    expect(() =>
      encodeNotebookDoc({ ...duplicated, version: 9, cells: [] }),
    ).toThrow(/version/);
  });

  it("tolerates unknown frontmatter keys (forward compatibility)", () => {
    const extended = valid.replace(
      'engine: "e"',
      'engine: "e"\nfutureField: {"a":1}',
    );
    const decoded = decodeNotebookDoc(extended);
    expect(decoded.config.engine).toBe("e");
  });
});

describe("secrets never reach the document", () => {
  it("encodes ONLY declared fields: smuggled key material is invisible", () => {
    const SECRET = "sk-PLANTED-DO-NOT-LEAK-9";
    // Plant a secret-looking value in every plausible slot a key could
    // smuggle through (JS objects are open; the codec must be closed).
    const config = {
      engine: "dsh-headless",
      model: "deepseek-chat",
      keyRef: "deepseek", // the REFERENCE — the only key-shaped field
      cwd: "/workspace",
      apiKey: SECRET,
      key: SECRET,
      token: SECRET,
      secretValue: SECRET,
      DEEPSEEK_API_KEY: SECRET,
    } as unknown as NotebookConfigDoc;
    const cell = {
      id: "c1",
      kind: "agent",
      text: "prompt",
      sessionId: "s-1",
      activeRunId: "run-live-1", // declared, non-secret identity field
      keyValue: SECRET,
      credential: SECRET,
      activeRunKey: SECRET,
      activeRunToken: SECRET,
    } as unknown as NotebookCellDoc;

    const text = encodeNotebookDoc({
      version: NOTEBOOK_DOC_VERSION,
      config,
      cells: [cell],
    });
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("PLANTED");
    // The reference itself IS persisted (that is the point of keyRef).
    expect(text).toContain('keyRef: "deepseek"');
    // ...and so is the live-run binding (an id, not key material).
    expect(text).toContain('activeRunId: "run-live-1"');
    // And the decode side cannot resurrect the smuggled fields either.
    const decoded = decodeNotebookDoc(text);
    expect(JSON.stringify(decoded)).not.toContain(SECRET);
    expect(Object.keys(decoded.config).sort()).toEqual([
      "cwd",
      "engine",
      "keyRef",
      "model",
    ]);
    expect(Object.keys(decoded.cells[0]!).sort()).toEqual([
      "activeRunId",
      "id",
      "kind",
      "sessionId",
      "text",
    ]);
  });
});

describe("per-cell overrides — model and workspace", () => {
  it("round-trips on an agent cell and keeps absent fields absent", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "dsh-headless" },
      cells: [
        {
          id: "c1",
          kind: "agent",
          text: "p",
          model: "sonnet-4.5",
          cwd: "/ws/sub",
        },
        { id: "c2", kind: "agent", text: "q" },
      ],
    };
    const encoded = encodeNotebookDoc(doc);
    expect(encoded).toContain('    model: "sonnet-4.5"');
    expect(encoded).toContain('    cwd: "/ws/sub"');
    const decoded = decodeNotebookDoc(encoded);
    expect(decoded).toEqual(doc);
    expect("model" in decoded.cells[1]!).toBe(false);
    expect("cwd" in decoded.cells[1]!).toBe(false);
    expect(encodeNotebookDoc(decoded)).toBe(encoded);
  });
});

describe("activeRunId — live-run binding (task 8.3 on-open recovery)", () => {
  it("round-trips on an agent cell", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "dsh-headless" },
      cells: [
        {
          id: "c1",
          kind: "agent",
          text: "p",
          sessionId: "s-1",
          activeRunId: "run-1931ab3c4d2-0",
        },
        {
          id: "c2",
          kind: "markdown",
          text: "# out\n",
          finalizedFromRunId: "run-0",
        },
      ],
    };
    const encoded = encodeNotebookDoc(doc);
    expect(encoded).toContain('activeRunId: "run-1931ab3c4d2-0"');
    const decoded = decodeNotebookDoc(encoded);
    expect(decoded).toEqual(doc);
    expect(decoded.cells[0]!.activeRunId).toBe("run-1931ab3c4d2-0");
    expect(decoded.cells[1]!.activeRunId).toBeUndefined();
  });

  it("is byte-identical when absent: old docs and current encodings unchanged", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "c1", kind: "agent", text: "p", sessionId: "s-1" }],
    };
    const encoded = encodeNotebookDoc(doc);
    expect(encoded).not.toContain("activeRunId");
    const decoded = decodeNotebookDoc(encoded);
    expect("activeRunId" in decoded.cells[0]!).toBe(false);
    // encode∘decode stability: re-encoding is byte-identical.
    expect(encodeNotebookDoc(decoded)).toBe(encoded);
  });

  it("REJECTS the field on markdown cells in both directions (cell_mismatch)", () => {
    // Encode: a mapper bug must fail loudly, not persist nonsense.
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [
        { id: "m1", kind: "markdown", text: "# out", activeRunId: "run-x" },
      ],
    };
    try {
      encodeNotebookDoc(doc);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(NotebookCodecError);
      expect((error as NotebookCodecError).code).toBe("cell_mismatch");
    }

    // Decode: a hand-mangled document carries the same verdict.
    const valid = encodeNotebookDoc({
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "m1", kind: "markdown", text: "# out" }],
    });
    const mangled = valid.replace(
      '    kind: "markdown"',
      '    kind: "markdown"\n    activeRunId: "run-x"',
    );
    try {
      decodeNotebookDoc(mangled);
      throw new Error("expected rejection");
    } catch (error) {
      expect((error as NotebookCodecError).code).toBe("cell_mismatch");
    }
  });
});

describe("runs — persisted run history entries (add-notebook-run-history)", () => {
  const agentWithRuns: NotebookCellDoc = {
    id: "c1",
    kind: "agent",
    text: "p",
    runs: [
      {
        path: "runs/run-1.ndjson",
        endedAt: "2026-10-26T07:12:03Z",
        outcome: "done",
      },
      { path: "runs/run-2.ndjson", outcome: "failed" },
      { path: "runs/run-3.ndjson" },
    ],
  };

  it("round-trips object entries exactly (decode(encode(doc)) === doc)", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [agentWithRuns],
    };
    const encoded = encodeNotebookDoc(doc);
    // Single-line JSON flow array on one frontmatter line (the scalar rule).
    expect(encoded).toContain(
      '    runs: [{"path":"runs/run-1.ndjson","endedAt":"2026-10-26T07:12:03Z","outcome":"done"},{"path":"runs/run-2.ndjson","outcome":"failed"},{"path":"runs/run-3.ndjson"}]',
    );
    const decoded = decodeNotebookDoc(encoded);
    expect(decoded).toEqual(doc);
    // encode∘decode stability: re-encoding is byte-identical.
    expect(encodeNotebookDoc(decoded)).toBe(encoded);
  });

  it("accepts bare-string entries on decode (hand-authored docs)", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "c1", kind: "agent", text: "p" }],
    };
    const encoded = encodeNotebookDoc(doc);
    const hand = encoded.replace(
      '    kind: "agent"',
      '    kind: "agent"\n    runs: ["runs/run-9.ndjson", {"path":"runs/run-10.ndjson","outcome":"cancelled"}]',
    );
    const decoded = decodeNotebookDoc(hand);
    expect(decoded.cells[0]!.runs).toEqual([
      { path: "runs/run-9.ndjson" },
      { path: "runs/run-10.ndjson", outcome: "cancelled" },
    ]);
  });

  it("old-reader tolerance: documents with runs decode cleanly alongside unknown future keys", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "c1", kind: "agent", text: "p" }],
    };
    const encoded = encodeNotebookDoc(doc);
    const forward = encoded.replace(
      '    kind: "agent"',
      '    kind: "agent"\n    runs: ["runs/run-1.ndjson"]\n    futureField: {"anything":true}',
    );
    const decoded = decodeNotebookDoc(forward);
    expect(decoded.cells[0]!.runs).toEqual([{ path: "runs/run-1.ndjson" }]);
    // The unknown key is ignored, not fatal (the codec's forward-compat rule).
    expect("futureField" in decoded.cells[0]!).toBe(false);
  });

  it("is byte-identical when absent: pre-history documents are unchanged", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "c1", kind: "agent", text: "p", sessionId: "s-1" }],
    };
    const encoded = encodeNotebookDoc(doc);
    expect(encoded).not.toContain("runs:");
    const decoded = decodeNotebookDoc(encoded);
    expect("runs" in decoded.cells[0]!).toBe(false);
    expect(encodeNotebookDoc(decoded)).toBe(encoded);
  });

  it("REJECTS the field on non-agent cells in both directions (cell_mismatch)", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [
        {
          id: "m1",
          kind: "markdown",
          text: "# out",
          runs: [{ path: "runs/run-1.ndjson" }],
        },
      ],
    };
    try {
      encodeNotebookDoc(doc);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(NotebookCodecError);
      expect((error as NotebookCodecError).code).toBe("cell_mismatch");
    }

    const valid = encodeNotebookDoc({
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "m1", kind: "markdown", text: "# out" }],
    });
    const mangled = valid.replace(
      '    kind: "markdown"',
      '    kind: "markdown"\n    runs: ["runs/run-1.ndjson"]',
    );
    try {
      decodeNotebookDoc(mangled);
      throw new Error("expected rejection");
    } catch (error) {
      expect((error as NotebookCodecError).code).toBe("cell_mismatch");
    }
  });

  it("REJECTS unsafe entry paths on decode with bad_run_entry naming the entry", () => {
    const base = encodeNotebookDoc({
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [{ id: "c1", kind: "agent", text: "p" }],
    });
    const withRuns = (runsJson: string): string =>
      base.replace(
        '    kind: "agent"',
        `    kind: "agent"\n    runs: ${runsJson}`,
      );

    const cases: Array<[string, string]> = [
      ['["/etc/passwd"]', "/etc/passwd".slice(0, 0)], // absolute
      ['["runs/../secret.md"]', ""], // parent traversal
      ['["../runs/run-1.ndjson"]', ""], // escape before the prefix
      ['["other/run-1.ndjson"]', ""], // outside the runs directory
      ['["runs/sub/run-1.ndjson"]', ""], // nested paths unsupported
      ['["runs/"]', ""], // missing filename
      ['["runs/a\\\\b.ndjson"]', ""], // backslash (JSON-escaped in the doc line)
      ["[42]", ""], // non-string, non-object entry
      ['[{"endedAt":"2026-01-01"}]', ""], // object without path
      ['[{"path":"runs/run-1.ndjson","outcome":"exploded"}]', ""], // unknown outcome
      ['"runs/run-1.ndjson"', ""], // runs is not an array
    ];
    for (const [runsJson] of cases) {
      try {
        decodeNotebookDoc(withRuns(runsJson));
        throw new Error(`expected rejection for ${runsJson}`);
      } catch (error) {
        expect(error).toBeInstanceOf(NotebookCodecError);
        expect((error as NotebookCodecError).code).toBe("bad_run_entry");
      }
    }
    // The error names the offending entry.
    try {
      decodeNotebookDoc(withRuns('["runs/../secret.md"]'));
      throw new Error("expected rejection");
    } catch (error) {
      expect((error as NotebookCodecError).message).toContain(
        "runs/../secret.md",
      );
    }
  });

  it("REJECTS unsafe entry paths on encode (mapper bugs fail loudly)", () => {
    const doc: NotebookDoc = {
      version: NOTEBOOK_DOC_VERSION,
      config: { engine: "e" },
      cells: [
        {
          id: "c1",
          kind: "agent",
          text: "p",
          runs: [{ path: "/abs/run-1.ndjson" }],
        },
      ],
    };
    try {
      encodeNotebookDoc(doc);
      throw new Error("expected rejection");
    } catch (error) {
      expect((error as NotebookCodecError).code).toBe("bad_run_entry");
    }
  });

  it("runIdFromHistoryPath derives the id; resolveRunEntryPath anchors to the doc dir", () => {
    expect(runIdFromHistoryPath("runs/run-1931ab3c4d2-0.ndjson")).toBe(
      "run-1931ab3c4d2-0",
    );
    expect(runIdFromHistoryPath("runs/handauthored")).toBe("handauthored");
    expect(resolveRunEntryPath("nb/notebook.md", "runs/run-1.ndjson")).toBe(
      "nb/runs/run-1.ndjson",
    );
    expect(resolveRunEntryPath("notebook.md", "runs/run-1.ndjson")).toBe(
      "runs/run-1.ndjson",
    );
    // An entry path always lands beside the doc's own sidecar placement.
    expect(resolveRunEntryPath("nb/notebook.md", "runs/run-1.ndjson")).toBe(
      sidecarPathFor("nb/notebook.md", "run-1"),
    );
  });
});
