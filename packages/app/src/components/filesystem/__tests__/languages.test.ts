import { describe, expect, it } from "vitest";
import { monacoLanguageForPath } from "../languages";

describe("monacoLanguageForPath", () => {
  it("covers every extension the old CodeMirror list handled", () => {
    expect(monacoLanguageForPath("src/a.js")).toBe("javascript");
    expect(monacoLanguageForPath("src/a.jsx")).toBe("javascript");
    expect(monacoLanguageForPath("src/a.ts")).toBe("typescript");
    expect(monacoLanguageForPath("src/a.tsx")).toBe("typescript");
    expect(monacoLanguageForPath("package.json")).toBe("json");
    expect(monacoLanguageForPath("docs/readme.md")).toBe("markdown");
    expect(monacoLanguageForPath("script.py")).toBe("python");
    expect(monacoLanguageForPath("src/main.rs")).toBe("rust");
    expect(monacoLanguageForPath("tool.sh")).toBe("shell");
    expect(monacoLanguageForPath("tool.bash")).toBe("shell");
    expect(monacoLanguageForPath("tool.zsh")).toBe("shell");
  });

  it("covers the wider set monaco provides", () => {
    expect(monacoLanguageForPath("main.go")).toBe("go");
    expect(monacoLanguageForPath("styles/site.scss")).toBe("scss");
    expect(monacoLanguageForPath("cv.yaml")).toBe("yaml");
    expect(monacoLanguageForPath("lib/util.cpp")).toBe("cpp");
    expect(monacoLanguageForPath("db/schema.sql")).toBe("sql");
    expect(monacoLanguageForPath("app/Dockerfile")).toBe("dockerfile");
    expect(monacoLanguageForPath("web/index.html")).toBe("html");
  });

  it("falls back to plaintext for unknown extensions", () => {
    expect(monacoLanguageForPath("notes.weirdext")).toBe("plaintext");
    expect(monacoLanguageForPath("Makefile")).toBe("plaintext");
  });
});
