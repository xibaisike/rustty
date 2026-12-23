// Node 24+ ships a `localStorage` global of its own, and vitest refuses to
// copy jsdom's implementation over it (the key already exists on the
// global). Without `--localstorage-file` Node's getter warns and yields
// undefined, so every storage-backed store in the app sees no storage at
// all. Restore jsdom's implementation on the global.
const jsdomWindow = (
  globalThis as unknown as { jsdom?: { window?: Window } }
).jsdom?.window;
if (jsdomWindow) {
  Object.defineProperty(globalThis, "localStorage", {
    value: jsdomWindow.localStorage,
    configurable: true,
    writable: true,
  });
}

export {};
