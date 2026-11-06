import { describe, test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Navigator } from "../Navigator";
import type { NavigatorState } from "../xterm/addons/osc777";

/**
 * Verify that Navigator icons render through the @ttyx/ui-kit sprite
 * (SVGs with class "remixicon" referencing `<use href="#kit-*">` symbols).
 */

function makeState(entries: NavigatorState["entries"]): NavigatorState {
  return { entries, activeId: entries[0]?.id ?? -1 };
}

describe("Navigator icons", () => {
  test("SessionStart entry renders the kit user glyph", () => {
    const state = makeState([
      { id: 1, index: 1, line: 10, event: "SessionStart", sessionId: "s1" },
    ]);

    const html = renderToStaticMarkup(
      <Navigator state={state} onSelect={() => {}} />,
    );

    // Should contain the kit sprite's user glyph (not a hand-drawn SVG)
    expect(html).toContain('href="#kit-user"');
  });

  test("UserPromptSubmit entry renders the kit chat glyph", () => {
    const state = makeState([
      { id: 2, index: 1, line: 20, event: "UserPromptSubmit", sessionId: "s1" },
    ]);

    const html = renderToStaticMarkup(
      <Navigator state={state} onSelect={() => {}} />,
    );

    // Should contain the kit sprite's chat glyph (not a hand-drawn SVG)
    expect(html).toContain('href="#kit-chat-3"');
  });

  test("all Navigator icons use the kit sprite (no inline SVG paths)", () => {
    const state = makeState([
      { id: 1, index: 1, line: 10, event: "SessionStart", sessionId: "s1" },
      { id: 2, index: 2, line: 20, event: "UserPromptSubmit", sessionId: "s1" },
    ]);

    const html = renderToStaticMarkup(
      <Navigator state={state} onSelect={() => {}} />,
    );

    // All SVGs reference sprite symbols — no raw <path d="M12 12c2.21..."> style paths
    expect(html).not.toContain("M12 12c2.21");
    expect(html).not.toContain("M20 2H4c-1.1");

    // All icons carry the kit sprite's class
    const remixiconCount = (html.match(/class="remixicon/g) ?? []).length;
    expect(remixiconCount).toBe(2);
  });
});
