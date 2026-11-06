import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
  lspCatalogModel,
} from "../../models/LspCatalogModel";
import type { LspServer } from "../../utils/lspApi";
import { useLspCatalog } from "../LspCatalogController";

function server(id = "rust-analyzer"): LspServer {
  return {
    id,
    name: "Rust",
    languages: { rs: "rust" },
    initializationOptions: null,
    install: null,
    detected: "/usr/local/bin/rust-analyzer",
  };
}

beforeEach(() => {
  __resetLspCatalogForTests();
  lspCatalogModel.__installForTests(null);
});

afterEach(() => {
  cleanup();
  __resetLspCatalogForTests();
});

describe("useLspCatalog", () => {
  test("renders the installed catalog and re-renders on a refetch", () => {
    const { result } = renderHook(() => useLspCatalog());
    expect(result.current.status).toBe("idle");
    expect(result.current.servers).toEqual([]);
    expect(result.current.model).toBe(lspCatalogModel);

    act(() => __installLspCatalogForTests([server()]));
    expect(result.current.status).toBe("ready");
    expect(result.current.servers.map((entry) => entry.id)).toEqual([
      "rust-analyzer",
    ]);
  });

  test("exposes a bound refresh that shares the singleton model", async () => {
    const refresh = vi
      .spyOn(lspCatalogModel, "refresh")
      .mockResolvedValue(undefined);
    try {
      const { result } = renderHook(() => useLspCatalog());
      const first = result.current.refresh;
      act(() => result.current.refresh());

      expect(refresh).toHaveBeenCalledTimes(1);
      // The callback is identity-stable across renders (module-level bound).
      expect(result.current.refresh).toBe(first);
    } finally {
      refresh.mockRestore();
    }
  });
});
