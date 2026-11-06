/**
 * Shared persistence for the Settings dialog's per-device preference stores
 * (design D2). Each store keeps one localStorage key holding a versioned JSON
 * payload, validates the whole payload on read, and falls back to its
 * documented defaults on any problem — an absent key, unparseable JSON, a
 * mismatched version, or a shape the store's parser rejects.
 *
 * Writes notify subscribers synchronously so open surfaces and the shell key
 * handler observe a change without a reload. `set` treats the store's value as
 * immutable: callers replace arrays/maps instead of mutating them, and a
 * reference-equal value is a no-op (no write, no notification).
 */

export interface PersistedStoreOptions<T> {
  /** localStorage key, e.g. `ttyd-hotkeys`. */
  key: string;
  /** Payload version; a different stored version is treated as corrupt. */
  version: number;
  /** Fresh defaults on every call, so callers cannot share a mutable object. */
  defaults: () => T;
  /** Validate an untrusted payload; null means "fall back to defaults". */
  parse: (value: unknown) => T | null;
}

export interface PersistedStore<T> {
  readonly key: string;
  get(): T;
  set(next: T): void;
  subscribe(listener: () => void): () => void;
}

interface Envelope {
  v: number;
  data: unknown;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Private browsing or a blocked storage partition: session defaults.
    return null;
  }
}

function write(key: string, payload: Envelope): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Storage unavailable or full: the change still applies for this session.
  }
}

export function createPersistedStore<T>(
  options: PersistedStoreOptions<T>,
): PersistedStore<T> {
  const listeners = new Set<() => void>();
  let state = load();

  function load(): T {
    const raw = read(options.key);
    if (raw === null) return options.defaults();
    try {
      const parsed = JSON.parse(raw) as Partial<Envelope> | null;
      if (!parsed || parsed.v !== options.version) return options.defaults();
      return options.parse(parsed.data) ?? options.defaults();
    } catch {
      return options.defaults();
    }
  }

  return {
    key: options.key,
    get: () => state,
    set(next) {
      if (Object.is(next, state)) return;
      state = next;
      write(options.key, { v: options.version, data: next });
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
