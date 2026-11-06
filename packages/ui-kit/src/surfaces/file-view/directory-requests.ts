// derived from: openchamber/packages/ui/src/components/views/files/directoryRequests.ts @ 2b94db847
// Coalesces directory reads and rejects completions superseded by refresh or
// scope changes. Ported verbatim: the class performs no I/O — the caller's load
// function does, and the caller decides whether to use this to dedupe it.
/** Coalesces directory reads and rejects completions superseded by refresh or scope changes. */
export class DirectoryRequests {
  private pending = new Map<string, Promise<void>>();

  has(path: string): boolean {
    return this.pending.has(path);
  }

  clear(): void {
    this.pending.clear();
  }

  run(path: string, load: (isCurrent: () => boolean) => Promise<void>, force = false): Promise<void> {
    const existing = this.pending.get(path);
    if (existing && !force) return existing;
    const isCurrent = (): boolean => this.pending.get(path) === promise;
    const promise: Promise<void> = Promise.resolve().then(() => isCurrent() ? load(isCurrent) : undefined).finally(() => {
      if (isCurrent()) this.pending.delete(path);
    });
    this.pending.set(path, promise);
    return promise;
  }
}
