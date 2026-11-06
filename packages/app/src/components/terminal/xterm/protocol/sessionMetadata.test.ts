import { describe, expect, test } from "vitest";
import { decodeSessionMetadata } from "./sessionMetadata";

function frame(payload: string): Uint8Array {
  return new TextEncoder().encode(payload);
}

describe("decodeSessionMetadata", () => {
  test("decodes a full frame including the shell", () => {
    expect(
      decodeSessionMetadata(
        frame(
          '{"cwd":"/workspace/project","git_branch":"main","git_commit":"abc123","shell":"/bin/zsh"}',
        ),
      ),
    ).toEqual({
      cwd: "/workspace/project",
      git_branch: "main",
      git_commit: "abc123",
      shell: "/bin/zsh",
    });
  });

  test("decodes null git fields", () => {
    expect(
      decodeSessionMetadata(
        frame('{"cwd":null,"git_branch":null,"git_commit":null,"shell":null}'),
      ),
    ).toEqual({ cwd: null, git_branch: null, git_commit: null, shell: null });
  });

  test("tolerates a missing shell field from older servers", () => {
    expect(
      decodeSessionMetadata(
        frame('{"cwd":"/w","git_branch":null,"git_commit":null}'),
      ),
    ).toEqual({ cwd: "/w", git_branch: null, git_commit: null, shell: null });
  });

  test("rejects malformed JSON", () => {
    expect(decodeSessionMetadata(frame("not json"))).toBeNull();
  });

  test("rejects non-object payloads", () => {
    expect(decodeSessionMetadata(frame('"/workspace"'))).toBeNull();
  });

  test("rejects wrong field types", () => {
    expect(
      decodeSessionMetadata(frame('{"cwd":42,"git_branch":null,"git_commit":null}')),
    ).toBeNull();
    expect(
      decodeSessionMetadata(frame('{"cwd":"/a","git_branch":true,"git_commit":null}')),
    ).toBeNull();
    expect(
      decodeSessionMetadata(
        frame('{"cwd":"/a","git_branch":null,"git_commit":null,"shell":7}'),
      ),
    ).toBeNull();
  });
});
