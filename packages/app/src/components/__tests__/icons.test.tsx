import { describe, test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionsIcon, SessionStartIcon, UserPromptIcon } from "../icons";

/**
 * All canonical icons render through the @ttyx/ui-kit sprite: an SVG with
 * class "remixicon" referencing a typed `<use href="#kit-<glyph>">` symbol.
 */

describe("SessionsIcon", () => {
  test("renders the kit file-list-3 glyph", () => {
    const html = renderToStaticMarkup(<SessionsIcon />);
    expect(html).toContain('class="remixicon');
    expect(html).toContain('href="#kit-file-list-3"');
  });

  test("accepts custom size", () => {
    const html = renderToStaticMarkup(<SessionsIcon size={32} />);
    expect(html).toContain('width="32"');
    expect(html).toContain('height="32"');
  });
});

describe("SessionStartIcon", () => {
  test("renders the kit user glyph", () => {
    const html = renderToStaticMarkup(<SessionStartIcon />);
    expect(html).toContain('class="remixicon');
    expect(html).toContain('href="#kit-user"');
  });

  test("defaults to size 14", () => {
    const html = renderToStaticMarkup(<SessionStartIcon />);
    expect(html).toContain('width="14"');
    expect(html).toContain('height="14"');
  });
});

describe("UserPromptIcon", () => {
  test("renders the kit chat-3 glyph", () => {
    const html = renderToStaticMarkup(<UserPromptIcon />);
    expect(html).toContain('class="remixicon');
    expect(html).toContain('href="#kit-chat-3"');
  });

  test("defaults to size 14", () => {
    const html = renderToStaticMarkup(<UserPromptIcon />);
    expect(html).toContain('width="14"');
    expect(html).toContain('height="14"');
  });
});
