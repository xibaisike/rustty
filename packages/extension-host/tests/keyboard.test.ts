import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createKeyboard,
  type HostCommands,
  type KeyResolution,
} from "../src/keyboard/index.js";
import type { HostKeyEvent } from "../src/keyboard/keys.js";

const press = (
  key: string,
  modifiers: Partial<Omit<HostKeyEvent, "key">> = {},
): HostKeyEvent => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...modifiers,
});

const extension = (keybindings: readonly unknown[]): unknown => ({
  contributes: { keybindings },
});

function stubCommands(): {
  readonly commands: HostCommands;
  readonly execute: ReturnType<typeof vi.fn>;
  readonly contextKeys: Map<string, unknown>;
} {
  const execute = vi.fn(async () => "ran");
  const contextKeys = new Map<string, unknown>();
  return {
    commands: {
      execute,
      contributed: (id) => id === "type",
      contextKeys: () => new Map(contextKeys),
    },
    execute,
    contextKeys,
  };
}

function keyboardOf(
  keybindings: readonly unknown[],
  overrides: { commandKey?: "ctrl" | "meta" } = {},
) {
  const stub = stubCommands();
  return {
    ...stub,
    keyboard: createKeyboard({
      extensions: [extension(keybindings)],
      commands: stub.commands,
      commandKey: overrides.commandKey ?? "ctrl",
    }),
  };
}

/** The command a resolution names, or the kind it resolves to otherwise. */
const named = (
  resolution: KeyResolution | null,
): { kind: string; command?: string; args?: readonly unknown[] } =>
  resolution === null
    ? { kind: "none" }
    : resolution.kind === "pending"
      ? { kind: "pending" }
      : { kind: "command", command: resolution.command, args: resolution.args };

describe("the keys the hosted extensions take", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes a key a contributed keybinding names", async () => {
    const { keyboard, execute } = keyboardOf([
      { command: "vim.j", key: "j", when: "editorTextFocus" },
    ]);

    const resolution = keyboard.resolve(press("j"), { editorTextFocus: true });
    expect(named(resolution)).toEqual({
      kind: "command",
      command: "vim.j",
      args: [],
    });
    if (resolution?.kind !== "command") throw new Error("no command");
    await resolution.execute();
    expect(execute).toHaveBeenCalledWith("vim.j", []);
  });

  it("leaves a key no keybinding names", () => {
    const { keyboard } = keyboardOf([{ command: "vim.j", key: "j" }]);

    expect(keyboard.resolve(press("k"), {})).toBeNull();
  });

  it("runs the arguments the keybinding declares", async () => {
    const { keyboard, execute } = keyboardOf([
      { command: "vim.scroll", key: "ctrl+d", args: [{ to: "halfPageDown" }] },
    ]);

    const resolution = keyboard.resolve(press("d", { ctrlKey: true }), {});
    if (resolution?.kind !== "command") throw new Error("no command");
    expect(resolution.args).toEqual([{ to: "halfPageDown" }]);
    await resolution.execute();
    expect(execute).toHaveBeenCalledWith("vim.scroll", [
      { to: "halfPageDown" },
    ]);
  });

  it("reads a when clause against the surface first, then the host's keys", () => {
    const { keyboard, contextKeys } = keyboardOf([
      { command: "vim.j", key: "j", when: "vim.mode == 'Normal'" },
    ]);
    contextKeys.set("vim.mode", "Insert");

    expect(keyboard.resolve(press("j"), {})).toBeNull();
    expect(
      named(keyboard.resolve(press("j"), { "vim.mode": "Normal" })),
    ).toEqual({ kind: "command", command: "vim.j", args: [] });

    contextKeys.set("vim.mode", "Normal");
    expect(keyboard.resolve(press("j"), {})).not.toBeNull();
  });

  it("takes no key whose when clause does not hold", () => {
    const { keyboard } = keyboardOf([
      { command: "vim.j", key: "j", when: "editorTextFocus && vim.active" },
    ]);

    expect(keyboard.resolve(press("j"), { editorTextFocus: true })).toBeNull();
    expect(
      keyboard.resolve(press("j"), {
        editorTextFocus: true,
        "vim.active": true,
      }),
    ).not.toBeNull();
  });

  it("requires every modifier a chord names and no other", () => {
    const { keyboard } = keyboardOf([{ command: "vim.j", key: "ctrl+j" }]);

    expect(keyboard.resolve(press("j"), {})).toBeNull();
    expect(keyboard.resolve(press("j", { ctrlKey: true }), {})).not.toBeNull();
    expect(
      keyboard.resolve(press("j", { ctrlKey: true, shiftKey: true }), {}),
    ).toBeNull();
  });

  it("matches the character a key produces, and the keys a chord names", () => {
    const { keyboard } = keyboardOf([
      { command: "vim.J", key: "shift+j" },
      { command: "vim.escape", key: "escape" },
      { command: "vim.plus", key: "ctrl++" },
    ]);

    expect(keyboard.resolve(press("J", { shiftKey: true }), {})).not.toBeNull();
    expect(keyboard.resolve(press("Escape"), {})).not.toBeNull();
    expect(keyboard.resolve(press("+", { ctrlKey: true }), {})).not.toBeNull();
  });

  it("reads cmd as the platform's command key", () => {
    const keybindings = [{ command: "vim.save", key: "cmd+s" }];

    const ctrl = keyboardOf(keybindings, { commandKey: "ctrl" });
    expect(
      ctrl.keyboard.resolve(press("s", { ctrlKey: true }), {}),
    ).not.toBeNull();
    expect(ctrl.keyboard.resolve(press("s", { metaKey: true }), {})).toBeNull();

    const meta = keyboardOf(keybindings, { commandKey: "meta" });
    expect(
      meta.keyboard.resolve(press("s", { metaKey: true }), {}),
    ).not.toBeNull();
    expect(meta.keyboard.resolve(press("s", { ctrlKey: true }), {})).toBeNull();
  });

  it("takes the first keybinding that completes", () => {
    const { keyboard } = keyboardOf([
      { command: "vim.first", key: "j" },
      { command: "vim.second", key: "j" },
    ]);

    expect(named(keyboard.resolve(press("j"), {}))).toEqual({
      kind: "command",
      command: "vim.first",
      args: [],
    });
  });

  it("reads the keybindings of every extension, in the order they declare them", () => {
    const { commands } = stubCommands();
    const keyboard = createKeyboard({
      extensions: [
        extension([{ command: "vim.first", key: "j" }]),
        { contributes: { keybindings: "none" } },
        extension([{ command: "vim.second", key: "j" }]),
      ],
      commands,
      commandKey: "ctrl",
    });

    expect(named(keyboard.resolve(press("j"), {}))).toEqual({
      kind: "command",
      command: "vim.first",
      args: [],
    });
  });

  it("waits for the rest of a chord", () => {
    const { keyboard } = keyboardOf([{ command: "vim.top", key: "g g" }]);

    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "pending",
    });
    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "command",
      command: "vim.top",
      args: [],
    });
  });

  it("starts over when a key continues no chord", () => {
    const { keyboard } = keyboardOf([
      { command: "vim.top", key: "g g" },
      { command: "vim.j", key: "j" },
    ]);

    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "pending",
    });
    expect(named(keyboard.resolve(press("j"), {}))).toEqual({
      kind: "command",
      command: "vim.j",
      args: [],
    });
    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "pending",
    });
  });

  it("forgets a chord that took too long to complete", () => {
    vi.useFakeTimers();
    const { keyboard } = keyboardOf([{ command: "vim.top", key: "g g" }]);

    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "pending",
    });
    vi.advanceTimersByTime(1100);
    expect(named(keyboard.resolve(press("g"), {}))).toEqual({
      kind: "pending",
    });
  });

  it("skips a keybinding it cannot read", () => {
    const { keyboard } = keyboardOf([
      { key: "j" },
      { command: "vim.j" },
      { command: "vim.j", key: 7 },
      { command: "vim.j", key: "ctrl+" },
      { command: "vim.j", key: "j", when: "editorTextFocus &&" },
    ]);

    // Only the last one is read, and its clause never holds.
    expect(keyboard.resolve(press("j"), { editorTextFocus: true })).toBeNull();
    expect(keyboard.resolve(press("j", { ctrlKey: true }), {})).toBeNull();
  });

  it("answers contributed and execute from the commands service", async () => {
    const { keyboard, execute } = keyboardOf([]);

    expect(keyboard.contributed("type")).toBe(true);
    expect(keyboard.contributed("vim.j")).toBe(false);
    await keyboard.execute("type", ["x"]);
    expect(execute).toHaveBeenCalledWith("type", ["x"]);
  });
});
