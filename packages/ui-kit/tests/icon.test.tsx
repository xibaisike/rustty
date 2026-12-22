// Icon sprite behaviour (openspec/changes/add-ui-kit task 3.2; spec:
// "Icon Sprite System"). Sprite injection is module state, so every test
// re-imports a fresh copy of the module graph.
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SPRITE_ID = "ttyx-ui-kit-icon-sprite";

type IconModule = typeof import("../src/icon/Icon");
type SpriteModule = typeof import("../src/icon/sprite");
type ProductIconsModule = typeof import("../src/icon/productIcons");

async function freshIcon(): Promise<{
  Icon: IconModule["Icon"];
  sprite: SpriteModule["iconSpriteData"];
  ProductIconProvider: ProductIconsModule["ProductIconProvider"];
}> {
  vi.resetModules();
  const [mod, spriteMod, productIcons] = await Promise.all([
    import("../src/icon/Icon"),
    import("../src/icon/sprite"),
    import("../src/icon/productIcons"),
  ]);
  return {
    Icon: mod.Icon,
    sprite: spriteMod.iconSpriteData,
    ProductIconProvider: productIcons.ProductIconProvider,
  };
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("Icon sprite injection", () => {
  it("injects the sprite exactly once on first mount", async () => {
    const { Icon, sprite } = await freshIcon();

    render(<Icon name="check" data-testid="first" />);

    const sprites = document.querySelectorAll(`#${SPRITE_ID}`);
    expect(sprites).toHaveLength(1);
    expect(sprites[0]!.getAttribute("aria-hidden")).toBe("true");
    expect(sprites[0]!.children).toHaveLength(Object.keys(sprite).length);

    const svg = document.querySelector("svg[data-testid='first']")!;
    expect(svg.querySelector("use")!.getAttribute("href")).toBe("#kit-check");
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.classList.contains("remixicon")).toBe(true);
  });

  it("reuses the injected sprite for every later mount", async () => {
    const { Icon } = await freshIcon();

    const first = render(<Icon name="check" />);
    first.unmount();
    const second = render(<Icon name="close" />);
    render(<Icon name="search" />);

    expect(document.querySelectorAll(`#${SPRITE_ID}`)).toHaveLength(1);
    expect(second.container.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-close",
    );
  });

  it("appends a symbol when the sprite was injected before the glyph existed", async () => {
    const { Icon } = await freshIcon();

    // Simulate a sprite injected by an earlier module graph: present, but
    // missing the glyph a newly generated icon just added.
    const stub = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    stub.id = SPRITE_ID;
    stub.innerHTML = `<symbol id="kit-check" viewBox="0 0 24 24"></symbol>`;
    document.body.appendChild(stub);

    render(<Icon name="error-warning" />);

    expect(document.querySelectorAll(`#${SPRITE_ID}`)).toHaveLength(1);
    expect(document.getElementById("kit-error-warning")).not.toBeNull();
    expect(
      document.getElementById("kit-error-warning")!.getAttribute("viewBox"),
    ).toBe("0 0 24 24");
  });

  it("marks direction-bearing icons so RTL utilities can mirror them", async () => {
    const { Icon } = await freshIcon();

    const directional = render(<Icon name="arrow-right-s" />);
    const staticIcon = render(<Icon name="close" />);

    expect(
      directional.container
        .querySelector("svg")!
        .hasAttribute("data-directional"),
    ).toBe(true);
    expect(
      staticIcon.container
        .querySelector("svg")!
        .hasAttribute("data-directional"),
    ).toBe(false);
  });

  it("keeps every sprite entry a 24x24 currentColor glyph", async () => {
    const { sprite } = await freshIcon();
    const entries = Object.entries(sprite);

    expect(entries.length).toBeGreaterThan(0);
    for (const [name, content] of entries) {
      expect(content, name).toMatch(/fill="currentColor"/);
      expect(content, name).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});

describe("Icon product glyphs", () => {
  it("draws a resolver's glyph with its font instead of the sprite", async () => {
    const { Icon, ProductIconProvider } = await freshIcon();
    const resolver = vi.fn((name: string | undefined, codicon?: string) => ({
      character: "\ue000",
      fontFamily: `family-${name}-${codicon}`,
      fontWeight: "600",
      fontStyle: "italic",
    }));

    render(
      <ProductIconProvider resolver={resolver}>
        <Icon name="file-list-3" codicon="files" data-testid="product" />
      </ProductIconProvider>,
    );

    expect(resolver).toHaveBeenCalledWith("file-list-3", "files");
    const svg = document.querySelector("svg[data-testid='product']")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(svg.querySelector("use")).toBeNull();
    expect(svg.querySelector("text")?.textContent).toBe("\ue000");
    const text = svg.querySelector("text")!;
    expect(text.getAttribute("font-family")).toBe("family-file-list-3-files");
    expect(text.getAttribute("font-weight")).toBe("600");
    expect(text.getAttribute("font-style")).toBe("italic");
    expect(text.getAttribute("fill")).toBe("currentColor");
    expect(text.getAttribute("font-size")).toBe("16");
    expect(text.getAttribute("x")).toBe("8");
    expect(text.getAttribute("y")).toBe("8");
    // A product glyph alone does not need the kit sprite injected.
    expect(document.querySelector(`#${SPRITE_ID}`)).toBeNull();
  });

  it("falls back to the sprite when the resolver returns null", async () => {
    const { Icon, ProductIconProvider } = await freshIcon();
    const resolver = vi.fn(() => null);

    render(
      <ProductIconProvider resolver={resolver}>
        <Icon name="check" codicon="pass" data-testid="fallback" />
      </ProductIconProvider>,
    );

    expect(resolver).toHaveBeenCalledWith("check", "pass");
    const svg = document.querySelector("svg[data-testid='fallback']")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.querySelector("use")!.getAttribute("href")).toBe("#kit-check");
    expect(svg.querySelector("text")).toBeNull();
  });

  it("draws a product glyph from a codicon alone and renders nothing without one", async () => {
    const { Icon, ProductIconProvider } = await freshIcon();
    const resolver = vi.fn((name: string | undefined, codicon?: string) =>
      codicon === "symbol-constructor"
        ? {
            character: "\ue002",
            fontFamily: `family-${name ?? "none"}-${codicon}`,
          }
        : null,
    );

    render(
      <ProductIconProvider resolver={resolver}>
        <Icon codicon="symbol-constructor" data-testid="codicon-only" />
      </ProductIconProvider>,
    );

    expect(resolver).toHaveBeenCalledWith(undefined, "symbol-constructor");
    const svg = document.querySelector("svg[data-testid='codicon-only']")!;
    expect(svg.querySelector("text")?.textContent).toBe("\ue002");
    expect(svg.querySelector("text")?.getAttribute("font-family")).toBe(
      "family-none-symbol-constructor",
    );

    const bare = render(<Icon codicon="symbol-constructor" />);
    expect(bare.container.innerHTML).toBe("");
  });

  it("keeps directional marking for product glyphs", async () => {
    const { Icon, ProductIconProvider } = await freshIcon();

    render(
      <ProductIconProvider
        resolver={() => ({
          character: "\ue001",
          fontFamily: "family",
        })}
      >
        <Icon name="arrow-right-s" data-testid="directional" />
      </ProductIconProvider>,
    );

    expect(
      document
        .querySelector("svg[data-testid='directional']")!
        .hasAttribute("data-directional"),
    ).toBe(true);
  });
});
