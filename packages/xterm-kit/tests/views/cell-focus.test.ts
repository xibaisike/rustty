/**
 * Pure DOM helpers behind the new-cell reveal+focus (UIUX.md §2.3).
 *
 * Kept out of RTL on purpose (like prompt-refs): the per-kind focus target,
 * the output-block exclusion and the reduced-motion gate are the load-bearing
 * rules; pinning them as plain functions makes a failure name the rule, not a
 * component tree.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cellSectionSelector,
  prefersReducedMotion,
  revealNewCell,
} from "../../src/views/cellFocus";

/** One root element into document.body; returns it. */
function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  const root = document.body.firstElementChild;
  if (!(root instanceof HTMLElement))
    throw new Error("fixture must render exactly one element");
  return root;
}

/** window.matchMedia stub (jsdom ships none) answering `matches` for any query. */
function stubMatchMedia(matches: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    value: (query: string) => ({ matches, media: query }),
    writable: true,
    configurable: true,
  });
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "matchMedia");
});

describe("cellSectionSelector", () => {
  it("matches the cell card but never its run-output block (same data-cell-id)", () => {
    mount(`
      <div>
        <section data-cell-id="c1" id="cell-c1"></section>
        <section data-cell-id="c1" data-output-block="true" id="cell-output-c1"></section>
      </div>`);
    const found = document.querySelector(cellSectionSelector("c1"));
    expect(found?.id).toBe("cell-c1");
  });
});

describe("prefersReducedMotion", () => {
  it("is defensive: no matchMedia (jsdom) means no reduction", () => {
    expect(prefersReducedMotion()).toBe(false);
    stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("revealNewCell", () => {
  it("focuses the prompt textarea of a chat cell without the browser's own scroll", () => {
    const section = mount(
      `<section data-cell-id="c1"><textarea aria-label="prompt c1"></textarea><button>Run</button></section>`,
    );
    const textarea = section.querySelector("textarea")!;
    const focusSpy = vi.spyOn(textarea, "focus");
    revealNewCell(section, "agent");
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(textarea);
  });

  it("focuses the markdown source editor of a text cell", () => {
    const section = mount(
      `<section data-cell-id="c1"><textarea aria-label="markdown source"></textarea></section>`,
    );
    revealNewCell(section, "markdown");
    expect(document.activeElement).toBe(section.querySelector("textarea"));
  });

  it("focuses xterm's keyboard-sink textarea for a terminal cell", () => {
    const section = mount(
      `<section data-cell-id="c1"><div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div></section>`,
    );
    revealNewCell(section, "xterm");
    expect(document.activeElement).toBe(
      section.querySelector(".xterm-helper-textarea"),
    );
  });

  it("never focuses the gutter chrome: a card without its input just reveals", () => {
    const section = mount(
      `<section data-cell-id="c1"><button>Edit</button></section>`,
    );
    const scrollSpy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    revealNewCell(section, "markdown");
    expect(document.activeElement).not.toBe(section.querySelector("button"));
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("reveals nearest+smooth by default and instantly under reduced motion", () => {
    const scrollSpy = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const section = mount(
      `<section data-cell-id="c1"><textarea></textarea></section>`,
    );

    revealNewCell(section, "agent");
    expect(scrollSpy).toHaveBeenLastCalledWith({
      behavior: "smooth",
      block: "nearest",
    });

    stubMatchMedia(true);
    revealNewCell(section, "agent");
    expect(scrollSpy).toHaveBeenLastCalledWith({
      behavior: "auto",
      block: "nearest",
    });
  });
});
