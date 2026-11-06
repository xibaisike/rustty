/**
 * Run-file loader tests (change add-notebook-run-history, task 4.1):
 * document-relative resolution against the notebook path, the small-file
 * text path, the paged range fallback past the server's text limit
 * (`payload_too_large`), progressive chunk delivery, and the single
 * `not_found` error shape for missing files.
 */
import { describe, expect, it } from "vitest";

import { FileStorageError, InMemoryFileStorage, type FileStorage } from "../../src/persist/fileStorage";
import { loadRunFile } from "../../src/persist/runFileLoader";

const DOC_PATH = "nb/notebook.md";

/** In-memory storage whose readText rejects oversized files like the server. */
class LimitedStorage extends InMemoryFileStorage {
  constructor(private readonly textLimit: number) {
    super();
  }

  override async readText(path: string): Promise<{ content: string; version?: string } | null> {
    const read = await super.readText(path);
    if (read !== null && new TextEncoder().encode(read.content).length > this.textLimit) {
      throw new FileStorageError("payload_too_large", "The text file exceeds the configured size limit.", { path });
    }
    return read;
  }
}

describe("loadRunFile", () => {
  it("loads a small file via readText, resolved against the document's directory", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText("nb/runs/run-1.ndjson", "{\"a\":1}\n");
    const chunks: string[] = [];
    const bytes = await loadRunFile("runs/run-1.ndjson", {
      storage,
      docPath: DOC_PATH,
      onChunk: (chunk) => {
        chunks.push(new TextDecoder().decode(chunk));
      },
    });
    expect(new TextDecoder().decode(bytes)).toBe("{\"a\":1}\n");
    expect(chunks).toEqual(["{\"a\":1}\n"]); // one chunk on the text path
  });

  it("falls back to paged range reads on payload_too_large, delivering pages progressively", async () => {
    const storage = new LimitedStorage(100);
    const content = "x".repeat(950); // 950 bytes > 100 limit
    await storage.writeText("nb/runs/run-big.ndjson", content);

    const pages: number[] = [];
    const bytes = await loadRunFile("runs/run-big.ndjson", {
      storage,
      docPath: DOC_PATH,
      pageBytes: 300,
      onChunk: (chunk) => {
        pages.push(chunk.length);
      },
    });
    expect(new TextDecoder().decode(bytes)).toBe(content); // exact bytes, in order
    expect(pages).toEqual([300, 300, 300, 50]); // 1-MiB-style paging, short page ends
  });

  it("maps a missing file to FileStorageError not_found (text path)", async () => {
    const storage = new InMemoryFileStorage();
    const error = await loadRunFile("runs/gone.ndjson", { storage, docPath: DOC_PATH }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FileStorageError);
    expect((error as FileStorageError).code).toBe("not_found");
  });

  it("maps a missing file to not_found on the paged path too", async () => {
    const storage: FileStorage = {
      readText: () => {
        throw new FileStorageError("payload_too_large", "over", { path: "nb/runs/gone.ndjson" });
      },
      writeText: () => Promise.reject(new Error("unused")),
      deleteFile: () => Promise.reject(new Error("unused")),
      readRange: () => {
        throw new FileStorageError("not_found", "gone", { path: "nb/runs/gone.ndjson" });
      },
    };
    const error = await loadRunFile("runs/gone.ndjson", { storage, docPath: DOC_PATH }).catch(
      (caught: unknown) => caught,
    );
    expect((error as FileStorageError).code).toBe("not_found");
  });

  it("anchors entries beside the document (nested notebook path)", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText("a/b/runs/run-1.ndjson", "nested");
    const bytes = await loadRunFile("runs/run-1.ndjson", { storage, docPath: "a/b/notebook.md" });
    expect(new TextDecoder().decode(bytes)).toBe("nested");
  });
});
