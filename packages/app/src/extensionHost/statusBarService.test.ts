import type { StatusBarEntry } from "@ttyx/extension-host";
import { describe, expect, it, vi } from "vitest";

import { createExtensionStatusBarService } from "./statusBarService";

const entry = (overrides: Partial<StatusBarEntry> = {}): StatusBarEntry => ({
  entryId: "vim.status",
  extensionId: "publisher.vim",
  name: "Vim mode",
  text: "NORMAL",
  tooltip: null,
  command: null,
  color: null,
  backgroundColor: null,
  alignLeft: false,
  priority: null,
  accessibilityLabel: null,
  ...overrides,
});

describe("extension status bar service", () => {
  it("publishes an entry the port sets", () => {
    const service = createExtensionStatusBarService();

    service.port.setEntry(entry());

    expect(service.getSnapshot().entries).toEqual([entry()]);
  });

  it("replaces an entry the extension updates", () => {
    const service = createExtensionStatusBarService();

    service.port.setEntry(entry({ text: "NORMAL" }));
    service.port.setEntry(
      entry({
        text: "INSERT",
        tooltip: {
          markdown: "**insert**",
          trusted: true,
          trustedCommands: null,
        },
      }),
    );

    expect(service.getSnapshot().entries).toEqual([
      entry({
        text: "INSERT",
        tooltip: {
          markdown: "**insert**",
          trusted: true,
          trustedCommands: null,
        },
      }),
    ]);
  });

  it("takes an entry away when the extension disposes it", () => {
    const service = createExtensionStatusBarService();
    service.port.setEntry(entry({ entryId: "vim.status" }));
    service.port.setEntry(entry({ entryId: "git.branch", text: "main" }));

    service.port.disposeEntry("vim.status");

    expect(service.getSnapshot().entries).toEqual([
      entry({ entryId: "git.branch", text: "main" }),
    ]);
  });

  it("ignores the disposal of an entry it does not hold", () => {
    const service = createExtensionStatusBarService();
    const listener = vi.fn();
    service.subscribe(listener);

    service.port.disposeEntry("never.published");

    expect(service.getSnapshot().entries).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it("shows left entries first, each side by descending priority", () => {
    const service = createExtensionStatusBarService();

    service.port.setEntry(entry({ entryId: "right.low", priority: 1 }));
    service.port.setEntry(entry({ entryId: "right.high", priority: 9 }));
    service.port.setEntry(
      entry({ entryId: "left.low", alignLeft: true, priority: 2 }),
    );
    service.port.setEntry(
      entry({ entryId: "left.high", alignLeft: true, priority: 5 }),
    );
    service.port.setEntry(entry({ entryId: "right.none" }));

    expect(service.getSnapshot().entries.map((item) => item.entryId)).toEqual([
      "left.high",
      "left.low",
      "right.high",
      "right.low",
      "right.none",
    ]);
  });

  it("tells subscribers about each change until they stop listening", () => {
    const service = createExtensionStatusBarService();
    const listener = vi.fn();
    const unsubscribe = service.subscribe(listener);

    service.port.setEntry(entry());
    service.port.disposeEntry("vim.status");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    service.port.setEntry(entry());
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
