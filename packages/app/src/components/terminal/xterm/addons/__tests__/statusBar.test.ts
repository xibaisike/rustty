import { Terminal } from "@xterm/xterm";
import { describe, expect, test } from "vitest";
import { StatusBarAddon } from "../statusBar";
import type { StatusBarState } from "../statusBar";

function setup(): { states: StatusBarState[]; write(data: string): Promise<void> } {
  const terminal = new Terminal({ cols: 80, rows: 24 });
  const addon = new StatusBarAddon();
  const states: StatusBarState[] = [];
  addon.setCallback((state) => states.push(state));
  terminal.loadAddon(addon);
  return {
    states,
    write: (data: string) =>
      new Promise<void>((resolve) => terminal.write(data, () => resolve())),
  };
}

describe("StatusBarAddon cwd detection is retired", () => {
  test("OSC 7 output alone no longer reports a cwd", async () => {
    const { states, write } = setup();
    await write("\x1b]7;file://host/workspace/project\x07");
    await write("\x1b]7;/workspace/project\x07");
    expect(states.filter((state) => state.cwd !== undefined)).toEqual([]);
  });

  test("OSC 133 command tracking still works", async () => {
    const { states, write } = setup();
    await write("\x1b]133;C\x07");
    expect(states.at(-1)?.runningJob).toBeDefined();
  });
});
