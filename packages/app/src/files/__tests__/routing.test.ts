import { describe, expect, test } from "vitest";

import {
  type FileRoutingRule,
  normalizeSuffix,
  resolveEditor,
  validateSuffix,
} from "../routing";

const rules: FileRoutingRule[] = [
  { suffix: "md", editor: "monaco" },
  { suffix: "spec.md", editor: "notebook" },
  { suffix: "py", editor: "vim" },
  { suffix: "Makefile", editor: "vim" },
];

describe("editor routing", () => {
  test("an extension rule selects its editor", () => {
    expect(resolveEditor("src/script.py", rules)).toBe("vim");
  });

  test("the longest suffix wins", () => {
    expect(resolveEditor("docs/feature.spec.md", rules)).toBe("notebook");
    expect(resolveEditor("docs/feature.md", rules)).toBe("monaco");
  });

  test("multi-dot suffixes match only at a dot boundary", () => {
    expect(resolveEditor("a.spec.md", rules)).toBe("notebook");
    expect(resolveEditor("a.nospec.md", rules)).toBe("monaco");
  });

  test("a basename rule matches extensionless files and nothing else", () => {
    expect(resolveEditor("tools/Makefile", rules)).toBe("vim");
    expect(resolveEditor("tools/Makefile.bak", rules)).toBe("monaco");
  });

  test("matching is case-insensitive", () => {
    expect(resolveEditor("src/SCRIPT.PY", rules)).toBe("vim");
    expect(resolveEditor("Tools/makefile", rules)).toBe("vim");
  });

  test("portable separators are understood", () => {
    expect(resolveEditor("src\\windows\\File.Py", rules)).toBe("vim");
  });

  test("an unmatched file falls back to Monaco", () => {
    expect(resolveEditor("README", rules)).toBe("monaco");
    expect(resolveEditor("src", [])).toBe("monaco");
  });

  test("a later rule does not beat a longer earlier one", () => {
    const ambiguous: FileRoutingRule[] = [
      { suffix: "spec.md", editor: "notebook" },
      { suffix: "md", editor: "vim" },
    ];
    expect(resolveEditor("x.spec.md", ambiguous)).toBe("notebook");
    expect(resolveEditor("x.md", ambiguous)).toBe("vim");
  });
});

describe("suffix validation", () => {
  test("normalizes leading dots", () => {
    expect(normalizeSuffix(".py")).toBe("py");
    expect(normalizeSuffix("..spec.md")).toBe("spec.md");
  });

  test.each([
    ["", "empty"],
    ["   ", "whitespace"],
    ["a".repeat(65), "too-long"],
    ["dir/file", "separator"],
    ["dir\\file", "separator"],
    ["two words", "whitespace"],
    ["*", "wildcard"],
    ["?.md", "wildcard"],
  ])("rejects %j as %s", (suffix, reason) => {
    expect(validateSuffix(suffix, [])).toBe(reason);
  });

  test("rejects a case-insensitive duplicate", () => {
    expect(validateSuffix("PY", rules)).toBe("duplicate");
  });

  test("rejects past the cap", () => {
    const full = Array.from({ length: 100 }, (_, index) => ({
      suffix: `s${index}`,
      editor: "monaco" as const,
    }));
    expect(validateSuffix("one-more", full)).toBe("limit");
  });

  test("accepts a valid suffix", () => {
    expect(validateSuffix("spec.ts", rules)).toBeNull();
  });
});
