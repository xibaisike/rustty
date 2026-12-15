import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  commands: [] as Array<{ id: string; extensionId?: string }>,
  listeners: new Set<() => void>(),
  execute: vi.fn<(id: string, args?: readonly unknown[]) => Promise<unknown>>(),
  toastError: vi.fn(),
}));

vi.mock("../../lsp/lspSessionManager", () => ({
  lspSessionManager: {
    extensionCommands: () => h.commands,
    subscribeSessions: (listener: () => void) => {
      h.listeners.add(listener);
      return () => h.listeners.delete(listener);
    },
    executeExtensionCommand: h.execute,
  },
}));

vi.mock("@ttyx/ui-kit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ttyx/ui-kit")>();
  return { ...actual, toast: { error: h.toastError } };
});

import {
  __resetExtensionCommandsForTests,
  syncExtensionCommands,
} from "../extensionCommands";
import {
  __resetCommandsForTests,
  listCommands,
  matchCommands,
} from "../registry";

/** What a session publish looks like to the bridge: new list, then notify. */
function publish(commands: Array<{ id: string; extensionId?: string }>) {
  h.commands = commands;
  for (const listener of [...h.listeners]) listener();
}

const byId = (id: string) => {
  const command = listCommands().find((entry) => entry.id === id);
  if (!command) throw new Error(`missing command "${id}"`);
  return command;
};

beforeEach(() => {
  __resetCommandsForTests();
  __resetExtensionCommandsForTests();
  h.commands = [];
  h.listeners.clear();
  h.execute.mockReset();
  h.toastError.mockReset();
  h.execute.mockResolvedValue(null);
});

afterEach(() => {
  __resetExtensionCommandsForTests();
  __resetCommandsForTests();
});

describe("extension commands in the palette registry", () => {
  test("a registered command joins the registry and a dropped one leaves", () => {
    syncExtensionCommands();
    expect(matchCommands("")).toHaveLength(4);

    publish([{ id: "rust-analyzer.ssr" }, { id: "rust-analyzer.viewHir" }]);
    expect(matchCommands("")).toHaveLength(6);
    expect(matchCommands("ssr").map((command) => command.id)).toEqual([
      "rust-analyzer.ssr",
    ]);

    publish([{ id: "rust-analyzer.viewHir" }]);
    expect(
      listCommands().some((entry) => entry.id === "rust-analyzer.ssr"),
    ).toBe(false);
    expect(
      listCommands().some((entry) => entry.id === "rust-analyzer.viewHir"),
    ).toBe(true);
  });

  test("running a palette entry executes it in the session that registered it", async () => {
    syncExtensionCommands();
    publish([{ id: "rust-analyzer.ssr" }]);

    byId("rust-analyzer.ssr").run();
    await vi.waitFor(() => expect(h.execute).toHaveBeenCalledTimes(1));
    expect(h.execute).toHaveBeenCalledWith("rust-analyzer.ssr");
    expect(h.toastError).not.toHaveBeenCalled();
  });

  test("a failed execution surfaces through the toast surface", async () => {
    h.execute.mockRejectedValue(new Error("the command blew up"));
    syncExtensionCommands();
    publish([{ id: "rust-analyzer.ssr" }]);

    byId("rust-analyzer.ssr").run();
    await vi.waitFor(() => expect(h.toastError).toHaveBeenCalledTimes(1));
    expect(h.toastError).toHaveBeenCalledWith(
      'Command "rust-analyzer.ssr" failed',
      { description: "the command blew up" },
    );
  });

  test("an id the registry already holds is never taken over or removed", () => {
    syncExtensionCommands();
    publish([{ id: "settings.open" }]);

    expect(
      listCommands().filter((entry) => entry.id === "settings.open"),
    ).toHaveLength(1);
    publish([]);
    expect(listCommands().some((entry) => entry.id === "settings.open")).toBe(
      true,
    );
  });

  test("re-syncing replaces the previous subscription without duplicating", () => {
    syncExtensionCommands();
    publish([{ id: "rust-analyzer.ssr" }]);
    syncExtensionCommands();

    expect(h.listeners.size).toBe(1);
    expect(
      listCommands().filter((entry) => entry.id === "rust-analyzer.ssr"),
    ).toHaveLength(1);

    // Only the current subscription mirrors; the released one is gone.
    publish([]);
    expect(
      listCommands().some((entry) => entry.id === "rust-analyzer.ssr"),
    ).toBe(false);
  });
});
