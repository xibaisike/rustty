import { describe, expect, it } from "vitest";
import { credentialFetchSource } from "../src/session/credential-fetch.js";
import { workerBootstrapSource } from "../src/session/worker-bootstrap.js";

const workerUrl = "https://ttyx.example/vscode/extensionHostWorkerMain.js";

/**
 * Evaluates the wrapper the prelude installs — the source this package emits
 * for the worker, built here from literals — against a recording fetch.
 */
function withCredentialFetch(
  origin: string,
  authorization: string,
  record: (input: unknown, init: RequestInit | undefined) => void,
): typeof fetch {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: unknown, init?: RequestInit) => {
    record(input, init);
    return Promise.resolve(new Response("ok"));
  }) as typeof fetch;
  try {
    return new Function(
      `return ${credentialFetchSource(origin, authorization)}`,
    )() as typeof fetch;
  } finally {
    globalThis.fetch = original;
  }
}

describe("worker bootstrap", () => {
  it("hands the bundle its globals and a window before it evaluates", () => {
    const source = workerBootstrapSource({
      workerUrl,
      nls: { messages: { "a.key": "a message" }, language: "de" },
      fileRoot: "https://ttyx.example/vscode/",
    });

    expect(source).toBe(
      [
        'globalThis._VSCODE_NLS_MESSAGES = {"a.key":"a message"};',
        'globalThis._VSCODE_NLS_LANGUAGE = "de";',
        'globalThis._VSCODE_FILE_ROOT = "https://ttyx.example/vscode/";',
        "globalThis.window = globalThis;",
        `await import(${JSON.stringify(workerUrl)});`,
      ].join("\n"),
    );
  });

  it("loads the NLS messages from a URL before it imports the bundle", () => {
    const messagesUrl = "https://ttyx.example/vscode/nls.messages.json";
    const source = workerBootstrapSource({
      workerUrl,
      nls: { messagesUrl, language: "en" },
      authorization: "Basic dXNlcjpwYXNz",
    });

    expect(source).toContain(
      `const __ttyxNls = await globalThis.fetch(${JSON.stringify(messagesUrl)});`,
    );
    expect(source).toContain(
      `if (!__ttyxNls.ok) throw new Error("extension host NLS messages: " + __ttyxNls.status + " " + ${JSON.stringify(messagesUrl)});`,
    );
    expect(source).toContain(
      "globalThis._VSCODE_NLS_MESSAGES = await __ttyxNls.json();",
    );
    expect(source).toContain('globalThis._VSCODE_NLS_LANGUAGE = "en";');
    expect(source.indexOf("globalThis.fetch =")).toBeLessThan(
      source.indexOf("__ttyxNls"),
    );
  });

  it("shims window and imports the bundle when it is given nothing else", () => {
    expect(workerBootstrapSource({ workerUrl })).toBe(
      `globalThis.window = globalThis;\nawait import(${JSON.stringify(workerUrl)});`,
    );
  });

  it("keeps a bundle URL that would close the prelude", () => {
    const source = workerBootstrapSource({
      workerUrl: 'https://ttyx.example/worker.js?x=");globalThis.pwned=1;//',
    });

    expect(source).toContain(
      `await import(${JSON.stringify('https://ttyx.example/worker.js?x=");globalThis.pwned=1;//')});`,
    );
    expect(source.match(/await import/g)).toHaveLength(1);
  });

  it("loads the bundle through the worker's own fetch when it is given a credential", () => {
    const source = workerBootstrapSource({
      workerUrl,
      authorization: "Basic dXNlcjpwYXNz",
    });

    expect(source).toContain(
      `const source = await (await globalThis.fetch(${JSON.stringify(workerUrl)})).text();`,
    );
    expect(source).toContain(
      `await import(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));`,
    );
    expect(source).not.toContain(`await import(${JSON.stringify(workerUrl)});`);
  });
});

describe("credential-carrying fetch", () => {
  const origin = "https://ttyx.example";
  const authorization = "Basic dXNlcjpwYXNz";

  it("adds the header to a request for ttyx's origin", async () => {
    const seen: RequestInit[] = [];
    const fetch = withCredentialFetch(origin, authorization, (_input, init) =>
      seen.push(init ?? {}),
    );

    await fetch(`${origin}/api/vscode/ext/ttyx.probe-1.0.0/dist/browser.js`);
    await fetch("/api/vscode/ext/ttyx.probe-1.0.0/dist/browser.js");

    expect(seen).toHaveLength(2);
    for (const init of seen) {
      expect(new Headers(init.headers).get("authorization")).toBe(
        authorization,
      );
    }
  });

  it("adds the header to a request object for ttyx's origin", async () => {
    const seen: { input: unknown; init: RequestInit | undefined }[] = [];
    const fetch = withCredentialFetch(origin, authorization, (input, init) =>
      seen.push({ input, init }),
    );

    await fetch(
      new Request(`${origin}/api/vscode/ext/ttyx.probe-1.0.0/package.json`),
    );

    expect(new Headers(seen[0].init?.headers).get("authorization")).toBe(
      authorization,
    );
  });

  it("leaves a request for another origin alone", async () => {
    const seen: { input: unknown; init: RequestInit | undefined }[] = [];
    const fetch = withCredentialFetch(origin, authorization, (input, init) =>
      seen.push({ input, init }),
    );

    await fetch("https://marketplace.example/extension.vsix");

    expect(seen[0].init).toBeUndefined();
  });

  it("keeps a header the caller already set", async () => {
    const seen: RequestInit[] = [];
    const fetch = withCredentialFetch(origin, authorization, (_input, init) =>
      seen.push(init ?? {}),
    );

    await fetch(`${origin}/api/vscode/ext/a/dist/browser.js`, {
      headers: { authorization: "Bearer other" },
    });

    expect(new Headers(seen[0].headers).get("authorization")).toBe(
      "Bearer other",
    );
  });

  it("keeps an authorization value that would close the wrapper", async () => {
    const hostile = 'Basic ");globalThis.pwned = 1;//';
    const seen: RequestInit[] = [];
    const fetch = withCredentialFetch(origin, hostile, (_input, init) =>
      seen.push(init ?? {}),
    );

    await fetch(`${origin}/api/vscode/ext/a/dist/browser.js`);

    expect(new Headers(seen[0].headers).get("authorization")).toBe(hostile);
    expect((globalThis as Record<string, unknown>).pwned).toBeUndefined();
  });
});
