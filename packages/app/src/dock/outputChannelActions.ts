type Listener = (name: string) => void;

const listeners = new Set<Listener>();
/** A request no mounted panel has taken yet: the panel a request opens mounts
 * after the request was made. */
let pending: string | null = null;

/**
 * Ask the output panel to show one channel by name — the relay owns the
 * channel ids, so a name is what the app can address. A mounted panel takes
 * the request at once; otherwise it waits for the next panel to mount.
 */
export function requestOutputChannel(name: string): void {
  if (listeners.size === 0) {
    pending = name;
    return;
  }
  for (const listener of [...listeners]) listener(name);
}

export function onOutputChannelRequest(listener: Listener): () => void {
  listeners.add(listener);
  if (pending !== null) {
    const name = pending;
    pending = null;
    listener(name);
  }
  return () => listeners.delete(listener);
}
