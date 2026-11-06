/// <reference path="./monaco.d.ts" />
// Lazy AMD load seam for the vendored monaco artifact
// (openspec/changes/add-monaco-code-editor/design.md, decisions 1 and 3).
//
// Monaco is never bundled into the consumer's JavaScript graph: the first
// editor mount injects the artifact's AMD loader from the served
// `dist/monaco` static asset, configures the loader's `vs` path, requires
// `vs/editor/editor.main`, and resolves a memoized promise. Later mounts
// share the same promise; language chunks and workers are fetched by the
// loader itself on demand.

export type MonacoRuntime = typeof monaco;

/** The AMD `require` global the monaco loader installs. Typed loosely: the
 * seam only uses the call signature and `config`. */
export interface AmdRequire {
  (
    deps: string[],
    onFulfilled: (...modules: unknown[]) => void,
    onError?: (error: unknown) => void,
  ): void;
  config?: (options: { paths?: Record<string, string> }) => void;
}

declare global {
  interface Window {
    monaco?: MonacoRuntime;
    require?: AmdRequire;
  }
}

/** Resolves the artifact base URL for consumers that serve `dist/monaco`
 * at the conventional path beside their own assets (the consumer plugin
 * copies it into `<outDir>/monaco`). Subdirectory installs are handled by
 * resolving against `document.baseURI`, matching the app's `base: './'`. */
export function defaultMonacoBase(): string {
  return new URL("monaco/vs/", document.baseURI).toString();
}

let current: { base: string; promise: Promise<MonacoRuntime> } | null = null;

function normalizeBase(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

function attachScript(src: string, onLoad: () => void, onError: () => void) {
  const script = document.createElement("script");
  script.async = true;
  script.onload = onLoad;
  script.onerror = onError;
  script.src = src;
  document.head.appendChild(script);
  return script;
}

function load(base: string): Promise<MonacoRuntime> {
  return new Promise((resolve, reject) => {
    const loaderUrl = `${base}loader.js`;
    const fail = (why: string, cause?: unknown) => {
      // Allow a later mount to retry from a clean state.
      current = null;
      reject(
        new Error(
          `[ui-kit/monaco] failed to load ${loaderUrl} — ${why} ` +
            `(run "npm run build:monaco" in packages/ui-kit if the artifact is missing)`,
          { cause },
        ),
      );
    };
    attachScript(
      loaderUrl,
      () => {
        const amd = window.require;
        if (!amd) {
          fail("loader.js did not install window.require");
          return;
        }
        amd.config?.({ paths: { vs: base.slice(0, -1) } });
        amd(
          ["vs/editor/editor.main"],
          () => {
            const runtime = window.monaco;
            if (!runtime) {
              fail("editor.main did not install window.monaco");
              return;
            }
            resolve(runtime);
          },
          (error) =>
            fail(error instanceof Error ? error.message : "AMD module error", error),
        );
      },
      () => fail("script request or parse failed"),
    );
  });
}

/**
 * Resolves the monaco runtime, loading it from the static artifact on the
 * first call. All mounts share the single in-flight load; a rejection clears
 * the memoization so a subsequent mount can retry.
 */
export function loadMonaco(base?: string): Promise<MonacoRuntime> {
  const resolvedBase = normalizeBase(base ?? defaultMonacoBase());
  if (current) return current.promise;
  const promise = load(resolvedBase);
  current = { base: resolvedBase, promise };
  // Prevent an unhandled rejection surface when callers attach handlers
  // after the rejection (e.g. two mounts racing the same failing load).
  void promise.catch(() => {});
  return promise;
}

/** Test hook: drops the memoized runtime so each test loads from a clean state. */
export function __resetMonacoLoadSeam(): void {
  current = null;
}

export type MonacoLoader = (base?: string) => Promise<MonacoRuntime>;
