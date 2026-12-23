import { act, cleanup, render } from "@testing-library/react";
import { Icon } from "@ttyx/ui-kit";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  __installProductIconThemesForTests,
  __resetProductIconThemesForTests,
} from "../models/ProductIconThemeModel";
import { ProductIconThemeDriver } from "../ProductIconThemeDriver";
import { setProductIconTheme } from "../theme";
import type { ProductIconThemeRecord } from "../utils/themeApi";

const FONT_STYLE_ID = "ttyx-product-icon-theme-fonts";

const CARBON: ProductIconThemeRecord = {
  id: "icons-carbon",
  name: "Carbon Icons",
  fonts: [
    {
      family: "ttyx-product-icon-carbon-0",
      sources: [
        {
          url: "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.woff",
          format: "woff",
        },
      ],
      weight: "normal",
      style: "normal",
    },
  ],
  glyphs: {
    files: {
      character: "\ue010",
      fontFamily: "ttyx-product-icon-carbon-0",
      fontWeight: "600",
      fontStyle: "normal",
    },
    "list-tree": {
      character: "\ue011",
      fontFamily: "ttyx-product-icon-carbon-0",
      fontWeight: "normal",
      fontStyle: "italic",
    },
  },
};

beforeEach(() => {
  __resetProductIconThemesForTests();
  setProductIconTheme("default");
});

afterEach(() => {
  cleanup();
  __resetProductIconThemesForTests();
  setProductIconTheme("default");
  document.getElementById(FONT_STYLE_ID)?.remove();
});

describe("ProductIconThemeDriver", () => {
  test("injects the loaded themes' @font-face rules and removes them on unmount", () => {
    act(() => {
      __installProductIconThemesForTests([CARBON]);
    });
    const view = render(
      <ProductIconThemeDriver>
        <span>content</span>
      </ProductIconThemeDriver>,
    );

    const style = document.getElementById(FONT_STYLE_ID);
    expect(style).not.toBeNull();
    expect(style?.textContent).toBe(
      '@font-face{font-family:"ttyx-product-icon-carbon-0";src:url("/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.woff") format("woff");font-weight:normal;font-style:normal;font-display:block;}',
    );
    expect(view.getByText("content")).toBeTruthy();

    view.unmount();
    expect(document.getElementById(FONT_STYLE_ID)).toBeNull();
  });

  test("keeps sprite icons while the default product icon theme is selected", () => {
    act(() => {
      __installProductIconThemesForTests([CARBON]);
    });
    render(
      <ProductIconThemeDriver>
        <Icon name="file-list-3" data-testid="icon" />
      </ProductIconThemeDriver>,
    );

    expect(document.getElementById(FONT_STYLE_ID)).not.toBeNull();
    const svg = document.querySelector("svg[data-testid='icon']")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.querySelector("use")?.getAttribute("href")).toBe(
      "#kit-file-list-3",
    );
    expect(svg.querySelector("text")).toBeNull();
  });

  test("resolves mapped and explicit codicons and falls back for missing glyphs", () => {
    act(() => {
      __installProductIconThemesForTests([CARBON]);
      setProductIconTheme("icons-carbon");
    });
    render(
      <ProductIconThemeDriver>
        <Icon name="file-list-3" data-testid="mapped" />
        <Icon
          name="file-list-3"
          codicon="list-tree"
          data-testid="explicit-wins"
        />
        <Icon name="markdown" codicon="files" data-testid="explicit-unmapped" />
        <Icon name="check" data-testid="fallback" />
        <Icon codicon="files" data-testid="codicon-only" />
      </ProductIconThemeDriver>,
    );

    const mapped = document.querySelector("svg[data-testid='mapped']")!;
    expect(mapped.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(mapped.querySelector("text")?.textContent).toBe("\ue010");
    expect(mapped.querySelector("text")?.getAttribute("font-family")).toBe(
      "ttyx-product-icon-carbon-0",
    );
    expect(mapped.querySelector("text")?.getAttribute("font-weight")).toBe(
      "600",
    );

    const explicitWins = document.querySelector(
      "svg[data-testid='explicit-wins']",
    )!;
    expect(explicitWins.querySelector("text")?.textContent).toBe("\ue011");
    expect(explicitWins.querySelector("text")?.getAttribute("font-style")).toBe(
      "italic",
    );

    const explicitUnmapped = document.querySelector(
      "svg[data-testid='explicit-unmapped']",
    )!;
    expect(explicitUnmapped.querySelector("text")?.textContent).toBe("\ue010");

    const fallback = document.querySelector("svg[data-testid='fallback']")!;
    expect(fallback.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(fallback.querySelector("use")?.getAttribute("href")).toBe(
      "#kit-check",
    );
    expect(fallback.querySelector("text")).toBeNull();

    const codiconOnly = document.querySelector(
      "svg[data-testid='codicon-only']",
    )!;
    expect(codiconOnly.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(codiconOnly.querySelector("text")?.textContent).toBe("\ue010");
  });

  test("re-resolves when the selection changes back to default", () => {
    act(() => {
      __installProductIconThemesForTests([CARBON]);
      setProductIconTheme("icons-carbon");
    });
    render(
      <ProductIconThemeDriver>
        <Icon name="file-list-3" data-testid="icon" />
      </ProductIconThemeDriver>,
    );
    expect(
      document.querySelector("svg[data-testid='icon'] text")?.textContent,
    ).toBe("\ue010");

    act(() => {
      setProductIconTheme("default");
    });
    const svg = document.querySelector("svg[data-testid='icon']")!;
    expect(svg.querySelector("text")).toBeNull();
    expect(svg.querySelector("use")?.getAttribute("href")).toBe(
      "#kit-file-list-3",
    );
  });
});
