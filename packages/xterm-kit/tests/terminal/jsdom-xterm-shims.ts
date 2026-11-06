/**
 * jsdom shims for xterm.js (WP3). vitest.setup.ts is outside the xterm-cell
 * task's scope, so the shims xterm needs live here as a SIDE-EFFECT module:
 * import it FIRST in a test file (ESM evaluates imports in order) and it
 * lands before @xterm/xterm's module-load 2d-context probe.
 *
 *  - matchMedia: jsdom ships none; xterm's CoreBrowserService queries it for
 *    dppx resolution changes once a DPR listener attaches.
 *  - canvas 2d: jsdom canvases have no real context; xterm's DOM renderer
 *    WidthCache only needs `font` + `measureText().width` (per-glyph width
 *    cache), so the stub answers exactly that slice with a plausible 8px
 *    monospace cell.
 */
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  const mediaQueryList = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  Object.defineProperty(window, "matchMedia", { value: mediaQueryList, writable: true, configurable: true });
}

if (typeof HTMLCanvasElement !== "undefined") {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    value: function (this: HTMLCanvasElement, contextId: string): unknown {
      if (contextId !== "2d") return null;
      return {
        canvas: this,
        font: "",
        measureText: (text: string) => ({ width: 8 * text.length }),
      };
    },
    writable: true,
    configurable: true,
  });
}
