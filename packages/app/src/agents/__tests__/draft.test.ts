import { describe, expect, it } from "vitest";

import {
  blankDraft,
  bodyFromDraft,
  draftFingerprint,
  draftFromInfo,
  errorsByEngine,
  secretNameOf,
  secretRef,
} from "../draft";
import { validateDraft, validateRegistry } from "../validation";

const info = {
  name: "claude",
  cmd: "claude",
  args: ["--print", "{model}"],
  promptVia: "argv-last" as const,
  resumeFlag: ["--continue"],
  envNames: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
  envSet: { ANTHROPIC_API_KEY: true, ANTHROPIC_BASE_URL: true },
  models: ["opus"],
  baseUrl: "https://api.example.com",
  apiKeyEnv: "ANTHROPIC_API_KEY",
  apiKeySet: true,
};

describe("engine drafts", () => {
  it("splits the API-key entry out of the plain env list", () => {
    const draft = draftFromInfo(info);
    expect(draft.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
    expect(draft.apiKeyVar).toBe("ANTHROPIC_API_KEY");
    expect(draft.apiKeySet).toBe(true);
    expect(draft.env).toEqual([
      { key: "ANTHROPIC_BASE_URL", variable: "ANTHROPIC_BASE_URL", set: true },
    ]);
  });

  it("rebuilds env values as secret references only", () => {
    const draft = draftFromInfo(info);
    const body = bodyFromDraft(draft);
    expect(body.env).toEqual({
      ANTHROPIC_BASE_URL: "${secret:ANTHROPIC_BASE_URL}",
      ANTHROPIC_API_KEY: "${secret:ANTHROPIC_API_KEY}",
    });
    expect(body.baseUrl).toBe("https://api.example.com");
    expect(body.resumeFlag).toEqual(["--continue"]);
    expect(body.promptVia).toBe("argv-last");
  });

  it("omits an empty base URL and blank env rows", () => {
    const draft = blankDraft("plain");
    draft.cmd = "plain";
    draft.env = [{ key: " ", variable: "X", set: false }];
    const body = bodyFromDraft(draft);
    expect(body.baseUrl).toBeUndefined();
    expect(body.env).toEqual({});
  });

  it("recognizes only well-formed secret references", () => {
    expect(secretNameOf("${secret:TOKEN}")).toBe("TOKEN");
    expect(secretNameOf("$TOKEN")).toBeNull();
    expect(secretNameOf("${secret:}")).toBeNull();
    expect(secretNameOf("${secret:A}B}")).toBeNull();
    expect(secretRef("K")).toBe("${secret:K}");
  });

  it("fingerprints do not depend on the map key", () => {
    const draft = draftFromInfo(info);
    expect(draftFingerprint({ ...draft, name: "other" })).not.toBe(
      draftFingerprint(draft),
    );
  });

  it("groups field errors per engine", () => {
    expect(
      errorsByEngine([
        { field: "engines.claude.cmd", message: "A" },
        { field: "engines.gemini", message: "B" },
        { field: "engines", message: "C" },
      ]),
    ).toEqual({ claude: ["A"], gemini: ["B"], "": ["C"] });
  });
});

describe("draft validation", () => {
  it("accepts the loaded draft", () => {
    expect(validateDraft(draftFromInfo(info))).toEqual([]);
  });

  it("rejects a bad name, an empty command, and a bad base URL", () => {
    const draft = {
      ...draftFromInfo(info),
      name: "-bad",
      cmd: "",
      baseUrl: "ftp://x",
    };
    const fields = validateDraft(draft).map((error) => error.field);
    expect(fields).toContain("engines.-bad");
    expect(fields).toContain("engines.-bad.cmd");
    expect(fields).toContain("engines.-bad.baseUrl");
  });

  it("rejects duplicate and empty models", () => {
    const draft = { ...draftFromInfo(info), models: ["a", "a", ""] };
    const messages = validateDraft(draft).map((error) => error.message);
    expect(messages.some((message) => message.includes("twice"))).toBe(true);
    expect(
      messages.some((message) => message.includes("must not be empty")),
    ).toBe(true);
  });

  it("rejects duplicate engine names across the registry", () => {
    const one = draftFromInfo(info);
    const two = {
      ...draftFromInfo({ ...info, name: "other" }),
      name: "claude",
    };
    const errors = validateRegistry([one, two]);
    expect(
      errors.some((error) => error.message === "Engine names must be unique."),
    ).toBe(true);
  });
});
