// Icon sprite behaviour (openspec/changes/add-ui-kit task 3.2; spec:
// "Icon Sprite System"). Sprite injection is module state, so every test
// re-imports a fresh copy of the module graph.
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SPRITE_ID = "ttyx-ui-kit-icon-sprite";

type IconModule = typeof import("../src/icon/Icon");
type SpriteModule = typeof import("../src/icon/sprite");

async function freshIcon(): Promise<{ Icon: IconModule["Icon"]; sprite: SpriteModule["iconSpriteData"] }> {
  vi.resetModules();
  const [mod, spriteMod] = await Promise.all([import("../src/icon/Icon"), import("../src/icon/sprite")]);
  return { Icon: mod.Icon, sprite: spriteMod.iconSpriteData };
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
    expect(second.container.querySelector("use")!.getAttribute("href")).toBe("#kit-close");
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
    expect(document.getElementById("kit-error-warning")!.getAttribute("viewBox")).toBe("0 0 24 24");
  });

  it("marks direction-bearing icons so RTL utilities can mirror them", async () => {
    const { Icon } = await freshIcon();

    const directional = render(<Icon name="arrow-right-s" />);
    const staticIcon = render(<Icon name="close" />);

    expect(directional.container.querySelector("svg")!.hasAttribute("data-directional")).toBe(true);
    expect(staticIcon.container.querySelector("svg")!.hasAttribute("data-directional")).toBe(false);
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
