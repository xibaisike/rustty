/**
 * The dialog's unsaved-changes seam (task 1.4).
 *
 * Sections own their drafts, and the dialog owns navigation, so a section that
 * buffers edits registers a source here while it is mounted. Before the dialog
 * changes sections or closes, it asks every registered source that is dirty:
 * confirm discards, cancel keeps the dialog (and the draft) where it was.
 *
 * Registration is keyed by section id so a section cannot accidentally guard
 * another one, and the set is tiny (at most one entry per section), which is
 * why a plain Map is enough.
 */

export interface DirtySource {
  /** True while this section holds edits that would be lost. */
  isDirty: () => boolean;
  /** Throw the draft away (called only after the user confirms). */
  discard: () => void;
}

const sources = new Map<string, DirtySource>();

/** Register a section's guard; returns the unregister function. */
export function registerDirtySource(
  section: string,
  source: DirtySource,
): () => void {
  sources.set(section, source);
  return () => {
    if (sources.get(section) === source) sources.delete(section);
  };
}

export function dirtySections(): string[] {
  return [...sources.entries()]
    .filter(([, source]) => source.isDirty())
    .map(([section]) => section);
}

export function isDirty(section: string): boolean {
  return sources.get(section)?.isDirty() ?? false;
}

export function isAnyDirty(): boolean {
  return dirtySections().length > 0;
}

/** Discard every dirty draft (after confirmation). */
export function discardDirty(sections: readonly string[]): void {
  for (const section of sections) sources.get(section)?.discard();
}

/** Test seam: forget every registration. */
export function __resetDirtySourcesForTests(): void {
  sources.clear();
}
