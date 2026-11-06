// Verifies the lazy AMD load seam behind the kit's "Lazy Monaco Load Seam"
// spec scenarios: single injection, shared promise, base override/default,
// surfaced failure, retry after clear. jsdom never executes loader.js — the
// script's load event and the AMD globals the real artifact would install
// are simulated.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetMonacoLoadSeam,
  defaultMonacoBase,
  loadMonaco,
} from "../src/monaco/loader";

function fakeAmdScriptLoad() {
  // Install the AMD globals the real artifact would, then fire onload.
  const fakeRuntime = { editor: { createModel: () => ({}) } } as never;
  (window as { require?: unknown }).require = Object.assign(
    vi.fn(
      (
        _deps: string[],
        ok: (...modules: unknown[]) => void,
      ) => {
        (window as { monaco?: unknown }).monaco = fakeRuntime;
        ok({});
      },
    ),
    { config: vi.fn() },
  );
  const scripts = document.querySelectorAll("script");
  (scripts[scripts.length - 1] as HTMLScriptElement).onload?.(
    new Event("load"),
  );
  return fakeRuntime;
}

beforeEach(() => {
  __resetMonacoLoadSeam();
  document.head.innerHTML = "";
  delete (globalThis as Record<string, unknown>).require;
  delete (globalThis as Record<string, unknown>).monaco;
});

afterEach(() => {
  __resetMonacoLoadSeam();
  document.head.innerHTML = "";
});

describe("loadMonaco", () => {
  it("injects the artifact loader once and resolves the runtime", async () => {
    const promise = loadMonaco("https://assets.example/monaco/vs/");
    const script = document.querySelector(
      'script[src="https://assets.example/monaco/vs/loader.js"]',
    );
    expect(script).not.toBeNull();
    expect((script as HTMLScriptElement).onerror).not.toBeNull();

    const fake = fakeAmdScriptLoad();
    await expect(promise).resolves.toBe(fake);
    const installed = (globalThis as Record<string, unknown>).require as {
      config: ReturnType<typeof vi.fn>;
    } & ReturnType<typeof vi.fn>;
    expect(installed.config).toHaveBeenCalledWith({
      paths: { vs: "https://assets.example/monaco/vs" },
    });
    expect(installed).toHaveBeenCalledWith(
      ["vs/editor/editor.main"],
      expect.any(Function),
      expect.any(Function),
    );
  });

  it("resolves the default base against document.baseURI", () => {
    // jsdom default baseURI is http://localhost:3000/.
    expect(defaultMonacoBase()).toBe("http://localhost:3000/monaco/vs/");
    loadMonaco();
    expect(
      document
        .querySelector("script")!
        .getAttribute("src"),
    ).toBe("http://localhost:3000/monaco/vs/loader.js");
  });

  it("shares one in-flight load across mounts", async () => {
    const first = loadMonaco();
    const second = loadMonaco();
    expect(document.querySelectorAll("script")).toHaveLength(1);
    const fake = fakeAmdScriptLoad();
    await expect(first).resolves.toBe(fake);
    await expect(second).resolves.toBe(fake);
    // Third mount after resolution still reuses the same runtime.
    const third = loadMonaco();
    expect(document.querySelectorAll("script")).toHaveLength(1);
    await expect(third).resolves.toBe(fake);
  });

  it("rejects on script failure and retries on the next mount", async () => {
    const failing = loadMonaco();
    (document.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await expect(failing).rejects.toThrow(/failed to load/);
    expect(document.querySelectorAll("script")).toHaveLength(1);

    // New mount after a rejection starts a fresh load.
    const retry = loadMonaco();
    expect(document.querySelectorAll("script")).toHaveLength(2);
    const fake = fakeAmdScriptLoad();
    await expect(retry).resolves.toBe(fake);
  });

  it("rejects when the loader does not install AMD globals", async () => {
    const promise = loadMonaco();
    (document.querySelector("script") as HTMLScriptElement).onload?.(
      new Event("load"),
    );
    await expect(promise).rejects.toThrow(/window\.require/);
  });

  it("rejects when the AMD error path fires", async () => {
    (globalThis as Record<string, unknown>).require = Object.assign(
      vi.fn(
        (
          _deps: string[],
          _ok: unknown,
          err: (error: unknown) => void,
        ) => err(new Error("module not found")),
      ),
      { config: vi.fn() },
    );
    const promise = loadMonaco();
    (document.querySelector("script") as HTMLScriptElement).onload?.(
      new Event("load"),
    );
    await expect(promise).rejects.toThrow(/failed to load/);
  });
});
