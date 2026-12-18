import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createClipboardPort } from "./clipboardPort";

let text: string;
let refusal: Error | null;

const browserClipboard = () => ({
  writeText: async (value: string) => {
    text = value;
  },
  readText: async () => {
    if (refusal) throw refusal;
    return text;
  },
});

beforeEach(() => {
  text = "";
  refusal = null;
  vi.stubGlobal("navigator", { clipboard: browserClipboard() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("clipboard port", () => {
  it("reads back exactly the text an extension wrote", async () => {
    const port = createClipboardPort();

    await port.writeText("héllo 世界\nsecond line");

    expect(await port.readText()).toBe("héllo 世界\nsecond line");
  });

  it("reads and writes the empty string", async () => {
    const port = createClipboardPort();

    await port.writeText("something");
    await port.writeText("");

    expect(await port.readText()).toBe("");
  });

  it("fails when the page offers no clipboard", async () => {
    vi.stubGlobal("navigator", {});
    const port = createClipboardPort();

    await expect(port.writeText("hello")).rejects.toThrow(/clipboard/);
    await expect(port.readText()).rejects.toThrow(/clipboard/);
  });

  it("answers a read the browser refuses with the refusal", async () => {
    refusal = new Error("denied");
    const port = createClipboardPort();

    await expect(port.readText()).rejects.toThrow("denied");
  });

  it("reaches the clipboard a later call finds", async () => {
    vi.stubGlobal("navigator", {});
    const port = createClipboardPort();

    vi.stubGlobal("navigator", { clipboard: browserClipboard() });
    await port.writeText("hello");

    expect(await port.readText()).toBe("hello");
  });
});
