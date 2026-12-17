/**
 * The extension host's clipboard port over the browser's clipboard (change
 * add-browser-extension-host, task 6.4). It is the user's own clipboard — the
 * one ttyx's terminal copies to — reached when a call arrives rather than
 * when the port is built, because a page served without a secure context has
 * no clipboard at all. Such a call fails instead of answering with text the
 * clipboard does not hold.
 */

import type { ClipboardPort } from "@ttyx/extension-host";

const clipboardOf = (): Clipboard | undefined =>
  typeof navigator === "undefined" ? undefined : navigator.clipboard;

export function createClipboardPort(): ClipboardPort {
  const required = (): Clipboard => {
    const clipboard = clipboardOf();
    if (!clipboard) {
      throw new Error("this page offers no clipboard for an extension to use");
    }
    return clipboard;
  };

  return {
    readText: async () => required().readText(),
    writeText: async (text) => required().writeText(text),
  };
}
