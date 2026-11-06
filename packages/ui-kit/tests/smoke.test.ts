import { describe, expect, it } from "vitest";

describe("ui-kit harness", () => {
  it("runs vitest with jsdom", () => {
    expect(typeof document).toBe("object");
    expect(document.body).toBeTruthy();
  });
});
