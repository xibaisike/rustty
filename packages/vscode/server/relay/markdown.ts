// The exthost sends a MarkdownString or a plain string wherever the API takes
// markdown (status bar tooltips, tree item tooltips). The editor renders the
// markdown itself, so the trust the extension declared travels with it:
// `isTrusted` may be a boolean or `{ enabledCommands }`.
import { asRecord } from "@ttyx/vscode-protocol";

export interface MarkdownText {
  markdown: string;
  trusted: boolean;
  trustedCommands: string[] | null;
}

export function markdownText(value: unknown): MarkdownText | undefined {
  if (typeof value === "string")
    return { markdown: value, trusted: false, trustedCommands: null };
  const record = asRecord(value);
  if (!record || typeof record.value !== "string") return undefined;
  const isTrusted = record.isTrusted;
  const enabled =
    isTrusted && typeof isTrusted === "object"
      ? (isTrusted as { enabledCommands?: unknown }).enabledCommands
      : undefined;
  return {
    markdown: record.value,
    trusted: isTrusted === true,
    trustedCommands: Array.isArray(enabled)
      ? enabled.filter((id): id is string => typeof id === "string")
      : null,
  };
}
