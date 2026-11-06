/**
 * SettingsDialog RTL tests (UIUX.md §5.9, §5.9.1, §7.9).
 *
 * The dialog is the ONE legitimate modal: notebook configuration lives in it
 * and nowhere on the document surface. These tests pin the draft-then-commit
 * contract (local edits, one setConfig on Save, Cancel/Esc discard with a
 * single in-dialog confirmation), the effective-vs-default marking, the
 * engine registry select, the key-reference-only secret discipline, the
 * persisted theme commit (class + config), and focus restoration to the gear.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import type { NotebookConfigState } from "../../src/models/NotebookModel";
import { NotebookModel } from "../../src/models/NotebookModel";
import { NotebookDocument } from "../../src/views/NotebookView";
import { setTheme } from "../../src/views/theme";

const ENGINES = ["dsh-headless", "claude-code", "codex-json"];

function renderNotebook(options?: {
  initialConfig?: Partial<NotebookConfigState>;
  engines?: string[];
}) {
  const model = new NotebookModel({
    initialConfig: { engine: "dsh-headless", ...options?.initialConfig },
    engines: options?.engines ?? ENGINES,
  });
  const setConfigSpy = vi.spyOn(model, "setConfig");
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
  });
  const utils = render(
    <NotebookContextProvider controller={controller}>
      <NotebookDocument />
    </NotebookContextProvider>,
  );
  return { model, controller, setConfigSpy, ...utils };
}

async function openSettings(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Open settings" }));
  return screen.findByRole("dialog", { name: "Notebook settings" });
}

async function expectDialogClosed(): Promise<void> {
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Notebook settings" }),
    ).toBeNull(),
  );
}

beforeEach(() => {
  document.documentElement.classList.remove("dark");
  setTheme("light");
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.classList.remove("dark");
  setTheme("light");
});

describe("SettingsDialog — draft-then-commit (§5.9)", () => {
  it("keeps edits in a local draft until Save and reports unsaved state", async () => {
    const user = userEvent.setup();
    const { model, setConfigSpy } = renderNotebook();
    const dialog = await openSettings(user);

    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(within(dialog).getByText("No unsaved changes")).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");

    // Nothing reached the notebook yet.
    expect(setConfigSpy).not.toHaveBeenCalled();
    expect(model.getSnapshot().config.model).toBe("");
    expect(within(dialog).getByText("Unsaved changes")).toBeInTheDocument();
    expect(save).toBeEnabled();
  });

  it("Save commits ONE setConfig with exactly the changed fields", async () => {
    const user = userEvent.setup();
    const { model, setConfigSpy } = renderNotebook({
      initialConfig: { cwd: "/workspace/old" },
    });
    const dialog = await openSettings(user);

    // AGENT tab (default): engine / model / key reference / workspace root.
    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");
    await user.type(within(dialog).getByLabelText("key reference"), "deepseek");
    await user.clear(within(dialog).getByLabelText("workspace directory"));
    await user.type(
      within(dialog).getByLabelText("workspace directory"),
      "/workspace/new",
    );
    // CONTEXT tab: the shared context block.
    await user.click(within(dialog).getByRole("tab", { name: "CONTEXT" }));
    await user.type(
      within(dialog).getByLabelText("context block"),
      "Answer in terse bullets.",
    );
    // Appearance tab: the theme control.
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await user.click(within(dialog).getByRole("button", { name: "Dark" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(setConfigSpy).toHaveBeenCalledTimes(1);
    expect(setConfigSpy).toHaveBeenCalledWith({
      model: "qwen3.8-max",
      keyRef: "deepseek",
      cwd: "/workspace/new",
      contextBlock: "Answer in terse bullets.",
      theme: "dark",
    });
    await expectDialogClosed();

    const config = model.getSnapshot().config;
    expect(config.model).toBe("qwen3.8-max");
    expect(config.keyRef).toBe("deepseek");
    expect(config.cwd).toBe("/workspace/new");
    expect(config.contextBlock).toBe("Answer in terse bullets.");
    expect(config.theme).toBe("dark");
  });

  it("Cancel discards the draft (after the single in-dialog confirmation)", async () => {
    const user = userEvent.setup();
    const { model, setConfigSpy } = renderNotebook();
    const dialog = await openSettings(user);

    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    // Confirmation lives inside the dialog, never a browser confirm.
    const confirm = within(dialog).getByRole("group", {
      name: "Discard changes?",
    });
    expect(within(confirm).getByText("Discard changes?")).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Discard" }));

    await expectDialogClosed();
    expect(setConfigSpy).not.toHaveBeenCalled();
    expect(model.getSnapshot().config.model).toBe("");
  });

  it("Escape discards the draft through the same confirmation", async () => {
    const user = userEvent.setup();
    const { model, setConfigSpy } = renderNotebook();
    const dialog = await openSettings(user);

    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");
    await user.keyboard("{Escape}");

    const confirm = await within(dialog).findByRole("group", {
      name: "Discard changes?",
    });
    await user.click(within(confirm).getByRole("button", { name: "Discard" }));

    await expectDialogClosed();
    expect(setConfigSpy).not.toHaveBeenCalled();
    expect(model.getSnapshot().config.model).toBe("");
  });

  it("asks once when closing with unsaved edits; Keep editing returns to the form", async () => {
    const user = userEvent.setup();
    const { model, setConfigSpy } = renderNotebook();
    const dialog = await openSettings(user);

    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");
    await user.keyboard("{Escape}");

    const confirm = await within(dialog).findByRole("group", {
      name: "Discard changes?",
    });
    expect(
      within(dialog).getAllByRole("group", { name: "Discard changes?" }),
    ).toHaveLength(1);
    await user.click(
      within(confirm).getByRole("button", { name: "Keep editing" }),
    );

    // Back on the form: the draft is intact and the dialog is still open.
    expect(
      screen.getByRole("dialog", { name: "Notebook settings" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("group", { name: "Discard changes?" }),
    ).toBeNull();
    expect(
      (within(dialog).getByLabelText("model") as HTMLInputElement).value,
    ).toBe("qwen3.8-max");
    expect(setConfigSpy).not.toHaveBeenCalled();
    expect(model.getSnapshot().config.model).toBe("");

    // A second close attempt asks again (once per attempt), then discards.
    await user.keyboard("{Escape}");
    const again = await within(dialog).findByRole("group", {
      name: "Discard changes?",
    });
    await user.click(within(again).getByRole("button", { name: "Discard" }));
    await expectDialogClosed();
    expect(setConfigSpy).not.toHaveBeenCalled();
  });
});

describe("SettingsDialog — fields, marking, secret discipline", () => {
  it("groups the fields into AGENT / CONTEXT / Appearance tabs, one panel at a time", async () => {
    const user = userEvent.setup();
    renderNotebook();
    const dialog = await openSettings(user);

    const tabs = within(dialog).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "AGENT",
      "CONTEXT",
      "Appearance",
    ]);
    // AGENT is the default panel; the other groups' fields are not mounted.
    expect(within(dialog).getByLabelText("engine")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("model")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("key reference")).toBeInTheDocument();
    expect(
      within(dialog).getByLabelText("workspace directory"),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("context block")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Dark" })).toBeNull();

    await user.click(within(dialog).getByRole("tab", { name: "CONTEXT" }));
    expect(within(dialog).getByLabelText("context block")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("engine")).toBeNull();

    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    expect(
      within(dialog).getByRole("button", { name: "Dark" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("engine")).toBeNull();
  });

  it("lists the server registry engines in a select showing the effective value", async () => {
    const user = userEvent.setup();
    renderNotebook({ engines: ["dsh-headless", "claude-code", "codex-json"] });
    const dialog = await openSettings(user);

    const select = within(dialog).getByLabelText("engine") as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("dsh-headless");
    expect(Array.from(select.options).map((option) => option.value)).toEqual([
      "dsh-headless",
      "claude-code",
      "codex-json",
    ]);
    expect(
      within(dialog).getByText(
        "Notebook default; per-cell overrides live in the cell header.",
      ),
    ).toBeInTheDocument();
  });

  it("marks explicit values as set and inherited values as default", async () => {
    const user = userEvent.setup();
    renderNotebook({ initialConfig: { keyRef: "deepseek" } });
    const dialog = await openSettings(user);

    const states = Array.from(
      dialog.querySelectorAll<HTMLElement>(".xk-settings-chip"),
    ).map((chip) => chip.dataset.state);
    expect(states).toContain("set"); // key reference is explicit
    expect(states).toContain("default"); // model / workspace / context / theme inherit
  });

  it("shows the key-reference helper and never a secret input", async () => {
    const user = userEvent.setup();
    renderNotebook({ initialConfig: { keyRef: "deepseek" } });
    const dialog = await openSettings(user);

    expect(
      within(dialog).getByText(
        "Resolved server-side; never leaves the server.",
      ),
    ).toBeInTheDocument();
    const keyRef = within(dialog).getByLabelText(
      "key reference",
    ) as HTMLInputElement;
    expect(keyRef.type).toBe("text");
    expect(keyRef.value).toBe("deepseek"); // the LABEL, not key material

    // THE secret discipline: no password/secret/api-key surface anywhere.
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    expect(dialog.querySelector('textarea[type="password"]')).toBeNull();
    expect(within(dialog).queryByLabelText(/secret/i)).toBeNull();
    expect(within(dialog).queryByLabelText(/api key/i)).toBeNull();
    for (const input of Array.from(
      dialog.querySelectorAll<HTMLInputElement>("input"),
    )) {
      expect(input.type).toBe("text");
    }
  });

  it("applies the chosen theme on Save only (document class + config.theme)", async () => {
    const user = userEvent.setup();
    const { model } = renderNotebook();
    const dialog = await openSettings(user);

    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await user.click(within(dialog).getByRole("button", { name: "Dark" }));
    // Draft only: the document does not theme until Save.
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(model.getSnapshot().config.theme).toBe("");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectDialogClosed();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(model.getSnapshot().config.theme).toBe("dark");
  });
});

describe("SettingsDialog — focus (§7.9)", () => {
  it("focuses the first field on open and returns focus to the gear on close", async () => {
    const user = userEvent.setup();
    renderNotebook();
    const settingsButton = screen.getByRole("button", {
      name: "Open settings",
    });

    await user.click(settingsButton);
    const dialog = await screen.findByRole("dialog", {
      name: "Notebook settings",
    });
    await waitFor(() =>
      expect(within(dialog).getByLabelText("engine")).toHaveFocus(),
    );

    await user.keyboard("{Escape}"); // no edits → closes immediately
    await expectDialogClosed();
    await waitFor(() => expect(settingsButton).toHaveFocus());
  });

  it("returns to the form after Keep editing", async () => {
    const user = userEvent.setup();
    renderNotebook();
    const dialog = await openSettings(user);
    await user.type(within(dialog).getByLabelText("model"), "qwen3.8-max");
    await user.keyboard("{Escape}");
    const confirm = await within(dialog).findByRole("group", {
      name: "Discard changes?",
    });
    await user.click(
      within(confirm).getByRole("button", { name: "Keep editing" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByLabelText("engine")).toHaveFocus(),
    );
  });
});

describe("AppHeader — theme chrome (§5.9.1)", () => {
  it("applies the persisted notebook theme on mount", async () => {
    renderNotebook({ initialConfig: { theme: "dark" } });
    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(true),
    );
  });

  it("toggles the shared theme store from the header button", async () => {
    const user = userEvent.setup();
    renderNotebook();

    await user.click(
      screen.getByRole("button", { name: "Switch to dark mode" }),
    );
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Switch to light mode" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Switch to light mode" }),
    );
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(
      screen.getByRole("button", { name: "Switch to dark mode" }),
    ).toBeInTheDocument();
  });
});
