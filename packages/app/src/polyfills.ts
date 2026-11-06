/**
 * Safari 14.1 surface area for the emitted `dist`. The esbuild target in
 * vite.config.ts lowers syntax only, so the runtime APIs the bundle reaches for
 * but Safari 14 lacks are filled here, before any other module evaluates.
 *
 * - structuredClone: xterm's core clones `modes` / `decPrivateModes` with it.
 * - Object.hasOwn: react-dom and @base-ui/react (`Form`).
 * - Array/String.prototype.at: app sources plus bundled libraries.
 * - requestIdleCallback: xterm's WebGL renderer calls it unguarded, and Safari
 *   has never shipped it — core-js does not polyfill it either.
 */
import "core-js/actual/structured-clone";
import "core-js/actual/object/has-own";
import "core-js/actual/array/at";
import "core-js/actual/string/at";

if (typeof globalThis.requestIdleCallback !== "function") {
  globalThis.requestIdleCallback = ((callback: IdleRequestCallback) =>
    setTimeout(
      () =>
        callback({
          didTimeout: false,
          timeRemaining: () => 50,
        }),
      1,
    )) as unknown as typeof requestIdleCallback;
  globalThis.cancelIdleCallback = ((handle: number) =>
    clearTimeout(handle)) as unknown as typeof cancelIdleCallback;
}
