import { describe, expect, it } from "vitest";

import * as barrel from "../src/index";

describe("xterm-kit harness smoke (task 1.2)", () => {
  it("executes a trivial assertion under vitest + jsdom", () => {
    expect(1 + 1).toBe(2);
    expect(typeof window).toBe("object");
  });

  it("resolves the package barrel from src/index.ts", () => {
    expect(barrel).toBeTypeOf("object");
  });
});
