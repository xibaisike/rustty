import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetAgentsForTests,
  addEngineDraft,
  discardAgentsDraft,
  getAgentsState,
  loadEngines,
  removeEngineDraft,
  renameEngineDraft,
  saveAgents,
  updateEngineDraft,
} from "../store";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const listing = {
  engines: [
    {
      name: "claude",
      cmd: "claude",
      args: ["--print", "--model", "{model}"],
      promptVia: "stdin",
      resumeFlag: ["--continue"],
      envNames: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
      envSet: { ANTHROPIC_API_KEY: true, ANTHROPIC_BASE_URL: false },
      models: ["opus", "sonnet"],
      baseUrl: "https://api.example.com",
      apiKeyEnv: "ANTHROPIC_API_KEY",
      apiKeySet: true,
    },
  ],
};

type Call = { url: string; init?: RequestInit };

function stubFetch(...responses: Array<() => Response>): Call[] {
  const calls: Call[] = [];
  let index = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      return Promise.resolve(next());
    }),
  );
  return calls;
}

beforeEach(() => {
  __resetAgentsForTests();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("agents store", () => {
  it("loads the listing into a clean draft without secret values", async () => {
    stubFetch(() => jsonResponse(listing));
    await loadEngines();
    const state = getAgentsState();
    expect(state.status).toBe("ready");
    expect(state.dirty).toBe(false);
    expect(state.order).toEqual(["claude"]);
    const engine = state.draft.claude;
    expect(engine.models).toEqual(["opus", "sonnet"]);
    expect(engine.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
    expect(engine.apiKeySet).toBe(true);
    // The key entry leaves the plain env list; the rest keep their presence.
    expect(engine.env).toEqual([
      { key: "ANTHROPIC_BASE_URL", variable: "ANTHROPIC_BASE_URL", set: false },
    ]);
    expect(JSON.stringify(state.draft)).not.toContain("${secret:");
  });

  it("marks edits dirty and clears them on discard", async () => {
    stubFetch(() => jsonResponse(listing));
    await loadEngines();
    expect(getAgentsState().dirty).toBe(false);

    updateEngineDraft("claude", { models: ["opus", "sonnet", "haiku"] });
    expect(getAgentsState().dirty).toBe(true);

    discardAgentsDraft();
    expect(getAgentsState().dirty).toBe(false);
    expect(getAgentsState().draft.claude.models).toEqual(["opus", "sonnet"]);
  });

  it("treats an added engine as dirty and removes it on discard", async () => {
    stubFetch(() => jsonResponse(listing));
    await loadEngines();
    const key = addEngineDraft();
    expect(getAgentsState().dirty).toBe(true);
    expect(getAgentsState().draft[key].cmd).toBe("");

    discardAgentsDraft();
    expect(getAgentsState().dirty).toBe(false);
    expect(getAgentsState().order).toEqual(["claude"]);
  });

  it("rejects an invalid draft locally and keeps it", async () => {
    const calls = stubFetch(() => jsonResponse(listing));
    await loadEngines();
    updateEngineDraft("claude", { cmd: "" });

    expect(await saveAgents()).toBe(false);
    const state = getAgentsState();
    expect(state.draft.claude.cmd).toBe("");
    expect(
      state.fieldErrors.some((error) => error.field === "engines.claude.cmd"),
    ).toBe(true);
    expect(state.saveError).toBeTruthy();
    // Nothing was sent: the local mirror caught it first.
    expect(calls.filter((call) => call.init?.method === "PUT")).toHaveLength(0);
  });

  it("keeps the draft when the server rejects a field", async () => {
    stubFetch(
      () => jsonResponse(listing),
      () =>
        jsonResponse(
          {
            error: "invalid_engines",
            message: "Engine settings were rejected.",
            fields: [{ field: "engines.claude.models", message: "Duplicate." }],
          },
          400,
        ),
    );
    await loadEngines();
    updateEngineDraft("claude", { models: ["opus"] });
    expect(await saveAgents()).toBe(false);

    const state = getAgentsState();
    expect(state.draft.claude.models).toEqual(["opus"]);
    expect(state.dirty).toBe(true);
    expect(state.fieldErrors).toEqual([
      { field: "engines.claude.models", message: "Duplicate." },
    ]);
    expect(state.saveError).toBe("Engine settings were rejected.");
  });

  it("submits the secret reference, never a value, and adopts the new listing", async () => {
    const calls = stubFetch(
      () => jsonResponse(listing),
      () =>
        jsonResponse({
          engines: [{ ...listing.engines[0], models: ["opus"] }],
        }),
    );
    await loadEngines();
    updateEngineDraft("claude", { models: ["opus"], apiKeyVar: "MY_KEY" });
    expect(await saveAgents()).toBe(true);

    const put = calls.find((call) => call.init?.method === "PUT");
    expect(put).toBeTruthy();
    const body = JSON.parse(String(put?.init?.body)) as {
      engines: Record<
        string,
        { env: Record<string, string>; models: string[] }
      >;
    };
    expect(body.engines.claude.env.ANTHROPIC_API_KEY).toBe("${secret:MY_KEY}");
    expect(body.engines.claude.models).toEqual(["opus"]);

    const state = getAgentsState();
    expect(state.dirty).toBe(false);
    expect(state.draft.claude.models).toEqual(["opus"]);
  });

  it("disables editing when the server has no engines config", async () => {
    stubFetch(
      () => jsonResponse(listing),
      () =>
        jsonResponse(
          { error: "editing_unavailable", message: "No engines config." },
          409,
        ),
    );
    await loadEngines();
    updateEngineDraft("claude", { cmd: "claude-next" });
    expect(await saveAgents()).toBe(false);
    const state = getAgentsState();
    expect(state.editable).toBe(false);
    expect(state.draft.claude.cmd).toBe("claude-next");
    expect(state.saveError).toContain("engines config");
  });

  it("renames and removes engines through the draft", async () => {
    stubFetch(() => jsonResponse(listing));
    await loadEngines();
    renameEngineDraft("claude", "claude-next");
    expect(getAgentsState().draft.claude.name).toBe("claude-next");
    removeEngineDraft("claude");
    expect(getAgentsState().order).toEqual([]);
    expect(getAgentsState().dirty).toBe(true);
  });
});
