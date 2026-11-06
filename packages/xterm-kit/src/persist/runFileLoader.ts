/**
 * Run-file loader (change add-notebook-run-history, task 4.1, design D2).
 *
 * Loads a recorded run's raw event file for replay: resolves the
 * document-relative history entry against the notebook's location, then
 * reads it through the FileStorage port —
 *  - files within the server's text limit come back in one `readText`,
 *  - a structured `payload_too_large` answer falls back to PAGED byte-range
 *    reads (`readRange`, 1 MiB pages by default), delivering each page
 *    through `onChunk` as it arrives so large replays progress incrementally
 *    instead of blocking on the whole file.
 *
 * A missing file surfaces as FileStorageError code `not_found` (the same
 * shape the HTTP binding produces), so callers have exactly one error form
 * to map into the entry-unavailable state.
 */
import { resolveRunEntryPath } from "./docCodec";
import { FileStorageError, type FileStorage } from "./fileStorage";

/** Default range page for the too-large fallback: 1 MiB. */
export const DEFAULT_RUN_PAGE_BYTES = 1024 * 1024;

export interface LoadRunFileOptions {
  storage: FileStorage;
  /** Files-API-relative notebook document path (anchors the entry path). */
  docPath: string;
  /** Range page size for the paged fallback; default 1 MiB. */
  pageBytes?: number;
  /**
   * Progressive delivery: invoked with each byte chunk IN ORDER as it
   * arrives (the whole file at once on the text path, page by page on the
   * ranged path). May be async — paging waits for it.
   */
  onChunk?: (chunk: Uint8Array) => void | Promise<void>;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Load the run file named by a document-relative history entry path.
 * Resolves to the FULL bytes (callers cache them); `onChunk` streams the
 * same bytes progressively. Throws FileStorageError (`not_found`,
 * `payload_too_large` only when even ranges fail, transport codes, ...).
 */
export async function loadRunFile(entryPath: string, options: LoadRunFileOptions): Promise<Uint8Array> {
  const { storage, docPath } = options;
  const storagePath = resolveRunEntryPath(docPath, entryPath);
  const pageBytes =
    options.pageBytes !== undefined && options.pageBytes > 0 ? options.pageBytes : DEFAULT_RUN_PAGE_BYTES;

  let text: string;
  try {
    const read = await storage.readText(storagePath);
    if (read === null) {
      throw new FileStorageError("not_found", `No such file: ${storagePath}`, { path: storagePath });
    }
    text = read.content;
  } catch (error) {
    if (!(error instanceof FileStorageError && error.code === "payload_too_large")) throw error;
    // Paged fallback (design D2): ranged GETs around the text size limit.
    const chunks: Uint8Array[] = [];
    let offset = 0;
    for (;;) {
      const page = await storage.readRange(storagePath, offset, pageBytes);
      if (page.length === 0) break;
      chunks.push(page);
      offset += page.length;
      await options.onChunk?.(page);
      if (page.length < pageBytes) break; // short page = EOF
    }
    return concatBytes(chunks);
  }

  const bytes = new TextEncoder().encode(text);
  await options.onChunk?.(bytes);
  return bytes;
}
