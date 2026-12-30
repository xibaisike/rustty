import { credentialFetchSource } from "./credential-fetch.js";

/** What the bundle is handed before it evaluates. */
export interface WorkerNls {
  readonly language: string;
}

export interface WorkerNlsMessages extends WorkerNls {
  readonly messages: Readonly<Record<string, string>>;
  readonly messagesUrl?: never;
}

export interface WorkerNlsMessagesUrl extends WorkerNls {
  readonly messagesUrl: string;
  readonly messages?: never;
}

export interface WorkerBootstrapOptions {
  /** The URL the shipped `extensionHostWorkerMain.js` is served from. */
  readonly workerUrl: string;
  readonly nls?: WorkerNlsMessages | WorkerNlsMessagesUrl;
  /** The root the bundle resolves its own file paths against. */
  readonly fileRoot?: string;
  /** The worker name, which debuggers filter targets on. */
  readonly name?: string;
  /**
   * The `Authorization` header value the worker's own requests to ttyx's
   * origin carry. Left out when the browser attaches the page's session to the
   * worker's requests, and when the server has no credential.
   */
  readonly authorization?: string;
}

/**
 * The source of the module worker that evaluates the bundle. The runtime's own
 * bootstrap sets the NLS and file-root globals and then imports the bundle; the
 * bundle also evaluates `vs/base/browser/window.ts`, which reads `window` — a
 * global a worker scope does not have.
 *
 * A worker given a credential loads the bundle through its own fetch wrapper,
 * because an import of the served URL is a request the browser makes without
 * the page's session.
 */
export function workerBootstrapSource(options: WorkerBootstrapOptions): string {
  const { workerUrl, nls, fileRoot, authorization } = options;
  const statements: string[] = [];
  if (authorization !== undefined) {
    const origin = new URL(workerUrl, globalThis.location?.href).origin;
    statements.push(
      `globalThis.fetch = ${credentialFetchSource(origin, authorization)};`,
    );
  }
  if (nls) {
    if ("messagesUrl" in nls) {
      const url = JSON.stringify(nls.messagesUrl);
      statements.push(
        `const __ttyxNls = await globalThis.fetch(${url});`,
        `if (!__ttyxNls.ok) throw new Error("extension host NLS messages: " + __ttyxNls.status + " " + ${url});`,
        "globalThis._VSCODE_NLS_MESSAGES = await __ttyxNls.json();",
      );
    } else {
      statements.push(
        `globalThis._VSCODE_NLS_MESSAGES = ${JSON.stringify(nls.messages)};`,
      );
    }
    statements.push(
      `globalThis._VSCODE_NLS_LANGUAGE = ${JSON.stringify(nls.language)};`,
    );
  }
  if (fileRoot !== undefined) {
    statements.push(
      `globalThis._VSCODE_FILE_ROOT = ${JSON.stringify(fileRoot)};`,
    );
  }
  statements.push("globalThis.window = globalThis;");
  if (authorization === undefined) {
    statements.push(`await import(${JSON.stringify(workerUrl)});`);
  } else {
    statements.push(
      `const source = await (await globalThis.fetch(${JSON.stringify(workerUrl)})).text();`,
      `await import(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));`,
    );
  }
  return statements.join("\n");
}

/** Mints the worker the worker-kind session attaches to. */
export function createExtensionHostWorker(
  options: WorkerBootstrapOptions,
): Worker {
  const blob = new Blob([workerBootstrapSource(options)], {
    type: "application/javascript",
  });
  return new Worker(URL.createObjectURL(blob), {
    type: "module",
    name: options.name ?? "ExtensionHostWorker",
  });
}
