import type { OutputChannel } from "@ttyx/extension-host";
import { describe, expect, it, vi } from "vitest";

import { createExtensionOutputService } from "./outputService";

const channel = (overrides: Partial<OutputChannel> = {}): OutputChannel => ({
  id: "output-1",
  name: "Vim",
  file: {
    $mid: 1,
    scheme: "vscode-remote",
    authority: "ttyx",
    path: "/logs/1-Vim.log",
    query: "",
    fragment: "",
  },
  languageId: "log",
  extensionId: "publisher.vim",
  ...overrides,
});

describe("extension output service", () => {
  it("holds a channel the extension host creates", () => {
    const service = createExtensionOutputService();

    service.port.createChannel(channel());

    expect(service.getSnapshot().channels).toEqual([
      { ...channel(), revision: 0, visible: false },
    ]);
  });

  it("counts every change the extension host reports", () => {
    const service = createExtensionOutputService();
    service.port.createChannel(channel());

    service.port.updateChannel("output-1", "append", null);
    service.port.updateChannel("output-1", "replace", 12);
    service.port.updateChannel("output-1", "clear", 30);

    expect(service.getSnapshot().channels[0].revision).toBe(3);
  });

  it("shows a channel the extension reveals, and hides it when it closes", () => {
    const service = createExtensionOutputService();
    service.port.createChannel(channel());

    service.port.revealChannel("output-1", true);
    expect(service.getSnapshot().channels[0].visible).toBe(true);

    service.port.closeChannel("output-1");
    expect(service.getSnapshot().channels[0].visible).toBe(false);
  });

  it("takes a channel away when the extension disposes it", () => {
    const service = createExtensionOutputService();
    service.port.createChannel(channel());
    service.port.createChannel(channel({ id: "output-2", name: "Other" }));

    service.port.disposeChannel("output-1");

    expect(service.getSnapshot().channels.map((item) => item.id)).toEqual([
      "output-2",
    ]);
  });

  it("ignores a call that names a channel it does not hold", () => {
    const service = createExtensionOutputService();
    const listener = vi.fn();
    service.subscribe(listener);

    service.port.updateChannel("never", "append", null);
    service.port.revealChannel("never", false);
    service.port.closeChannel("never");
    service.port.disposeChannel("never");

    expect(service.getSnapshot().channels).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it("tells subscribers about each change until they stop listening", () => {
    const service = createExtensionOutputService();
    const listener = vi.fn();
    const unsubscribe = service.subscribe(listener);

    service.port.createChannel(channel());
    service.port.updateChannel("output-1", "append", null);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    service.port.updateChannel("output-1", "append", null);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
