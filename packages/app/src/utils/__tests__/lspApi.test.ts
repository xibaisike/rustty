import { afterEach, describe, expect, test, vi } from "vitest";

import {
  fetchLspServers,
  LspApiError,
  lspSocketUrl,
  parseLspServers,
} from "../lspApi";

/**
 * A minimal but schema-complete catalog payload: one detected preset with two
 * extensions and one initialization options object, plus one missing preset
 * carrying an install hint. The real catalog is generated from the server's
 * config document; these fixtures only carry what the guards look at.
 */

function validPayload() {
  return {
    servers: [
      {
        id: "rust-analyzer",
        name: "Rust",
        languages: { rs: "rust" },
        initializationOptions: { cargo: { buildScripts: { enable: true } } },
        install: null,
        detected: "/usr/local/bin/rust-analyzer",
      },
      {
        id: "typescript",
        name: "TypeScript",
        languages: { ts: "typescript", tsx: "typescriptreact" },
        initializationOptions: null,
        install: {
          command: "npm i -g typescript-language-server",
          docsUrl: "https://github.com/typescript-language-server",
        },
        detected: null,
      },
    ],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  // Restore the default jsdom path between base-path cases.
  window.history.replaceState(null, "", "/");
});

describe("parseLspServers", () => {
  test("accepts a valid payload and a valid empty catalog", () => {
    const servers = parseLspServers(validPayload());
    expect(servers).toHaveLength(2);
    const [rust, typescript] = servers;
    expect(rust.id).toBe("rust-analyzer");
    expect(rust.languages).toEqual({ rs: "rust" });
    expect(rust.initializationOptions).toEqual({
      cargo: { buildScripts: { enable: true } },
    });
    expect(rust.install).toBeNull();
    expect(rust.detected).toBe("/usr/local/bin/rust-analyzer");
    expect(typescript.languages).toEqual({
      ts: "typescript",
      tsx: "typescriptreact",
    });
    expect(typescript.initializationOptions).toBeNull();
    expect(typescript.install).toEqual({
      command: "npm i -g typescript-language-server",
      docsUrl: "https://github.com/typescript-language-server",
    });
    expect(typescript.detected).toBeNull();

    // The empty registry is a first-class payload, not an error.
    expect(parseLspServers({ servers: [] })).toEqual([]);
  });

  test("passes opaque initializationOptions through unchanged", () => {
    // The server stores serde_json::Value: scalars and arrays are valid
    // operator-authored options, not malformed payloads.
    const scalars: unknown[] = [[], ["a", 1], "flag", 7, true];
    for (const options of scalars) {
      const payload = validPayload();
      (payload.servers[0] as Record<string, unknown>).initializationOptions =
        options;
      expect(parseLspServers(payload)[0].initializationOptions).toEqual(
        options,
      );
    }
  });

  test("tolerates an absent initializationOptions or detected key", () => {
    const payload = validPayload();
    delete (payload.servers[1] as Record<string, unknown>).detected;
    delete (payload.servers[1] as Record<string, unknown>)
      .initializationOptions;
    const [, typescript] = parseLspServers(payload);
    expect(typescript.detected).toBeNull();
    expect(typescript.initializationOptions).toBeNull();
  });

  test("rejects malformed payloads instead of half-applying", () => {
    expect(() => parseLspServers(null)).toThrow(/malformed/);
    expect(() => parseLspServers({ servers: "nope" })).toThrow(/malformed/);
    // A server without its id or with an empty language map.
    const missingId = validPayload();
    delete (missingId.servers[0] as Record<string, unknown>).id;
    expect(() => parseLspServers(missingId)).toThrow(/malformed/);

    const emptyLanguages = validPayload();
    (emptyLanguages.servers[0] as Record<string, unknown>).languages = {};
    expect(() => parseLspServers(emptyLanguages)).toThrow(/malformed/);

    const badLanguageId = validPayload();
    (badLanguageId.servers[0].languages as Record<string, unknown>).rs = 7;
    expect(() => parseLspServers(badLanguageId)).toThrow(/malformed/);

    // An install hint is all-or-nothing: both members must be strings.
    const partialInstall = validPayload();
    (partialInstall.servers[1] as Record<string, unknown>).install = {
      command: "npm i -g foo",
    };
    expect(() => parseLspServers(partialInstall)).toThrow(/malformed/);

    const badDetected = validPayload();
    (badDetected.servers[0] as Record<string, unknown>).detected = 42;
    expect(() => parseLspServers(badDetected)).toThrow(/malformed/);
  });
});

describe("fetchLspServers", () => {
  test("fetches the base-path-aware catalog route and parses it", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(validPayload()), { status: 200 }),
      );

    const servers = await fetchLspServers();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/lsp/servers");
    expect(servers.map((server) => server.id)).toEqual([
      "rust-analyzer",
      "typescript",
    ]);
  });

  test("maps a non-2xx response to a typed error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ error: "lsp_registry_unavailable", message: "no" }),
        { status: 503 },
      ),
    );

    const failure = await fetchLspServers().catch((error) => error);
    expect(failure).toBeInstanceOf(LspApiError);
    expect(failure.status).toBe(503);
    expect(failure.code).toBe("lsp_registry_unavailable");
    expect(failure.message).toBe("no");
  });

  test("keeps a typed error when the failure body is not JSON", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html>bad gateway</html>", { status: 502 }),
    );
    const failure = await fetchLspServers().catch((error) => error);
    expect(failure).toBeInstanceOf(LspApiError);
    expect(failure.status).toBe(502);
    expect(failure.code).toBe("request_failed");
  });

  test("rejects a malformed success payload without half-applying", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ version: 1, themes: "nope" }), {
        status: 200,
      }),
    );
    await expect(fetchLspServers()).rejects.toThrow(/malformed/);
  });

  test("honours the abort signal", async () => {
    const controller = new AbortController();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ servers: [] }), { status: 200 }),
      );

    await fetchLspServers({ signal: controller.signal });
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({
      signal: controller.signal,
    });
  });
});

describe("lspSocketUrl", () => {
  test("builds the ws route with the preset and an encoded relative path", () => {
    expect(lspSocketUrl("rust-analyzer", "src/deep dir/main.rs")).toBe(
      "ws://localhost:3000/ws/lsp?preset=rust-analyzer&path=src%2Fdeep+dir%2Fmain.rs",
    );
  });

  test("carries the reverse-proxy base path", () => {
    window.history.replaceState(null, "", "/proxy/");

    expect(lspSocketUrl("pyright", "a.py")).toBe(
      "ws://localhost:3000/proxy/ws/lsp?preset=pyright&path=a.py",
    );
  });

  test("the base path also applies to the catalog fetch", async () => {
    window.history.replaceState(null, "", "/proxy/");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ servers: [] }), { status: 200 }),
      );

    await fetchLspServers();
    expect(fetchSpy.mock.calls[0][0]).toBe("/proxy/api/lsp/servers");
  });
});
