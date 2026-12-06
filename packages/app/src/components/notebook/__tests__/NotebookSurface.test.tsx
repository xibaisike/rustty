/**
 * NotebookSurface tests (add-agent-notebook-mvp, task 10.1 / board task-12).
 *
 * Drives the REAL composition (openNotebookRuntime over the canonical
 * xterm-kit task-5 pieces: NotebookPersistence.open → model.hydrate,
 * recoverRunsOnOpen, auto-save, sidecar factory) against InMemoryFileStorage
 * + MockRunChannel — no server, no network — and renders the surface through
 * the test loader seam for each state: loading / ready / missing / invalid /
 * error. The invalid case pins the lead's ruling: a plain .md that is not a
 * notebook doc gets a graceful error state and is NEVER modified.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  encodeNotebookDoc,
  InMemoryFileStorage,
  MockRunChannel,
  NOTEBOOK_DOC_VERSION,
  type NotebookDoc,
} from "@ttyx/xterm-kit";

import { NotebookSurface } from "../NotebookSurface";
import {
  openNotebookRuntime,
  setNotebookRuntimeLoaderForTests,
  type NotebookInfra,
  type NotebookRuntimeResult,
} from "../bootstrap";

function testInfra(storage: InMemoryFileStorage): NotebookInfra {
  return {
    storage,
    channel: new MockRunChannel(),
    policy: { track: () => () => undefined },
    initialCwd: "/ws/e2e",
  };
}

const seededDoc: NotebookDoc = {
  version: NOTEBOOK_DOC_VERSION,
  config: {
    engine: "dsh-headless",
    model: "test-model",
    keyRef: "deepseek",
    cwd: "/ws/e2e",
  },
  cells: [
    { id: "cell-a", kind: "agent", text: "list files", sessionId: "session-77" },
    {
      id: "cell-m",
      kind: "markdown",
      text: "# finalized output\n\ndone.",
      finalizedFromRunId: "run-0",
    },
  ],
};

const liveDisposers: (() => void)[] = [];

afterEach(() => {
  cleanup(); // house style: manual RTL cleanup (no auto-cleanup here)
  setNotebookRuntimeLoaderForTests(null);
  while (liveDisposers.length > 0) liveDisposers.pop()!();
});

async function renderWith(result: NotebookRuntimeResult): Promise<void> {
  setNotebookRuntimeLoaderForTests(async () => result);
  render(<NotebookSurface path="notes/alpha.md" />);
}

describe("NotebookSurface — ready state via the canonical composition", () => {
  it("opens a seeded document: hydrates cells/config/sessionIds and renders them", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText("notes/alpha.md", encodeNotebookDoc(seededDoc));

    const result = await openNotebookRuntime("notes/alpha.md", testInfra(storage));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    liveDisposers.push(result.runtime.dispose);

    // The model was hydrated from the document (canonical task-5 mapping):
    // cell order, prompt text, the D6 sessionId, and the full config.
    const snapshot = result.runtime.controller.model.getSnapshot();
    expect(snapshot.cellIds).toEqual(["cell-a", "cell-m"]);
    const agent = snapshot.cells["cell-a"]!;
    expect(agent.kind).toBe("agent");
    if (agent.kind === "agent") expect(agent.sessionId).toBe("session-77");
    expect(snapshot.config).toMatchObject({
      engine: "dsh-headless",
      model: "test-model",
      keyRef: "deepseek",
      cwd: "/ws/e2e",
    });
    // No recorded active runs → no recovery work.
    expect(result.runtime.recovery).toEqual([]);

    await renderWith(result);
    // Redesign: config lives in the settings dialog (AppHeader gear). The
    // ready surface is evidenced by the hydrated cell; the dialog is portaled
    // outside the surface wrapper, so readiness is asserted on the section.
    const section = await waitFor(() => {
      const ready = document.querySelector('[data-state="ready"]');
      expect(ready).not.toBeNull();
      return ready!;
    });
    // ui-kit OverlayScrollbar wiring (kit scrollbars grammar): the document
    // scrolls inside the native-bar-hidden target, and the floating thumb
    // root overlays the wrapper section beside it.
    expect(section.classList.contains("overlay-scrollbar-wrapper")).toBe(true);
    expect(
      section.querySelector(
        ".notebook-surface-scroll.overlay-scrollbar-target",
      ),
    ).not.toBeNull();
    expect(section.querySelector(".overlay-scrollbar")).not.toBeNull();

    // Kit UIUX §2.3 prompt focus toggle: a seeded (non-empty) prompt renders
    // as a markdown preview; clicking it swaps in the labeled editor.
    const preview = await screen.findByLabelText("edit prompt cell-a");
    expect(
      preview.closest(".notebook-surface-scroll.overlay-scrollbar-target"),
    ).not.toBeNull();
    await userEvent.click(preview);
    const promptArea = await screen.findByLabelText("prompt cell-a");
    expect(promptArea.closest('[data-state="ready"]')).not.toBeNull();
    expect((promptArea as HTMLTextAreaElement).value).toBe("list files");

    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect((await screen.findByLabelText("engine") as HTMLInputElement).value).toBe("dsh-headless");
    expect((screen.getByLabelText("workspace directory") as HTMLInputElement).value).toBe(
      "/ws/e2e",
    );
    // Close the modal without committing (draft-then-commit dialog, UIUX.md
    // §5.9 — no edits were made, so Cancel closes immediately). While open the
    // modal hides the document from the accessibility tree.
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    // Opening the dialog blurred the editor, so the cell is back on its
    // preview (§2.3) — the prompt survived the round trip unmodified.
    const previewAfter = await screen.findByLabelText("edit prompt cell-a");
    expect(previewAfter.textContent).toContain("list files");
    // The finalized output renders as real markdown (D7). getByRole throws
    // when absent — the app harness has no jest-dom matchers.
    const heading = screen.getByRole("heading", { level: 1, name: "finalized output" });
    expect(heading.textContent).toContain("finalized output");
  });

  it("defaults an unset cwd to the notebook's own directory", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText(
      "notes/alpha.md",
      encodeNotebookDoc({
        version: NOTEBOOK_DOC_VERSION,
        config: { engine: "dsh-headless" },
        cells: [{ id: "cell-a", kind: "agent", text: "hello" }],
      }),
    );

    const result = await openNotebookRuntime("notes/alpha.md", testInfra(storage));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    liveDisposers.push(result.runtime.dispose);
    expect(result.runtime.controller.model.getSnapshot().config.cwd).toBe(
      "/ws/e2e/notes",
    );
  });
});

describe("NotebookSurface — non-ready states", () => {
  it("missing document: graceful state pointing at the creation path", async () => {
    const storage = new InMemoryFileStorage();
    const result = await openNotebookRuntime("notes/alpha.md", testInfra(storage));
    expect(result).toEqual({ status: "missing" });

    await renderWith(result);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No notebook document");
    expect(alert.textContent).toContain("New notebook");
    expect(document.querySelector('[data-state="missing"]')).not.toBeNull();
  });

  it("invalid document (plain .md): graceful error, file NEVER modified", async () => {
    const storage = new InMemoryFileStorage();
    const plain = "# plain notes\n\nnot a notebook doc, just markdown.\n";
    await storage.writeText("notes/alpha.md", plain);

    const result = await openNotebookRuntime("notes/alpha.md", testInfra(storage));
    expect(result.status).toBe("invalid");
    if (result.status !== "invalid") return;
    expect(result.code).toBe("missing_frontmatter");

    await renderWith(result);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("not a ttyx notebook document");
    expect(alert.textContent).toContain("will not be modified");
    expect(document.querySelector('[data-state="invalid"]')).not.toBeNull();

    // The ruling: no auto-conversion — the file is byte-identical.
    const after = await storage.readText("notes/alpha.md");
    expect(after!.content).toBe(plain);
  });

  it("transport failure surfaces as an error state", async () => {
    await renderWith({ status: "error", message: "server unreachable" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("server unreachable");
    expect(document.querySelector('[data-state="error"]')).not.toBeNull();
  });

  it("shows a loading status while the runtime composes", () => {
    setNotebookRuntimeLoaderForTests(() => new Promise<NotebookRuntimeResult>(() => undefined));
    render(<NotebookSurface path="notes/alpha.md" />);
    expect(screen.getByRole("status").textContent).toContain("Loading notebook");
    expect(document.querySelector('[data-state="loading"]')).not.toBeNull();
  });
});
