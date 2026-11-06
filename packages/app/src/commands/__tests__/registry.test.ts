import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { onSidebarPanelRequest } from "../../dock/sidebarActions";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
} from "../../dock/surface/SidebarRegistry";
import {
  __resetSearchModeForTests,
  consumePendingSearchMode,
} from "../../files/searchIntents";
import { subscribeSettingsOpen } from "../../settings/settingsIntents";
import {
  __resetCommandsForTests,
  listCommands,
  matchCommands,
  registerCommand,
} from "../registry";

const byTitle = (title: string) => {
  const command = listCommands().find((entry) => entry.title === title);
  if (!command) throw new Error(`missing seeded command "${title}"`);
  return command;
};

beforeEach(() => {
  __resetCommandsForTests();
  __resetSearchModeForTests();
  resetSidebarRegistry();
});

afterEach(() => {
  __resetSearchModeForTests();
  resetSidebarRegistry();
});

describe("command registry seeds (5.1)", () => {
  test("seeds the search and navigation commands on module init", () => {
    expect(listCommands().map((command) => command.title)).toEqual([
      "Find in Files",
      "Find Files by Name",
      "Files",
      "Settings",
    ]);
  });

  test("Find in Files requests the search panel's content mode", () => {
    byTitle("Find in Files").run();
    expect(consumePendingSearchMode()).toBe("content");
  });

  test("Find Files by Name requests the search panel's filename mode", () => {
    byTitle("Find Files by Name").run();
    expect(consumePendingSearchMode()).toBe("filename");
  });

  test("Files activates the files panel on the right rail", () => {
    registerSidebarPanel({
      id: "files",
      icon: null,
      label: "files",
      content: () => null,
    });
    const requests: Array<{ side: string; panelId: string }> = [];
    const off = onSidebarPanelRequest((request) => requests.push(request));
    try {
      byTitle("Files").run();
    } finally {
      off();
    }
    expect(requests).toEqual([{ side: "right", panelId: "files" }]);
  });

  test("Settings requests the settings dialog to open", () => {
    const onOpen = vi.fn();
    const off = subscribeSettingsOpen(onOpen);
    try {
      byTitle("Settings").run();
    } finally {
      off();
    }
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe("command registry registration", () => {
  test("a new command with a unique id joins the registry", () => {
    registerCommand({ id: "git.status", title: "Git Status", run: () => {} });
    expect(listCommands().some((command) => command.id === "git.status")).toBe(
      true,
    );
  });

  test("a duplicate id is refused with a console.warn; the first wins", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = vi.fn();
      const second = vi.fn();
      registerCommand({ id: "dup", title: "First", run: first });
      registerCommand({ id: "dup", title: "Second", run: second });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('"dup"');
      expect(
        listCommands().filter((command) => command.id === "dup"),
      ).toHaveLength(1);
      byTitle("First").run();
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test("__resetCommandsForTests drops test registrations and re-seeds", () => {
    registerCommand({ id: "extra", title: "Extra", run: () => {} });
    expect(listCommands().some((command) => command.id === "extra")).toBe(true);

    __resetCommandsForTests();

    expect(listCommands().map((command) => command.id)).toEqual([
      "search.content",
      "search.filename",
      "sidebar.files",
      "settings.open",
    ]);
  });
});

describe("command-mode title matching", () => {
  test("matches titles case-insensitively by substring", () => {
    const matches = matchCommands("find").map((command) => command.title);
    expect(matches).toEqual(["Find in Files", "Find Files by Name"]);
    expect(matchCommands("FIND IN").map((command) => command.title)).toEqual([
      "Find in Files",
    ]);
  });

  test("a partial needle lists the search commands (the >find scenario)", () => {
    // The spec's ">sea" illustration keyed off titles containing "Search";
    // the seeded titles use "Find", so the working substring is "find" —
    // the substring matching contract itself is what matters.
    const matches = matchCommands("fin").map((command) => command.id);
    expect(matches).toEqual(["search.content", "search.filename"]);
  });

  test("a bare > (empty needle) lists every command", () => {
    expect(matchCommands("")).toHaveLength(listCommands().length);
    expect(matchCommands("   ")).toHaveLength(listCommands().length);
  });

  test("no match yields an empty list", () => {
    expect(matchCommands("zzz-no-such-command")).toEqual([]);
  });
});
