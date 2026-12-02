import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ loader: vi.fn() }));

// The catalog model's default loader goes through lspApi; mock the module so
// tests control what a (re)load returns, exactly like SettingsDialog's tests
// do for the theme catalog.
vi.mock("../../../../../utils/lspApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../utils/lspApi")>();
  return {
    ...actual,
    fetchLspServers: (opts?: { signal?: AbortSignal }) => h.loader(opts),
  };
});

import {
  __resetLspCatalogForTests,
  lspCatalogModel,
} from "../../../../../models/LspCatalogModel";
import {
  __resetDirtySourcesForTests,
  dirtySections,
} from "../../../../../settings/dirty";
import {
  __resetLspEnablementForTests,
  isLspEnabled,
  setLspEnabled,
} from "../../../../../settings/lspEnablement";
import type { LspServer } from "../../../../../utils/lspApi";
import { LspSection } from "../LspSection";

function deferred<T>() {
  const box: { resolve: (value: T) => void } = { resolve: () => undefined };
  const promise = new Promise<T>((resolve) => {
    box.resolve = resolve;
  });
  return { promise, resolve: (value: T) => box.resolve(value) };
}

const rust: LspServer = {
  id: "rust-analyzer",
  name: "Rust",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: null,
  detected: "/usr/local/bin/rust-analyzer",
};

const pyright: LspServer = {
  id: "pyright",
  name: "Pyright",
  languages: { py: "python", pyi: "python" },
  initializationOptions: null,
  install: {
    command: "npm i -g pyright",
    docsUrl: "https://example.test/pyright",
  },
  detected: null,
};

const rows = () =>
  document.querySelectorAll('[data-testid^="lsp-row-"]').length;

beforeEach(() => {
  window.localStorage.clear();
  __resetLspEnablementForTests();
  __resetLspCatalogForTests();
  __resetDirtySourcesForTests();
  h.loader.mockReset();
});

afterEach(() => {
  cleanup();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
  __resetDirtySourcesForTests();
  window.localStorage.clear();
});

describe("LspSection", () => {
  it("refetches the catalog on every open and renders read-only rows", async () => {
    h.loader.mockResolvedValueOnce([rust, pyright]);
    const { unmount } = render(<LspSection />);
    expect(h.loader).toHaveBeenCalledTimes(1);

    // Detected server: the row shows the resolved path.
    expect(await screen.findByText("Rust")).toBeTruthy();
    expect(screen.getByTestId("lsp-status-rust-analyzer").textContent).toBe(
      "/usr/local/bin/rust-analyzer",
    );
    // Covered extensions, including every extension of a multi-extension map.
    expect(screen.getByTestId("lsp-row-rust-analyzer").textContent).toContain(
      ".rs",
    );
    expect(screen.getByTestId("lsp-row-pyright").textContent).toContain(
      ".py, .pyi",
    );

    // Missing server: not-found status plus the install command and docs.
    expect(screen.getByTestId("lsp-status-pyright").textContent).toBe(
      "not found on PATH",
    );
    expect(screen.getByText(/npm i -g pyright/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Documentation" }).getAttribute("href"),
    ).toBe("https://example.test/pyright");
    // The detected server has no install hint.
    expect(
      screen.getByTestId("lsp-row-rust-analyzer").querySelector("a"),
    ).toBeNull();

    // Reopening refetches: fresh detection per open.
    unmount();
    h.loader.mockResolvedValueOnce([]);
    render(<LspSection />);
    expect(h.loader).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId("lsp-empty")).toBeTruthy();
  });

  it("shows checking… on the stale rows while a refetch is in flight", async () => {
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");
    expect(screen.getByTestId("lsp-status-rust-analyzer").textContent).toBe(
      "/usr/local/bin/rust-analyzer",
    );

    const next = deferred<LspServer[]>();
    h.loader.mockResolvedValueOnce(next.promise);
    act(() => {
      void lspCatalogModel.refresh();
    });
    // The previous catalog keeps the rows up; statuses say they are rechecked.
    expect(screen.getByTestId("lsp-status-rust-analyzer").textContent).toBe(
      "checking…",
    );
    expect(screen.getByText("Rust")).toBeTruthy();

    const moved = { ...rust, detected: "/opt/homebrew/bin/rust-analyzer" };
    await act(async () => {
      next.resolve([moved]);
    });
    expect(screen.getByTestId("lsp-status-rust-analyzer").textContent).toBe(
      "/opt/homebrew/bin/rust-analyzer",
    );
  });

  it("explains an empty registry without rendering rows", async () => {
    h.loader.mockResolvedValueOnce([]);
    render(<LspSection />);

    expect(await screen.findByTestId("lsp-empty")).toBeTruthy();
    expect(screen.getByTestId("lsp-empty").textContent).toContain(
      "No language servers are configured",
    );
    expect(rows()).toBe(0);
  });

  it("degrades gracefully when the catalog fetch fails, and retries", async () => {
    h.loader.mockRejectedValueOnce(new Error("catalog offline"));
    render(<LspSection />);

    expect(
      await screen.findByText(/language-server catalog could not be loaded/i),
    ).toBeTruthy();
    // The failure is explained; no rows and no empty-registry claim.
    expect(rows()).toBe(0);
    expect(screen.queryByTestId("lsp-empty")).toBeNull();

    h.loader.mockResolvedValueOnce([rust]);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Rust")).toBeTruthy();
    expect(
      screen.queryByText(/language-server catalog could not be loaded/i),
    ).toBeNull();
  });

  it("applies the enable switch immediately and persists it for the device", async () => {
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");

    const toggle = screen.getByRole("switch", { name: "Enable Rust" });
    // Detected and untouched: enabled by default.
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    expect(isLspEnabled("rust-analyzer")).toBe(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(window.localStorage.getItem("ttyd-lsp-enabled")).toBe(
      '{"v":1,"data":{"rust-analyzer":false}}',
    );

    // The stored preference is what a fresh render reads.
    cleanup();
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");
    expect(
      screen
        .getByRole("switch", { name: "Enable Rust" })
        .getAttribute("aria-checked"),
    ).toBe("false");

    fireEvent.click(screen.getByRole("switch", { name: "Enable Rust" }));
    expect(isLspEnabled("rust-analyzer")).toBe(true);
  });

  it("keeps an undetected server's switch off and disabled", async () => {
    h.loader.mockResolvedValueOnce([rust, pyright]);
    render(<LspSection />);
    await screen.findByText("Rust");

    const off = screen.getByRole("switch", { name: "Enable Pyright" });
    expect(off.getAttribute("aria-checked")).toBe("false");
    expect(off.getAttribute("aria-disabled")).toBe("true");
    // The status line explains why, and the switch points at it.
    expect(
      screen.getByText("Stays off until the server is detected."),
    ).toBeTruthy();
    expect(off.getAttribute("aria-describedby")).toBe("lsp-status-pyright");
    // The store keeps its default (no override was written).
    expect(isLspEnabled("pyright")).toBe(true);
    expect(window.localStorage.getItem("ttyd-lsp-enabled")).toBeNull();

    // The detected server is unaffected: on and interactive.
    const on = screen.getByRole("switch", { name: "Enable Rust" });
    expect(on.getAttribute("aria-checked")).toBe("true");
    expect(on.getAttribute("aria-disabled")).not.toBe("true");
    expect(on.getAttribute("aria-describedby")).toBeNull();
  });

  it("re-enables the switch when a refresh detects the server", async () => {
    h.loader.mockResolvedValueOnce([pyright]);
    render(<LspSection />);
    await screen.findByText("Pyright");
    const toggle = screen.getByRole("switch", { name: "Enable Pyright" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");

    const next = deferred<LspServer[]>();
    h.loader.mockResolvedValueOnce(next.promise);
    act(() => {
      void lspCatalogModel.refresh();
    });
    // Stale row while checking: still off and disabled, no flicker on.
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      next.resolve([{ ...pyright, detected: "/usr/local/bin/pyright" }]);
    });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.getAttribute("aria-disabled")).not.toBe("true");
    // Default-on comes from the store default, not a written override.
    expect(window.localStorage.getItem("ttyd-lsp-enabled")).toBeNull();
    expect(
      screen.queryByText("Stays off until the server is detected."),
    ).toBeNull();
  });

  it("turns a stored-enabled server off when detection is lost, keeping the preference", async () => {
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");
    fireEvent.click(screen.getByRole("switch", { name: "Enable Rust" }));
    expect(isLspEnabled("rust-analyzer")).toBe(false);

    h.loader.mockResolvedValueOnce([{ ...rust, detected: null }]);
    await act(async () => {
      await lspCatalogModel.refresh();
    });
    const toggle = screen.getByRole("switch", { name: "Enable Rust" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    // The stored override survives the detection loss untouched.
    expect(window.localStorage.getItem("ttyd-lsp-enabled")).toBe(
      '{"v":1,"data":{"rust-analyzer":false}}',
    );

    // Re-detection restores the stored preference (still off), now editable.
    h.loader.mockResolvedValueOnce([rust]);
    await act(async () => {
      await lspCatalogModel.refresh();
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("the reset control only exists to restore the enabled defaults", async () => {
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");

    const reset = screen.getByRole("button", {
      name: "Reset LSP settings",
    }) as HTMLButtonElement;
    // Nothing overridden yet: the reset is inert.
    expect(reset.disabled).toBe(true);

    act(() => {
      setLspEnabled("rust-analyzer", false);
    });
    expect(reset.disabled).toBe(false);
    expect(
      screen
        .getByRole("switch", { name: "Enable Rust" })
        .getAttribute("aria-checked"),
    ).toBe("false");

    fireEvent.click(reset);
    expect(isLspEnabled("rust-analyzer")).toBe(true);
    expect(
      screen
        .getByRole("switch", { name: "Enable Rust" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(window.localStorage.getItem("ttyd-lsp-enabled")).toBe(
      '{"v":1,"data":{}}',
    );
    expect(reset.disabled).toBe(true);
  });

  it("never registers a dirty guard: every change applies immediately", async () => {
    h.loader.mockResolvedValueOnce([rust]);
    render(<LspSection />);
    await screen.findByText("Rust");

    // The catalog is read-only and the switch persists on change, so the
    // section has no draft the dialog's unsaved-changes guard should protect.
    fireEvent.click(screen.getByRole("switch", { name: "Enable Rust" }));
    expect(dirtySections()).toEqual([]);
  });

  it("offers no create, edit, or delete affordance", async () => {
    h.loader.mockResolvedValueOnce([rust, pyright]);
    render(<LspSection />);
    await screen.findByText("Rust");

    // Read-only rows: no text inputs and no selects.
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    // The only button is the section reset; the switches are role="switch".
    const buttons = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
    expect(buttons).toEqual(["Reset LSP settings"]);
    for (const label of buttons) {
      expect(label).not.toMatch(/add|edit|remove|delete|new/i);
    }
  });
});
