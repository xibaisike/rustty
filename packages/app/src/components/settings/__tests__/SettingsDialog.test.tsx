import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ catalogLoader: vi.fn(), lspLoader: vi.fn() }));

// The catalog model's default loader goes through themeApi; mock the module
// so tests control what a (re)load returns.
vi.mock("../../../utils/themeApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/themeApi")>();
  return {
    ...actual,
    fetchThemeCatalogPayload: (opts?: { signal?: AbortSignal }) =>
      h.catalogLoader(opts),
  };
});

// The LSP catalog model's default loader; the LSP section refetches on open.
vi.mock("../../../utils/lspApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../utils/lspApi")>();
  return {
    ...actual,
    fetchLspServers: (opts?: { signal?: AbortSignal }) => h.lspLoader(opts),
  };
});

import {
  __installExtensionIconThemesForTests,
  __resetExtensionIconThemesForTests,
} from "../../../models/ExtensionIconThemeModel";
import { __resetLspCatalogForTests } from "../../../models/LspCatalogModel";
import {
  __installProductIconThemesForTests,
  __resetProductIconThemesForTests,
} from "../../../models/ProductIconThemeModel";
import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
  themeCatalogModel,
} from "../../../models/ThemeCatalogModel";
import {
  __resetDirtySourcesForTests,
  registerDirtySource,
} from "../../../settings/dirty";
import { testThemeCatalog } from "../../../testkit/themeCatalog";
import {
  getAppearance,
  setIconTheme,
  setMode,
  setProductIconTheme,
  setTheme,
} from "../../../theme";
import { SettingsDialog } from "../SettingsDialog";

beforeEach(() => {
  window.localStorage.clear();
  h.catalogLoader.mockReset();
  h.catalogLoader.mockResolvedValue(testThemeCatalog());
  h.lspLoader.mockReset();
  h.lspLoader.mockResolvedValue([]);
  __installThemeCatalogForTests(testThemeCatalog());
  __resetExtensionIconThemesForTests();
  __resetProductIconThemesForTests();
  // Known selection defaults regardless of test order.
  setMode("system");
  setTheme("terax-default");
  setIconTheme("webstorm");
  setProductIconTheme("default");
});

afterEach(() => {
  cleanup();
  __resetDirtySourcesForTests();
  __resetThemeCatalogForTests();
  __resetExtensionIconThemesForTests();
  __resetProductIconThemesForTests();
  __resetLspCatalogForTests();
  window.localStorage.clear();
});

function Harness() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open settings
      </button>
      <SettingsDialog
        open={open}
        onOpenChange={setOpen}
        finalFocus={triggerRef}
      />
    </>
  );
}

async function openDialog() {
  render(<Harness />);
  const trigger = screen.getByRole("button", { name: "Open settings" });
  trigger.focus();
  fireEvent.click(trigger);
  await screen.findByRole("dialog");
  return trigger;
}

describe("SettingsDialog sections", () => {
  it("registers all sections with the first active", async () => {
    await openDialog();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "General",
      "Appearance",
      "Features",
      "Server",
      "Hotkeys",
      "Files",
      "LSP",
      "Extensions",
    ]);
    expect(
      screen
        .getByRole("tab", { name: "Appearance" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.getByRole("tab", { name: "Features" }).getAttribute("tabindex"),
    ).toBe("-1");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
      "settings-tab-appearance",
    );
  });

  it("opens the Server section", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("tab", { name: "Server" }));
    expect(screen.getByTestId("settings-server")).toBeTruthy();
    // A browser-served page does not own the server process.
    expect(screen.getByTestId("server-status").textContent).toContain(
      "manage it",
    );
  });

  it("moves selection and focus with the arrow keys", async () => {
    await openDialog();
    const appearance = screen.getByRole("tab", { name: "Appearance" });
    appearance.focus();

    fireEvent.keyDown(appearance, { key: "ArrowRight" });
    const features = screen.getByRole("tab", { name: "Features" });
    expect(features.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(features);

    fireEvent.keyDown(features, { key: "ArrowLeft" });
    expect(appearance.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(appearance);

    fireEvent.keyDown(appearance, { key: "End" });
    const last = screen.getByRole("tab", { name: "Extensions" });
    expect(last.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(last, { key: "Home" });
    const first = screen.getByRole("tab", { name: "General" });
    expect(first.getAttribute("aria-selected")).toBe("true");
  });

  it("opens the General section", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    expect(screen.getByTestId("settings-general")).toBeTruthy();
    // Only the active section's panel is mounted.
    expect(screen.queryByTestId("settings-appearance")).toBeNull();
  });

  it("mounts the LSP panel only while its tab is active, refetching on return", async () => {
    await openDialog();

    fireEvent.click(screen.getByRole("tab", { name: "LSP" }));
    await screen.findByTestId("settings-lsp");
    // Opening the section refetches detection status (one loader call).
    await waitFor(() => expect(h.lspLoader).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("lsp-empty")).toBeTruthy();

    // Only the active section's panel is mounted: switching away unmounts it.
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.queryByTestId("settings-lsp")).toBeNull();

    // Returning mounts it afresh, so the open-triggered refetch runs again.
    fireEvent.click(screen.getByRole("tab", { name: "LSP" }));
    await screen.findByTestId("settings-lsp");
    await waitFor(() => expect(h.lspLoader).toHaveBeenCalledTimes(2));
  });

  it("closes on Escape and returns focus to the opener", async () => {
    const trigger = await openDialog();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe("SettingsDialog floating zone visibility", () => {
  function FloatHarness({ onChange }: { onChange: (v: boolean) => void }) {
    const [visible, setVisible] = useState(true);
    return (
      <SettingsDialog
        open
        onOpenChange={() => {}}
        initialSection="features"
        floatZone={{
          visible,
          onChange: (next) => {
            setVisible(next);
            onChange(next);
          },
        }}
      />
    );
  }

  it("shows the toggle in Features and applies a change immediately", async () => {
    const changes: boolean[] = [];
    render(<FloatHarness onChange={(v) => changes.push(v)} />);
    await screen.findByRole("dialog");

    const toggle = screen.getByRole("switch", { name: "Show floating zone" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    expect(changes).toEqual([false]);
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    expect(changes).toEqual([false, true]);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("omits the toggle when the shell does not hand the setting in", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("tab", { name: "Features" }));
    expect(
      screen.queryByRole("switch", { name: "Show floating zone" }),
    ).toBeNull();
  });
});

describe("SettingsDialog unsaved-changes guard", () => {
  it("asks before leaving a dirty section and keeps it on Keep editing", async () => {
    let dirty = true;
    const discards: number[] = [];
    registerDirtySource("agents", {
      isDirty: () => dirty,
      discard: () => {
        discards.push(1);
        dirty = false;
      },
    });
    await openDialog();

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    // The question opens over the dialog, so the sections are not reachable
    // while it is up; the Appearance panel is still the mounted one.
    expect(await screen.findByText("Discard unsaved changes?")).toBeTruthy();
    expect(
      document.querySelector('[data-testid="settings-appearance"]'),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(screen.queryByText("Discard unsaved changes?")).toBeNull(),
    );
    expect(
      document.querySelector('[data-testid="settings-appearance"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-testid="settings-files"]')).toBeNull();
    expect(discards).toHaveLength(0);

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="settings-files"]'),
      ).not.toBeNull(),
    );
    expect(discards).toHaveLength(1);
  });

  it("asks before closing with unsaved edits and keeps the draft on Keep editing", async () => {
    let dirty = true;
    const discards: number[] = [];
    registerDirtySource("agents", {
      isDirty: () => dirty,
      discard: () => {
        discards.push(1);
        dirty = false;
      },
    });
    await openDialog();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await screen.findByText("Discard unsaved changes?");
    // The settings window stays mounted under the question, drafts intact.
    expect(
      document.querySelector('[data-testid="settings-appearance"]'),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(screen.queryByText("Discard unsaved changes?")).toBeNull(),
    );
    expect(
      document.querySelector('[data-testid="settings-appearance"]'),
    ).not.toBeNull();
    expect(discards).toHaveLength(0);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(discards).toHaveLength(1);
  });

  it("leaves without asking when nothing is dirty", async () => {
    registerDirtySource("agents", {
      isDirty: () => false,
      discard: () => undefined,
    });
    await openDialog();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(
      screen.getByRole("tab", { name: "Files" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  });
});

describe("SettingsDialog theme picker", () => {
  const themeCards = () =>
    screen
      .getAllByRole("button")
      .filter((el) => el.getAttribute("aria-pressed") !== null);

  it("lists every catalog theme with an accessible selected state", async () => {
    await openDialog();
    const cards = themeCards();
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "Terax Default theme",
      "Dracula theme",
      "Catppuccin theme",
    ]);
    // The store's selection (terax-default, from beforeEach) is pressed.
    expect(
      screen
        .getByRole("button", { name: "Terax Default theme" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Dracula theme" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("paints each card as a terminal window in the active mode", async () => {
    await openDialog();
    const card = screen.getByRole("button", { name: "Catppuccin theme" });

    // The card's surfaces come from the record's light palette (mocked system).
    expect(card.style.getPropertyValue("--term-bg")).toBe("#eff1f5");
    expect(card.style.getPropertyValue("--term-ink")).toBe("#4c4f69");

    // Prompt line and ANSI chips carry the record's own ansi colors.
    const words = [
      ...card.querySelectorAll(
        ".ttyd-settings__term-line > span:not(.ttyd-settings__term-cursor)",
      ),
    ] as HTMLElement[];
    expect(words.map((word) => word.style.color)).toEqual([
      "rgb(176, 176, 2)", // ansiB green
      "rgb(176, 176, 4)", // ansiB blue
      "rgb(176, 176, 3)", // ansiB yellow
    ]);
    const chips = [
      ...card.querySelectorAll(".ttyd-settings__term-chips i"),
    ] as HTMLElement[];
    expect(chips).toHaveLength(8);
    expect(chips[0].style.background).toBe("rgb(176, 176, 0)"); // ansiB black

    // No separate swatch rows or preview blocks remain on the card.
    expect(
      card.querySelectorAll(
        ".ttyd-settings__chrome-swatches, .ttyd-settings__preview",
      ),
    ).toHaveLength(0);
  });

  it("repaints the cards when the resolved mode changes", async () => {
    await openDialog();
    const card = screen.getByRole("button", { name: "Catppuccin theme" });
    expect(card.style.getPropertyValue("--term-bg")).toBe("#eff1f5");

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(card.style.getPropertyValue("--term-bg")).toBe("#181825");
    expect(card.style.getPropertyValue("--term-ink")).toBe("#cdd6f4");
  });

  it("marks a dark-only theme as falling back to the default in light", async () => {
    await openDialog();
    const card = screen.getByRole("button", { name: "Dracula theme" });

    const comment = card.querySelector(".ttyd-settings__term-comment");
    expect(comment?.textContent).toContain("light");
    expect(comment?.textContent).toContain("falls back to Default");
    // Painted with the default theme's light terminal palette.
    expect(card.style.getPropertyValue("--term-bg")).toBe("#f8f9fa");
  });

  it("the default theme paints its own terminal palette", async () => {
    await openDialog();
    const card = screen.getByRole("button", { name: "Terax Default theme" });
    expect(card.style.getPropertyValue("--term-bg")).toBe("#f8f9fa");
    expect(card.style.getPropertyValue("--term-ink")).toBe("#20252b");
  });

  it("applies a theme immediately on selection", async () => {
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Catppuccin theme" }));

    expect(getAppearance().theme).toBe("catppuccin");
    expect(
      screen
        .getByRole("button", { name: "Catppuccin theme" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // No Save step anywhere in the Appearance panel.
    expect(
      within(screen.getByRole("tabpanel")).queryByRole("button", {
        name: /save/i,
      }),
    ).toBeNull();
  });

  it("filters themes by name or description and clearing restores the catalog", async () => {
    await openDialog();
    const filter = screen.getByLabelText("Filter themes");

    // Matches the name.
    fireEvent.change(filter, { target: { value: "dracula" } });
    expect(themeCards().map((card) => card.getAttribute("aria-label"))).toEqual(
      ["Dracula theme"],
    );

    // Matches the description ("pastel"), case-insensitively.
    fireEvent.change(filter, { target: { value: "PASTEL" } });
    expect(themeCards().map((card) => card.getAttribute("aria-label"))).toEqual(
      ["Catppuccin theme"],
    );

    // Clearing restores the full catalog.
    fireEvent.change(filter, { target: { value: "" } });
    expect(themeCards()).toHaveLength(3);
  });
});

describe("SettingsDialog icon theme picker", () => {
  const iconThemeGroup = () =>
    screen.getByRole("radiogroup", { name: "Icon theme" });

  it("renders the catalog icon themes as radios sampling real glyph assets", async () => {
    await openDialog();
    const group = iconThemeGroup();
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
      "Webstorm icon theme",
      "Symbols icon theme",
    ]);

    // The samples are the theme's own resolved assets: folder, exact-name
    // file, extension-matched file.
    const webstormSrcs = [...radios[0].querySelectorAll("img")].map((img) =>
      img.getAttribute("src"),
    );
    expect(webstormSrcs).toEqual([
      "/api/appearance/icons/webstorm/folder-src",
      "/api/appearance/icons/webstorm/package-json",
      "/api/appearance/icons/webstorm/typescript",
    ]);
    // The outline theme has no src rule: folder default, file default, ts.
    const symbolsSrcs = [...radios[1].querySelectorAll("img")].map((img) =>
      img.getAttribute("src"),
    );
    expect(symbolsSrcs).toEqual([
      "/api/appearance/icons/symbols/folder-o",
      "/api/appearance/icons/symbols/file-o",
      "/api/appearance/icons/symbols/ts-o",
    ]);
  });

  it("applies a selection immediately and moves aria-checked", async () => {
    await openDialog();
    const group = iconThemeGroup();
    const webstorm = within(group).getByRole("radio", {
      name: "Webstorm icon theme",
    });
    const symbols = within(group).getByRole("radio", {
      name: "Symbols icon theme",
    });

    expect(webstorm.getAttribute("aria-checked")).toBe("true");
    expect(symbols.getAttribute("aria-checked")).toBe("false");

    // A single click applies — no Save step anywhere in the Appearance panel.
    fireEvent.click(symbols);
    expect(symbols.getAttribute("aria-checked")).toBe("true");
    expect(webstorm.getAttribute("aria-checked")).toBe("false");
    expect(getAppearance().iconTheme).toBe("symbols");
    expect(
      within(screen.getByRole("tabpanel")).queryByRole("button", {
        name: /save/i,
      }),
    ).toBeNull();
  });

  it("lists an extension's icon theme with its resource glyphs and selects it", async () => {
    const base = "/api/vscode/ext/$GLOBAL/catppuccin-icons/dist/mocha/icons";
    __installExtensionIconThemesForTests([
      {
        id: "catppuccin-mocha",
        name: "Catppuccin Mocha",
        glyphs: {
          folder: {
            asset: "folder.svg",
            url: `${base}/folder.svg`,
          },
          file: { asset: "file.svg", url: `${base}/file.svg` },
          ts: { asset: "ts.svg", url: `${base}/ts.svg` },
        },
        defaults: {
          file: "file",
          folder: "folder",
          folderExpanded: null,
          rootFolder: null,
          rootFolderExpanded: null,
        },
        fileNames: {},
        fileExtensions: { ts: "ts" },
        folderNames: {},
        folderNamesExpanded: {},
      },
    ]);

    await openDialog();
    const group = iconThemeGroup();
    const labels = within(group)
      .getAllByRole("radio")
      .map((radio) => radio.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Webstorm icon theme",
      "Symbols icon theme",
      "Catppuccin Mocha icon theme",
    ]);

    const catppuccin = within(group).getByRole("radio", {
      name: "Catppuccin Mocha icon theme",
    });
    expect(
      [...catppuccin.querySelectorAll("img")].map((img) =>
        img.getAttribute("src"),
      ),
    ).toEqual([`${base}/folder.svg`, `${base}/file.svg`, `${base}/ts.svg`]);

    fireEvent.click(catppuccin);
    expect(catppuccin.getAttribute("aria-checked")).toBe("true");
    expect(getAppearance().iconTheme).toBe("catppuccin-mocha");
  });
});

describe("SettingsDialog product icon theme picker", () => {
  const productTheme = {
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
        character: "\ue000",
        fontFamily: "ttyx-product-icon-carbon-0",
        fontWeight: "600",
        fontStyle: "italic",
      },
      account: {
        character: "\ue001",
        fontFamily: "ttyx-product-icon-carbon-0",
        fontWeight: "normal",
        fontStyle: "normal",
      },
      unseen: {
        character: "\ue002",
        fontFamily: "ttyx-product-icon-carbon-0",
        fontWeight: "normal",
        fontStyle: "normal",
      },
    },
  };

  it("hides the group until an extension contributes a product icon theme", async () => {
    await openDialog();
    expect(
      screen.queryByRole("radiogroup", { name: "Product icon theme" }),
    ).toBeNull();
  });

  it("lists the default and extension themes with their glyph samples", async () => {
    __installProductIconThemesForTests([productTheme]);
    await openDialog();

    const group = screen.getByRole("radiogroup", {
      name: "Product icon theme",
    });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
      "Default product icon theme",
      "Carbon Icons product icon theme",
    ]);
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
    expect(radios[1]!.getAttribute("aria-checked")).toBe("false");

    const defaultUses = [...radios[0]!.querySelectorAll("svg use")].map((use) =>
      use.getAttribute("href"),
    );
    expect(defaultUses).toEqual([
      "#kit-node-tree",
      "#kit-search",
      "#kit-git-branch",
      "#kit-terminal-box",
      "#kit-user",
    ]);

    const glyphs = [
      ...radios[1]!.querySelectorAll(".ttyd-settings__product-icon-glyph"),
    ] as HTMLElement[];
    expect(glyphs.map((glyph) => glyph.textContent)).toEqual([
      "\ue000",
      "\ue001",
    ]);
    expect(glyphs[0]!.style.fontFamily).toContain("ttyx-product-icon-carbon-0");
    expect(glyphs[0]!.style.fontWeight).toBe("600");
    expect(glyphs[0]!.style.fontStyle).toBe("italic");
  });

  it("applies a product icon theme immediately and switches back to default", async () => {
    __installProductIconThemesForTests([productTheme]);
    await openDialog();
    const group = screen.getByRole("radiogroup", {
      name: "Product icon theme",
    });
    const fallback = within(group).getByRole("radio", {
      name: "Default product icon theme",
    });
    const carbon = within(group).getByRole("radio", {
      name: "Carbon Icons product icon theme",
    });

    fireEvent.click(carbon);
    expect(carbon.getAttribute("aria-checked")).toBe("true");
    expect(fallback.getAttribute("aria-checked")).toBe("false");
    expect(getAppearance().productIconTheme).toBe("icons-carbon");

    fireEvent.click(fallback);
    expect(fallback.getAttribute("aria-checked")).toBe("true");
    expect(getAppearance().productIconTheme).toBe("default");
  });
});

describe("SettingsDialog catalog-unavailable state", () => {
  async function makeUnavailable() {
    h.catalogLoader.mockRejectedValue(new Error("catalog offline"));
    await themeCatalogModel.retry();
    expect(themeCatalogModel.getSnapshot().status).toBe("unavailable");
  }

  it("says the catalog could not be loaded and offers a retry control", async () => {
    await makeUnavailable();
    await openDialog();

    await screen.findByText(/theme catalog could not be loaded/i);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    // The Mode group still works; only the catalog lists are degraded.
    expect(
      screen.getByRole("radiogroup", { name: "Appearance mode" }),
    ).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "Icon theme" })).toBeNull();
  });

  it("recovers in place after a successful retry, applying the stored selection", async () => {
    await makeUnavailable();
    setTheme("dracula");
    await openDialog();
    await screen.findByText(/theme catalog could not be loaded/i);

    h.catalogLoader.mockResolvedValue(testThemeCatalog());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    // The card's Retry shares the model's in-flight load; join it inside act.
    await act(async () => {
      await themeCatalogModel.retry();
    });

    // The catalog lists render without a reload, with the stored selection.
    await screen.findByRole("button", { name: "Dracula theme" });
    expect(
      screen
        .getByRole("button", { name: "Dracula theme" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Icon theme" })).toBeTruthy();
  });
});
