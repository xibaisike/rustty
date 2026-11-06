import type { SessionMetadata } from "./types";

/**
 * Decode the JSON payload of a ';' (session metadata) frame. Returns null for
 * payloads that are not valid UTF-8 JSON or whose fields are neither strings
 * nor null, so a malformed frame never poisons the session state.
 */
export function decodeSessionMetadata(
  data: Uint8Array,
): SessionMetadata | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { cwd, git_branch, git_commit, shell } = raw as Record<
    string,
    unknown
  >;
  if (!isNullableString(cwd)) return null;
  if (!isNullableString(git_branch)) return null;
  if (!isNullableString(git_commit)) return null;
  // `shell` is optional on the wire: servers predating the field omit it.
  if (shell !== undefined && !isNullableString(shell)) return null;
  return { cwd, git_branch, git_commit, shell: shell ?? null };
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
