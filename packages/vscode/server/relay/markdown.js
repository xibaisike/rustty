// The exthost sends a MarkdownString or a plain string wherever the API takes
// markdown (status bar tooltips, tree item tooltips). The editor renders the
// markdown itself, so the trust the extension declared travels with it:
// `isTrusted` may be a boolean or `{ enabledCommands }`.
export function markdownText(value) {
  if (typeof value === "string")
    return { markdown: value, trusted: false, trustedCommands: null };
  if (!value || typeof value.value !== "string") return undefined;
  const isTrusted = value.isTrusted;
  const enabled =
    isTrusted && typeof isTrusted === "object"
      ? isTrusted.enabledCommands
      : undefined;
  return {
    markdown: value.value,
    trusted: isTrusted === true,
    trustedCommands: Array.isArray(enabled)
      ? enabled.filter((id) => typeof id === "string")
      : null,
  };
}
