import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vitest";
import type { IconThemeRecord } from "../../../utils/themeApi";
import {
  fileGlyphNode,
  folderGlyphNode,
  glyphSelector,
  ThemeIconImage,
} from "../ThemeIconImage";

afterEach(cleanup);

const extensionTheme: IconThemeRecord = {
  id: "catppuccin-mocha",
  name: "Catppuccin Mocha",
  glyphs: {
    file: {
      asset: "file.svg",
      url: "/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/file.svg",
    },
    typescript: {
      asset: "typescript.svg",
      url: "/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/typescript.svg",
    },
    folder: {
      asset: "folder.svg",
      url: "/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/folder.svg",
    },
    "folder-open": {
      asset: "folder-open.svg",
      url: "/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/folder-open.svg",
    },
  },
  defaults: {
    file: "file",
    folder: "folder",
    folderExpanded: "folder-open",
    rootFolder: null,
    rootFolderExpanded: null,
  },
  fileNames: {},
  fileExtensions: { ts: "typescript" },
  folderNames: {},
  folderNamesExpanded: {},
};

function renderedIcon(node: ReactNode): HTMLImageElement {
  const { container } = render(node);
  const image = container.querySelector("img");
  expect(image).not.toBeNull();
  return image as HTMLImageElement;
}

describe("ThemeIconImage", () => {
  test("prefers an explicit resource URL over the built-in asset route", () => {
    const explicit = renderedIcon(
      <ThemeIconImage
        themeId="catppuccin-mocha"
        glyphId="file"
        url="/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/file.svg"
      />,
    );
    expect(explicit.getAttribute("src")).toBe(
      "/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/file.svg",
    );

    cleanup();
    const builtin = renderedIcon(
      <ThemeIconImage themeId="webstorm" glyphId="file" />,
    );
    expect(builtin.getAttribute("src")).toBe(
      "/api/appearance/icons/webstorm/file",
    );
  });

  test("renders extension file and folder glyphs through their resource URLs", () => {
    expect(
      renderedIcon(fileGlyphNode(extensionTheme, "src/app.ts")).getAttribute(
        "src",
      ),
    ).toBe("/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/typescript.svg");

    cleanup();
    expect(
      renderedIcon(folderGlyphNode(extensionTheme, "src", true)).getAttribute(
        "src",
      ),
    ).toBe("/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/folder-open.svg");

    cleanup();
    expect(
      renderedIcon(glyphSelector(extensionTheme, "glyph:folder")).getAttribute(
        "src",
      ),
    ).toBe("/api/vscode/ext/$GLOBAL/icons/dist/mocha/icons/folder.svg");
  });

  test("falls back to the generic glyph when the theme has no usable glyph", () => {
    const { container } = render(fileGlyphNode(null, "src/app.ts"));
    expect(container.querySelector("img")).toBeNull();
  });
});
